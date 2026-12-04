import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Clock, KeyRound, Moon, Sun, Monitor } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  type AuthStatus,
} from "../lib/api";
import { COMMON_TIMEZONES, detectBrowserTimezone } from "../lib/dates";
import { useTheme } from "../lib/theme";
import { Button } from "../ui/Button";
import { Field, Input } from "../ui/Input";
import { Select } from "../ui/Select";

export function AuthGate({ status }: { status: AuthStatus }) {
  const { preference, cycleTheme } = useTheme();
  const ThemeIcon =
    preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;

  return (
    <div className="paper-grain flex min-h-dvh flex-col justify-between px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent text-accent-ink">
            <Clock className="h-4 w-4" />
          </span>
          <span className="font-display text-lg font-medium tracking-tight text-ink">
            Horologia
          </span>
        </div>
        <button
          type="button"
          onClick={cycleTheme}
          title={`Theme: ${preference}`}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink"
        >
          <ThemeIcon className="h-3.5 w-3.5" />
          <span className="capitalize">{preference}</span>
        </button>
      </div>

      <main className="mx-auto my-8 w-full max-w-md">
        <div className="rounded-2xl border border-border-strong bg-surface p-6 shadow-[var(--shadow-md)] sm:p-8">
          {status.setupRequired ? (
            <SetupForm />
          ) : (
            <SignInForm
              oidcEnabled={status.oidcEnabled}
              oidcAutoRedirect={status.oidcAutoRedirect}
              oidcLabel={status.oidcLabel}
              passwordAuthEnabled={status.passwordAuthEnabled}
            />
          )}
        </div>
      </main>

      <footer className="mx-auto w-full max-w-md text-center text-xs text-ink-faint">
        Calm household scheduling, kept on your own server.
      </footer>
    </div>
  );
}

function SetupForm() {
  const queryClient = useQueryClient();
  const detectedTz = detectBrowserTimezone();
  const [householdName, setHouseholdName] = useState("Our Home");
  const [timezone, setTimezone] = useState(detectedTz);
  const [customTimezone, setCustomTimezone] = useState(
    COMMON_TIMEZONES.includes(detectedTz) ? "" : detectedTz,
  );
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const timezoneOptions = [
    ...COMMON_TIMEZONES.map((tz) => ({ value: tz, label: tz })),
    ...(COMMON_TIMEZONES.includes(detectedTz)
      ? []
      : [{ value: detectedTz, label: `${detectedTz} (Detected)` }]),
    { value: "__custom__", label: "Other IANA timezone…" },
  ];

  const effectiveTimezone =
    timezone === "__custom__" ? customTimezone.trim() || "UTC" : timezone;

  const setupMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/auth/setup", {
        body: {
          username: username.trim(),
          displayName: displayName.trim(),
          password,
          householdName: householdName.trim() || "Our Home",
          timezone: effectiveTimezone,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.authStatus });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !displayName.trim() || !password) return;
    setupMutation.mutate();
  };

  return (
    <div>
      <h1 className="font-display text-2xl font-medium tracking-tight text-ink">
        Welcome home
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
        Set up your household timezone and create the first member account. You
        can invite others from settings anytime.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Household name" htmlFor="setup-household">
            <Input
              id="setup-household"
              value={householdName}
              onChange={(e) => setHouseholdName(e.target.value)}
              placeholder="Our Home"
              required
            />
          </Field>
          <Field label="Timezone" htmlFor="setup-tz">
            <Select
              id="setup-tz"
              value={timezone}
              onValueChange={setTimezone}
              options={timezoneOptions}
            />
          </Field>
        </div>

        {timezone === "__custom__" && (
          <Field
            label="Custom IANA timezone"
            htmlFor="setup-tz-custom"
            hint="Example: America/Chicago or Europe/Berlin"
          >
            <Input
              id="setup-tz-custom"
              value={customTimezone}
              onChange={(e) => setCustomTimezone(e.target.value)}
              placeholder="America/New_York"
              required
            />
          </Field>
        )}

        <div className="my-1 h-px bg-border" />

        <Field label="Your name" htmlFor="setup-display-name">
          <Input
            id="setup-display-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Alex"
            autoComplete="name"
            required
          />
        </Field>

        <Field label="Username" htmlFor="setup-username">
          <Input
            id="setup-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="alex"
            autoComplete="username"
            required
          />
        </Field>

        <Field
          label="Password"
          htmlFor="setup-password"
          hint="At least 8 characters."
        >
          <Input
            id="setup-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </Field>

        {setupMutation.error && (
          <p
            role="alert"
            className="rounded-xl border border-terracotta/30 bg-terracotta-soft px-3 py-2 text-xs text-terracotta"
          >
            {getErrorMessage(setupMutation.error)}
          </p>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={setupMutation.isPending}
          className="mt-1 w-full"
        >
          {setupMutation.isPending ? "Creating household…" : "Create household"}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </form>
    </div>
  );
}

function SignInForm({
  oidcEnabled,
  oidcAutoRedirect,
  oidcLabel,
  passwordAuthEnabled,
}: {
  oidcEnabled: boolean;
  oidcAutoRedirect: boolean;
  oidcLabel: string;
  passwordAuthEnabled: boolean;
}) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (!oidcEnabled || !oidcAutoRedirect) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("logged_out") || params.has("error")) return;
    window.location.replace("/api/v1/auth/oidc/login");
  }, [oidcEnabled, oidcAutoRedirect]);

  const loginMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/auth/login", {
        body: { username: username.trim(), password },
      });
      return unwrapData(res);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.authStatus });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!username.trim() || !password) return;
    loginMutation.mutate();
  };

  return (
    <div>
      <h1 className="font-display text-2xl font-medium tracking-tight text-ink">
        Sign in to Horologia
      </h1>
      <p className="mt-1.5 text-sm text-ink-muted">
        Pick up where your household left off.
      </p>

      {oidcEnabled && (
        <div className="mt-6">
          <a
            href="/api/v1/auth/oidc/login"
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-accent px-4 text-sm font-medium text-accent-ink transition-opacity hover:opacity-90"
          >
            <KeyRound className="h-4 w-4" />
            Sign in with {oidcLabel || "SSO"}
          </a>
          {passwordAuthEnabled && (
            <div className="my-5 flex items-center gap-3 text-xs text-ink-faint">
              <span className="h-px flex-1 bg-border" />
              <span>or use a local account</span>
              <span className="h-px flex-1 bg-border" />
            </div>
          )}
        </div>
      )}

      {passwordAuthEnabled && (
        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
          <Field label="Username" htmlFor="login-username">
            <Input
              id="login-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </Field>
          <Field label="Password" htmlFor="login-password">
            <Input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>

          {loginMutation.error && (
            <p
              role="alert"
              className="rounded-xl border border-terracotta/30 bg-terracotta-soft px-3 py-2 text-xs text-terracotta"
            >
              {getErrorMessage(loginMutation.error)}
            </p>
          )}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={loginMutation.isPending}
            className="mt-1 w-full"
          >
            {loginMutation.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      )}
    </div>
  );
}
