import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  Check,
  Copy,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { PageHeader } from "../components/PageHeader";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AwayPeriod,
  type CreatedApiToken,
  type User,
} from "../lib/api";
import {
  COMMON_TIMEZONES,
  addDaysPlainDate,
  formatPlainDateLong,
  formatRelativeTime,
  formatTimestamp,
  isAwayPeriodActive,
  isAwayPeriodUpcoming,
  todayPlainDate,
} from "../lib/dates";
import { AREA_COLOR_SWATCHES } from "../lib/dueness";
import {
  useAuthStatus,
  useAwayPeriods,
  useHousehold,
  useUsers,
} from "../lib/queries";
import { useTheme, type ThemePreference } from "../lib/theme";
import { useToast } from "../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Dialog, DialogContent } from "../ui/Dialog";
import { Field, Input } from "../ui/Input";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="grid scroll-mt-14 grid-cols-1 gap-4 border-b border-border px-4 py-6 md:grid-cols-[200px_1fr] md:gap-8 md:px-6"
    >
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
          {description}
        </p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function useFailToast() {
  const { pushToast } = useToast();
  return (title: string) => (err: unknown) =>
    pushToast({ title, description: getErrorMessage(err), tone: "error" });
}

export function SettingsPage() {
  const hash = useRouterState({ select: (s) => s.location.hash });
  useEffect(() => {
    if (!hash) return;
    const timer = window.setTimeout(() => {
      document.getElementById(hash)?.scrollIntoView({ block: "start" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [hash]);

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader title="Settings" personFilter={false} />
      <div className="max-w-4xl">
        <HouseholdSection />
        <AwaySection />
        <MembersSection />
        <TokensSection />
        <AppearanceSection />
      </div>
    </div>
  );
}

function HouseholdSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const fail = useFailToast();
  const household = useHousehold().data;
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [customTz, setCustomTz] = useState("");

  useEffect(() => {
    if (!household) return;
    setName(household.name);
    if (COMMON_TIMEZONES.includes(household.timezone)) {
      setTimezone(household.timezone);
      setCustomTz("");
    } else {
      setTimezone("__custom__");
      setCustomTz(household.timezone);
    }
  }, [household]);

  const effectiveTz =
    timezone === "__custom__" ? customTz.trim() || "UTC" : timezone;
  const dirty =
    household !== undefined &&
    (name.trim() !== household.name || effectiveTz !== household.timezone);

  const save = useMutation({
    mutationFn: async () =>
      unwrapData(
        await api.PATCH("/household", {
          body: { name: name.trim(), timezone: effectiveTz },
        }),
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.household }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      pushToast({ title: "Household saved" }, 2500);
    },
    onError: fail("Could not save household"),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (name.trim()) save.mutate();
  };

  return (
    <Section
      id="household"
      title="Household"
      description="Every date, season and day rollover runs in this timezone."
    >
      <form onSubmit={submit} className="flex max-w-md flex-col gap-3">
        <Field label="Name" htmlFor="hh-name">
          <Input
            id="hh-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Timezone" htmlFor="hh-tz">
          <Select
            id="hh-tz"
            value={timezone}
            onValueChange={setTimezone}
            options={[
              ...COMMON_TIMEZONES.map((tz) => ({ value: tz, label: tz })),
              { value: "__custom__", label: "Other IANA timezone…" },
            ]}
          />
        </Field>
        {timezone === "__custom__" && (
          <Field label="IANA timezone" htmlFor="hh-custom-tz">
            <Input
              id="hh-custom-tz"
              value={customTz}
              onChange={(e) => setCustomTz(e.target.value)}
              placeholder="America/New_York"
            />
          </Field>
        )}
        <div>
          <Button
            type="submit"
            variant="primary"
            disabled={!dirty || save.isPending}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function AwaySection() {
  const queryClient = useQueryClient();
  const fail = useFailToast();
  const periods = useAwayPeriods().data ?? [];
  const today = todayPlainDate();
  const [label, setLabel] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDaysPlainDate(today, 5));
  const [editing, setEditing] = useState<AwayPeriod | null>(null);

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.awayPeriods }),
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
    ]);

  const create = useMutation({
    mutationFn: async () =>
      unwrapData(
        await api.POST("/away-periods", {
          body: { label: label.trim(), startDate: start, endDate: end },
        }),
      ),
    onSuccess: async () => {
      await invalidate();
      setLabel("");
    },
    onError: fail("Could not add away period"),
  });

  const remove = useMutation({
    mutationFn: async (period: AwayPeriod) =>
      unwrapVoid(
        await api.DELETE("/away-periods/{id}", {
          params: { path: { id: period.id } },
        }),
      ),
    onSuccess: invalidate,
    onError: fail("Could not delete away period"),
  });

  const sorted = [...periods].sort((a, b) =>
    b.startDate.localeCompare(a.startDate),
  );

  return (
    <Section
      id="away"
      title="Away periods"
      description="Floating chores pause while you're away; tasks set to keep going stay on schedule."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim() && start && end) create.mutate();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <Field label="Label" htmlFor="away-label" className="min-w-40 flex-1">
          <Input
            id="away-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Winter trip"
          />
        </Field>
        <Field label="From" htmlFor="away-start">
          <Input
            id="away-start"
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (end < e.target.value) setEnd(e.target.value);
            }}
            className="w-36"
          />
        </Field>
        <Field label="To" htmlFor="away-end">
          <Input
            id="away-end"
            type="date"
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            className="w-36"
          />
        </Field>
        <Button
          type="submit"
          variant="secondary"
          disabled={!label.trim() || create.isPending}
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </Button>
      </form>

      {sorted.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {sorted.map((period) => {
            const active = isAwayPeriodActive(period);
            const upcoming = isAwayPeriodUpcoming(period);
            return (
              <li
                key={period.id}
                className="group flex h-10 items-center gap-3 text-[13px]"
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    active
                      ? "bg-sage"
                      : upcoming
                        ? "bg-ochre"
                        : "bg-border-strong",
                  )}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    active ? "text-ink" : "text-ink-muted",
                  )}
                >
                  {period.label}
                  {active && (
                    <span className="ml-2 text-xs text-sage">Active</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-ink-faint tabular-nums">
                  {formatPlainDateLong(period.startDate)} –{" "}
                  {formatPlainDateLong(period.endDate)}
                </span>
                <span className="flex shrink-0 gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit ${period.label}`}
                    onClick={() => setEditing(period)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${period.label}`}
                    onClick={() => remove.mutate(period)}
                    className="hover:text-terracotta"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <AwayEditDialog
          period={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void invalidate()}
        />
      )}
    </Section>
  );
}

function AwayEditDialog({
  period,
  onClose,
  onSaved,
}: {
  period: AwayPeriod;
  onClose: () => void;
  onSaved: () => void;
}) {
  const fail = useFailToast();
  const [label, setLabel] = useState(period.label);
  const [start, setStart] = useState(period.startDate);
  const [end, setEnd] = useState(period.endDate);
  const save = useMutation({
    mutationFn: async () =>
      unwrapData(
        await api.PATCH("/away-periods/{id}", {
          params: { path: { id: period.id } },
          body: { label: label.trim(), startDate: start, endDate: end },
        }),
      ),
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: fail("Could not save away period"),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="sm"
        title="Edit away period"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!label.trim() || save.isPending}
              onClick={() => save.mutate()}
            >
              Save
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Field label="Label" htmlFor="edit-away-label">
            <Input
              id="edit-away-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="From" htmlFor="edit-away-start">
              <Input
                id="edit-away-start"
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
            <Field label="To" htmlFor="edit-away-end">
              <Input
                id="edit-away-end"
                type="date"
                min={start}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {AREA_COLOR_SWATCHES.map((s) => (
        <button
          key={s.hex}
          type="button"
          aria-label={s.name}
          aria-pressed={value === s.hex}
          onClick={() => onChange(s.hex)}
          className={cn(
            "h-6 w-6 rounded-full",
            value === s.hex &&
              "ring-2 ring-ink ring-offset-2 ring-offset-surface",
          )}
          style={{ backgroundColor: s.hex }}
        />
      ))}
    </div>
  );
}

function MembersSection() {
  const queryClient = useQueryClient();
  const fail = useFailToast();
  const auth = useAuthStatus().data;
  const currentUserId = auth?.user?.id;
  const users = useUsers().data ?? [];
  const [editing, setEditing] = useState<User | "new" | null>(null);

  const remove = useMutation({
    mutationFn: async (user: User) =>
      unwrapVoid(
        await api.DELETE("/users/{id}", { params: { path: { id: user.id } } }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.users }),
    onError: fail("Could not remove member"),
  });

  const description = auth?.oidcEnabled
    ? `Anyone authorized in ${auth.oidcLabel} joins automatically on first sign-in. You can also pre-add someone here before they log in.`
    : "Anyone can pitch in on any task. Disabled members keep their history but can't sign in.";

  return (
    <Section id="members" title="Members" description={description}>
      <ul className="divide-y divide-border border-y border-border">
        {users.map((user) => {
          const isMe = user.id === currentUserId;
          return (
            <li
              key={user.id}
              className="group flex h-12 items-center gap-3 text-[13px]"
            >
              <span
                className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white",
                  user.disabled && "opacity-40",
                )}
                style={{ backgroundColor: user.accentColor }}
              >
                {user.displayName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "flex items-center gap-1.5 truncate font-medium",
                    user.disabled ? "text-ink-faint" : "text-ink",
                  )}
                >
                  {user.displayName}
                  {isMe && <Badge tone="accent">You</Badge>}
                  {user.isAdmin && <Badge>Admin</Badge>}
                  {user.disabled && <Badge tone="stone">Disabled</Badge>}
                </p>
                <p className="truncate text-xs text-ink-faint">
                  <span className="font-mono">@{user.username}</span>
                  {user.email && <span> · {user.email}</span>}
                </p>
              </div>
              <span className="flex shrink-0 gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Edit ${user.displayName}`}
                  onClick={() => setEditing(user)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                {!isMe && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${user.displayName}`}
                    onClick={() => remove.mutate(user)}
                    className="hover:text-terracotta"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <Button
        variant="secondary"
        size="sm"
        className="mt-3"
        onClick={() => setEditing("new")}
      >
        <UserPlus className="h-3.5 w-3.5" />
        Add member
      </Button>
      {editing && (
        <MemberDialog
          user={editing === "new" ? null : editing}
          isMe={editing !== "new" && editing.id === currentUserId}
          passwordAuthEnabled={auth?.passwordAuthEnabled ?? true}
          onClose={() => setEditing(null)}
        />
      )}
    </Section>
  );
}

function MemberDialog({
  user,
  isMe,
  passwordAuthEnabled,
  onClose,
}: {
  user: User | null;
  isMe: boolean;
  passwordAuthEnabled: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const fail = useFailToast();
  const [username, setUsername] = useState(user?.username ?? "");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [password, setPassword] = useState("");
  const [color, setColor] = useState(
    user?.accentColor ?? AREA_COLOR_SWATCHES[2]?.hex ?? "#b57b24",
  );
  const [disabled, setDisabled] = useState(user?.disabled ?? false);
  const [isAdmin, setIsAdmin] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const emailValue = email.trim() ? email.trim() : null;
      if (user) {
        return unwrapData(
          await api.PATCH("/users/{id}", {
            params: { path: { id: user.id } },
            body: {
              username: username.trim(),
              displayName: displayName.trim(),
              email: emailValue,
              accentColor: color,
              disabled:
                !isMe && disabled !== user.disabled ? disabled : undefined,
              password: password ? password : undefined,
            },
          }),
        );
      }
      return unwrapData(
        await api.POST("/users", {
          body: {
            username: username.trim(),
            displayName: displayName.trim(),
            email: emailValue,
            password: password ? password : undefined,
            accentColor: color,
            isAdmin,
          },
        }),
      );
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.users }),
        queryClient.invalidateQueries({ queryKey: queryKeys.authStatus }),
      ]);
      pushToast(
        {
          title: user
            ? `Saved ${saved.displayName}`
            : `Added ${saved.displayName}`,
        },
        2500,
      );
      onClose();
    },
    onError: fail(user ? "Could not save member" : "Could not add member"),
  });

  const valid = username.trim().length > 0 && displayName.trim().length > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="md"
        title={user ? `Edit ${user.displayName}` : "Add member"}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="member-form"
              disabled={!valid || save.isPending}
            >
              {user ? "Save" : "Add member"}
            </Button>
          </>
        }
      >
        <form
          id="member-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
          className="flex flex-col gap-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Display name" htmlFor="m-display">
              <Input
                id="m-display"
                autoFocus
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </Field>
            <Field label="Username" htmlFor="m-username">
              <Input
                id="m-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="font-mono"
                autoCapitalize="none"
                spellCheck={false}
              />
            </Field>
          </div>
          <Field
            label="Email"
            htmlFor="m-email"
            hint="Used to match sign-ins from your identity provider."
          >
            <Input
              id="m-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          {passwordAuthEnabled && (
            <Field
              label={user ? "New password" : "Password"}
              htmlFor="m-password"
              hint={
                user
                  ? "Leave blank to keep the current password."
                  : "Optional when signing in through SSO."
              }
            >
              <Input
                id="m-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-ink-muted">Colour</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          {user && !isMe && (
            <label className="flex items-center justify-between gap-3 text-[13px] text-ink">
              <span>
                Disabled
                <span className="block text-xs text-ink-faint">
                  Can't sign in; sessions and API tokens are blocked.
                </span>
              </span>
              <Switch
                checked={disabled}
                onCheckedChange={setDisabled}
                ariaLabel="Disabled"
              />
            </label>
          )}
          {!user && (
            <label className="flex items-center justify-between gap-3 text-[13px] text-ink">
              Admin
              <Switch
                checked={isAdmin}
                onCheckedChange={setIsAdmin}
                ariaLabel="Admin"
              />
            </label>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TokensSection() {
  const queryClient = useQueryClient();
  const fail = useFailToast();
  const { pushToast } = useToast();
  const [name, setName] = useState("");
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [copied, setCopied] = useState(false);
  const tokens = useQuery({
    queryKey: queryKeys.tokens,
    queryFn: async () => unwrapData(await api.GET("/tokens")),
  });

  const create = useMutation({
    mutationFn: async () =>
      unwrapData(await api.POST("/tokens", { body: { name: name.trim() } })),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.tokens });
      setCreated(result);
      setCopied(false);
      setName("");
    },
    onError: fail("Could not create token"),
  });

  const revoke = useMutation({
    mutationFn: async (id: string) =>
      unwrapVoid(
        await api.DELETE("/tokens/{id}", { params: { path: { id } } }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.tokens }),
    onError: fail("Could not revoke token"),
  });

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      pushToast({
        title: "Copy failed",
        description: "Select the token and copy it manually.",
        tone: "error",
      });
    }
  };

  return (
    <Section
      id="tokens"
      title="API tokens"
      description="Bearer tokens for widgets, horoctl and home automations."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
        className="flex max-w-md gap-2"
      >
        <Input
          aria-label="Token name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="iPhone widget"
        />
        <Button
          type="submit"
          variant="secondary"
          disabled={!name.trim() || create.isPending}
        >
          <Plus className="h-3.5 w-3.5" />
          Create
        </Button>
      </form>

      {created && (
        <div className="mt-3 rounded-md border border-sage/40 bg-sage-soft px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-sage">
              Copy this token now. It won't be shown again.
            </p>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void copy(created.plaintext)}
            >
              {copied ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <code className="mt-1.5 block overflow-x-auto font-mono text-xs text-ink select-all">
            {created.plaintext}
          </code>
        </div>
      )}

      {(tokens.data ?? []).length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {(tokens.data ?? []).map((tok) => (
            <li
              key={tok.id}
              className="group flex h-11 items-center gap-3 text-[13px]"
            >
              <span className="min-w-0 flex-1 truncate text-ink">
                {tok.name}
              </span>
              <code className="shrink-0 font-mono text-[11px] text-ink-faint">
                {tok.prefix}…
              </code>
              <span
                className="hidden shrink-0 text-xs text-ink-faint sm:inline"
                title={formatTimestamp(tok.createdAt)}
              >
                {tok.lastUsedAt
                  ? `used ${formatRelativeTime(tok.lastUsedAt)}`
                  : "never used"}
              </span>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => revoke.mutate(tok.id)}
                className="hover:text-terracotta md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function AppearanceSection() {
  const queryClient = useQueryClient();
  const fail = useFailToast();
  const { preference, setPreference } = useTheme();
  const logout = useMutation({
    mutationFn: async () => {
      await api.POST("/auth/logout");
    },
    onSuccess: async () => {
      window.history.replaceState(null, "", "/?logged_out=1");
      await queryClient.invalidateQueries({ queryKey: queryKeys.authStatus });
      queryClient.clear();
    },
    onError: fail("Could not sign out"),
  });

  return (
    <Section
      id="appearance"
      title="Appearance & session"
      description="Theme for this browser, and signing out."
    >
      <div className="flex flex-col items-start gap-4">
        <Segmented<ThemePreference>
          ariaLabel="Theme"
          value={preference}
          onChange={setPreference}
          options={[
            {
              value: "system",
              label: (
                <>
                  <Monitor className="h-3.5 w-3.5" />
                  System
                </>
              ),
            },
            {
              value: "light",
              label: (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  Linen
                </>
              ),
            },
            {
              value: "dark",
              label: (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  Espresso
                </>
              ),
            },
          ]}
        />
        <Button
          variant="danger"
          size="sm"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          <LogOut className="h-3.5 w-3.5" />
          {logout.isPending ? "Signing out…" : "Sign out"}
        </Button>
      </div>
    </Section>
  );
}
