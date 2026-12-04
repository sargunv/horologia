import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type CreatedApiToken,
  type User,
} from "../lib/api";
import {
  COMMON_TIMEZONES,
  formatRelativeTime,
  formatTimestamp,
} from "../lib/dates";
import { AREA_COLOR_SWATCHES } from "../lib/dueness";
import { useTheme, type ThemePreference } from "../lib/theme";
import { useToast } from "../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Field, Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";

export function SettingsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8 sm:py-9">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
          Household settings
        </h1>
        <p className="mt-1.5 text-sm text-ink-muted">
          Manage your household timezone, members, widget & CLI tokens, and
          display preferences.
        </p>
      </div>

      <div className="mt-7 flex flex-col gap-6">
        <HouseholdSection />
        <MembersSection />
        <TokensSection />
        <AppearanceAndSessionSection />
      </div>
    </div>
  );
}

function HouseholdSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const householdQuery = useQuery({
    queryKey: queryKeys.household,
    queryFn: async () => unwrapData(await api.GET("/household")),
  });

  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [customTz, setCustomTz] = useState("");

  useEffect(() => {
    if (householdQuery.data) {
      setName(householdQuery.data.name);
      if (COMMON_TIMEZONES.includes(householdQuery.data.timezone)) {
        setTimezone(householdQuery.data.timezone);
        setCustomTz("");
      } else {
        setTimezone("__custom__");
        setCustomTz(householdQuery.data.timezone);
      }
    }
  }, [householdQuery.data]);

  const effectiveTz =
    timezone === "__custom__" ? customTz.trim() || "UTC" : timezone;

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await api.PATCH("/household", {
        body: {
          name: name.trim(),
          timezone: effectiveTz,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.household }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      pushToast({ title: "Saved household settings" });
    },
    onError: (err) => {
      pushToast({
        title: "Could not save household settings",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const tzOptions = [
    ...COMMON_TIMEZONES.map((tz) => ({ value: tz, label: tz })),
    { value: "__custom__", label: "Other IANA timezone…" },
  ];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) return;
    saveMutation.mutate();
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
      <h2 className="font-display text-xl font-medium text-ink">Household</h2>
      <p className="mt-1 text-xs text-ink-muted">
        All recurrence dates, active seasons, and quiet-hour rollovers run in
        this civil timezone.
      </p>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Household name" htmlFor="settings-hh-name">
            <Input
              id="settings-hh-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </Field>
          <Field label="IANA timezone" htmlFor="settings-hh-tz">
            <Select
              id="settings-hh-tz"
              value={timezone}
              onValueChange={setTimezone}
              options={tzOptions}
            />
          </Field>
        </div>

        {timezone === "__custom__" && (
          <Field label="Custom timezone" htmlFor="settings-hh-custom-tz">
            <Input
              id="settings-hh-custom-tz"
              value={customTz}
              onChange={(e) => setCustomTz(e.target.value)}
              placeholder="America/New_York"
              required
            />
          </Field>
        )}

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            disabled={saveMutation.isPending || !name.trim()}
          >
            {saveMutation.isPending ? "Saving…" : "Save household"}
          </Button>
        </div>
      </form>
    </section>
  );
}

function MembersSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const authQuery = useQuery({
    queryKey: queryKeys.authStatus,
    queryFn: async () => unwrapData(await api.GET("/auth/status")),
    staleTime: 60_000,
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.users,
    queryFn: async () => unwrapData(await api.GET("/users")),
  });

  const [adding, setAdding] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newColor, setNewColor] = useState(
    AREA_COLOR_SWATCHES[2]?.hex ?? "#b57b24",
  );
  const [newIsAdmin, setNewIsAdmin] = useState(false);

  const [editing, setEditing] = useState<User | null>(null);
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editColor, setEditColor] = useState("#2d5a47");
  const [editPassword, setEditPassword] = useState("");

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/users", {
        body: {
          username: newUsername.trim(),
          displayName: newDisplayName.trim(),
          password: newPassword || undefined,
          accentColor: newColor,
          isAdmin: newIsAdmin,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.users });
      pushToast({ title: `Added ${created.displayName}` });
      setNewUsername("");
      setNewDisplayName("");
      setNewPassword("");
      setNewIsAdmin(false);
      setAdding(false);
    },
    onError: (err) => {
      pushToast({
        title: "Could not add member",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (userId: string) => {
      const res = await api.PATCH("/users/{id}", {
        params: { path: { id: userId } },
        body: {
          displayName: editDisplayName.trim(),
          accentColor: editColor,
          password: editPassword.trim() ? editPassword : undefined,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.users }),
        queryClient.invalidateQueries({ queryKey: queryKeys.authStatus }),
      ]);
      pushToast({ title: `Updated ${updated.displayName}` });
      setEditing(null);
      setEditPassword("");
    },
    onError: (err) => {
      pushToast({
        title: "Could not update member",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (user: User) => {
      const res = await api.DELETE("/users/{id}", {
        params: { path: { id: user.id } },
      });
      unwrapVoid(res);
      return user;
    },
    onSuccess: async (user) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.users });
      pushToast({ title: `Removed ${user.displayName}` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not remove member",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const currentUserId = authQuery.data?.user?.id;
  const users = usersQuery.data ?? [];

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-medium text-ink">Members</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Everyone in the household can pitch in on any chore; rotation
            handles turns automatically.
          </p>
        </div>
        {!adding && (
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <UserPlus className="h-3.5 w-3.5" />
            Add member
          </Button>
        )}
      </div>

      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newUsername.trim() || !newDisplayName.trim()) return;
            createMutation.mutate();
          }}
          className="mt-4 flex flex-col gap-3.5 rounded-xl border border-border-strong bg-canvas p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Display name" htmlFor="new-member-display">
              <Input
                id="new-member-display"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="Sam"
                required
              />
            </Field>
            <Field label="Username" htmlFor="new-member-user">
              <Input
                id="new-member-user"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="sam"
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label="Password (optional for SSO)"
              htmlFor="new-member-pass"
            >
              <Input
                id="new-member-pass"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Accent color">
              <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                {AREA_COLOR_SWATCHES.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    onClick={() => setNewColor(s.hex)}
                    className={`h-6.5 w-6.5 rounded-full ${
                      newColor === s.hex
                        ? "ring-2 ring-ink ring-offset-2 ring-offset-canvas"
                        : ""
                    }`}
                    style={{ backgroundColor: s.hex }}
                    aria-label={s.name}
                  />
                ))}
              </div>
            </Field>
          </div>
          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2.5 text-xs font-medium text-ink-muted">
              <Switch
                checked={newIsAdmin}
                onCheckedChange={setNewIsAdmin}
                ariaLabel="Admin privileges"
              />
              Admin account
            </label>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setAdding(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={createMutation.isPending}
              >
                Add member
              </Button>
            </div>
          </div>
        </form>
      )}

      <ul className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas">
        {users.map((user) => {
          const isMe = user.id === currentUserId;
          const isEditing = editing?.id === user.id;

          if (isEditing) {
            return (
              <li key={user.id} className="p-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!editDisplayName.trim()) return;
                    updateMutation.mutate(user.id);
                  }}
                  className="flex flex-col gap-3"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field label="Display name">
                      <Input
                        value={editDisplayName}
                        onChange={(e) => setEditDisplayName(e.target.value)}
                        required
                      />
                    </Field>
                    <Field label="New password (leave blank to keep)">
                      <Input
                        type="password"
                        value={editPassword}
                        onChange={(e) => setEditPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {AREA_COLOR_SWATCHES.map((s) => (
                        <button
                          key={s.hex}
                          type="button"
                          onClick={() => setEditColor(s.hex)}
                          className={`h-6 w-6 rounded-full ${
                            editColor === s.hex
                              ? "ring-2 ring-ink ring-offset-2 ring-offset-canvas"
                              : ""
                          }`}
                          style={{ backgroundColor: s.hex }}
                          aria-label={s.name}
                        />
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={updateMutation.isPending}
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                </form>
              </li>
            );
          }

          return (
            <li
              key={user.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex items-center gap-3">
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: user.accentColor }}
                >
                  {user.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {user.displayName}
                    </span>
                    {isMe && <Badge tone="accent">You</Badge>}
                    {user.isAdmin && <Badge tone="neutral">Admin</Badge>}
                  </div>
                  <p className="font-mono text-xs text-ink-faint">
                    @{user.username}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Edit ${user.displayName}`}
                  onClick={() => {
                    setEditing(user);
                    setEditDisplayName(user.displayName);
                    setEditColor(user.accentColor);
                    setEditPassword("");
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                {!isMe && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${user.displayName}`}
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(user)}
                    className="text-terracotta hover:bg-terracotta-soft hover:text-terracotta"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function TokensSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const [tokenName, setTokenName] = useState("");
  const [newlyCreated, setNewlyCreated] = useState<CreatedApiToken | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  const tokensQuery = useQuery({
    queryKey: queryKeys.tokens,
    queryFn: async () => unwrapData(await api.GET("/tokens")),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/tokens", {
        body: { name: tokenName.trim() },
      });
      return unwrapData(res);
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.tokens });
      setNewlyCreated(created);
      setCopied(false);
      setTokenName("");
      pushToast({ title: `Created token “${created.token.name}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not create token",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (tokenId: string) => {
      const res = await api.DELETE("/tokens/{id}", {
        params: { path: { id: tokenId } },
      });
      unwrapVoid(res);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.tokens });
      pushToast({ title: "Revoked API token" });
    },
    onError: (err) => {
      pushToast({
        title: "Could not revoke token",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      pushToast({ title: "Copied token to clipboard" });
    } catch {
      pushToast({
        title: "Copy failed",
        description: "Select and copy the token manually.",
        tone: "error",
      });
    }
  };

  const tokens = tokensQuery.data ?? [];

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4.5 w-4.5 text-accent" />
        <h2 className="font-display text-xl font-medium text-ink">
          API & Widget tokens
        </h2>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Bearer tokens for Home Screen widgets, `horoctl`, or smart-home
        automations.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!tokenName.trim()) return;
          createMutation.mutate();
        }}
        className="mt-4 flex flex-wrap items-end gap-2.5"
      >
        <Field
          label="Token label"
          htmlFor="new-token-name"
          className="min-w-48 flex-1"
        >
          <Input
            id="new-token-name"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="iPhone widget, horoctl on laptop…"
            required
          />
        </Field>
        <Button
          type="submit"
          variant="primary"
          disabled={createMutation.isPending || !tokenName.trim()}
        >
          <Plus className="h-4 w-4" />
          Generate token
        </Button>
      </form>

      {newlyCreated && (
        <div className="mt-4 rounded-xl border border-sage/40 bg-sage-soft p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-sage">
              Save this token now — it will only be shown once.
            </p>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleCopy(newlyCreated.plaintext)}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? "Copied" : "Copy token"}
            </Button>
          </div>
          <code className="mt-2 block overflow-x-auto rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-ink select-all">
            {newlyCreated.plaintext}
          </code>
        </div>
      )}

      {tokens.length > 0 && (
        <ul className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-canvas">
          {tokens.map((tok) => (
            <li
              key={tok.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-ink">
                    {tok.name}
                  </span>
                  <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                    {tok.prefix}…
                  </span>
                </div>
                <p className="mt-0.5 text-ink-faint">
                  Created {formatTimestamp(tok.createdAt)}
                  {tok.lastUsedAt
                    ? ` — last used ${formatRelativeTime(tok.lastUsedAt)}`
                    : " — never used"}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={revokeMutation.isPending}
                onClick={() => revokeMutation.mutate(tok.id)}
                className="text-terracotta hover:bg-terracotta-soft hover:text-terracotta"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AppearanceAndSessionSection() {
  const queryClient = useQueryClient();
  const { preference, setPreference } = useTheme();
  const { pushToast } = useToast();

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await api.POST("/auth/logout");
    },
    onSuccess: async () => {
      window.history.replaceState(null, "", "/?logged_out=1");
      await queryClient.invalidateQueries({ queryKey: queryKeys.authStatus });
      queryClient.clear();
    },
    onError: (err) => {
      pushToast({
        title: "Could not sign out",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const themes: ReadonlyArray<{
    value: ThemePreference;
    label: string;
    icon: typeof Sun;
  }> = [
    { value: "system", label: "System", icon: Monitor },
    { value: "light", label: "Light paper", icon: Sun },
    { value: "dark", label: "Dark espresso", icon: Moon },
  ];

  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)] sm:p-6">
      <h2 className="font-display text-xl font-medium text-ink">
        Appearance & session
      </h2>

      <div className="mt-4">
        <p className="mb-2 text-xs font-medium text-ink-muted">
          Theme preference
        </p>
        <div className="grid grid-cols-3 gap-2">
          {themes.map((item) => {
            const Icon = item.icon;
            const active = preference === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setPreference(item.value)}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "border-accent bg-accent-soft text-accent"
                    : "border-border bg-canvas text-ink-muted hover:border-border-strong hover:text-ink"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between border-t border-border pt-5">
        <div>
          <p className="text-sm font-medium text-ink">Sign out</p>
          <p className="text-xs text-ink-faint">
            End your current session on this browser.
          </p>
        </div>
        <Button
          variant="danger"
          disabled={logoutMutation.isPending}
          onClick={() => logoutMutation.mutate()}
        >
          <LogOut className="h-4 w-4" />
          {logoutMutation.isPending ? "Signing out…" : "Sign out"}
        </Button>
      </div>
    </section>
  );
}
