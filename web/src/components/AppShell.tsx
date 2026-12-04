import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  Code2,
  History,
  LayoutGrid,
  Monitor,
  Moon,
  Palmtree,
  Settings,
  Sun,
} from "lucide-react";

import { api, queryKeys, unwrapData } from "../lib/api";
import { formatPlainDate, isAwayPeriodActive } from "../lib/dates";
import { useTheme } from "../lib/theme";
import { AuthGate } from "./AuthGate";

const NAV_ITEMS = [
  { to: "/" as const, label: "Focus", icon: CheckCircle2 },
  { to: "/areas" as const, label: "Areas", icon: LayoutGrid },
  { to: "/history" as const, label: "History", icon: History },
  { to: "/rules" as const, label: "Rules", icon: Code2 },
  { to: "/settings" as const, label: "Settings", icon: Settings },
];

export function AppShell() {
  const authQuery = useQuery({
    queryKey: queryKeys.authStatus,
    queryFn: async () => {
      const res = await api.GET("/auth/status");
      return unwrapData(res);
    },
    staleTime: 60_000,
    retry: false,
  });

  const authenticated = Boolean(authQuery.data?.authenticated);

  const householdQuery = useQuery({
    queryKey: queryKeys.household,
    queryFn: async () => {
      const res = await api.GET("/household");
      return unwrapData(res);
    },
    enabled: authenticated,
    staleTime: 5 * 60_000,
  });

  const awayQuery = useQuery({
    queryKey: queryKeys.awayPeriods,
    queryFn: async () => {
      const res = await api.GET("/away-periods");
      return unwrapData(res);
    },
    enabled: authenticated,
    staleTime: 2 * 60_000,
  });

  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { preference, cycleTheme } = useTheme();
  const ThemeIcon =
    preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;

  if (authQuery.isLoading) {
    return (
      <div className="paper-grain flex min-h-dvh items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-ink-muted">
          <Clock className="h-4.5 w-4.5 animate-pulse text-accent" />
          <span>Opening Horologia…</span>
        </div>
      </div>
    );
  }

  if (authQuery.error || !authQuery.data) {
    return (
      <div className="paper-grain flex min-h-dvh items-center justify-center p-6">
        <div className="max-w-sm rounded-2xl border border-border-strong bg-surface p-6 text-center shadow-[var(--shadow-md)]">
          <h1 className="font-display text-xl font-medium text-ink">
            Cannot reach Horologia
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            Check that the Horologia server is running, then reload this page.
          </p>
          <button
            type="button"
            onClick={() => void authQuery.refetch()}
            className="mt-4 inline-flex h-9.5 items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-ink hover:bg-accent-hover"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (authQuery.data.setupRequired || !authQuery.data.authenticated) {
    return <AuthGate status={authQuery.data} />;
  }

  const currentUser = authQuery.data.user;
  const householdName = householdQuery.data?.name ?? "Horologia";
  const activeAway = awayQuery.data?.find((period) =>
    isAwayPeriodActive(period),
  );

  const isNavActive = (to: string) =>
    to === "/" ? pathname === "/" : pathname.startsWith(to);

  return (
    <div className="paper-grain flex min-h-dvh flex-col md:flex-row">
      {/* Desktop left navigation rail (>= 768px) */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-56 md:shrink-0 md:flex-col md:justify-between md:border-r md:border-border md:bg-rail md:px-3.5 md:py-5">
        <div>
          <Link
            to="/"
            search={{ area: undefined }}
            className="flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 transition-colors hover:bg-hover/60"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-[var(--shadow-sm)]">
              <Clock className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-display text-lg font-medium leading-tight tracking-tight text-ink">
                Horologia
              </p>
              <p className="truncate text-[11px] text-ink-faint">
                {householdName}
              </p>
            </div>
          </Link>

          <nav aria-label="Primary" className="mt-6 flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  search={item.to === "/" ? { area: undefined } : undefined}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-surface text-ink shadow-[var(--shadow-sm)] ring-1 ring-border"
                      : "text-ink-muted hover:bg-hover/70 hover:text-ink"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${active ? "text-accent" : "text-ink-faint"}`}
                  />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {activeAway && (
            <Link
              to="/history"
              className="mt-5 block rounded-xl border border-sage/30 bg-sage-soft p-3 text-xs text-sage transition-opacity hover:opacity-90"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <Palmtree className="h-3.5 w-3.5" />
                Away mode active
              </div>
              <p className="mt-1 leading-snug text-ink-muted">
                {activeAway.label} through {formatPlainDate(activeAway.endDate)}
              </p>
            </Link>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-border pt-3.5">
          {currentUser && (
            <div className="flex items-center gap-2.5 px-2 py-1">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: currentUser.accentColor }}
              >
                {currentUser.displayName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-ink">
                  {currentUser.displayName}
                </p>
                <p className="truncate font-mono text-[11px] text-ink-faint">
                  @{currentUser.username}
                </p>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={cycleTheme}
            className="flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <span className="flex items-center gap-2">
              <ThemeIcon className="h-3.5 w-3.5 text-ink-faint" />
              Appearance
            </span>
            <span className="capitalize text-ink-faint">{preference}</span>
          </button>
        </div>
      </aside>

      {/* Mobile compact header (< 768px) */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-rail/90 px-4 py-3 backdrop-blur-md md:hidden">
        <Link
          to="/"
          search={{ area: undefined }}
          className="flex items-center gap-2"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-ink">
            <Clock className="h-3.5 w-3.5" />
          </span>
          <span className="font-display text-base font-medium tracking-tight text-ink">
            Horologia
          </span>
        </Link>
        <div className="flex items-center gap-2">
          {activeAway && (
            <Link
              to="/history"
              className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2.5 py-1 text-[11px] font-medium text-sage"
            >
              <Palmtree className="h-3 w-3" />
              Away
            </Link>
          )}
          <button
            type="button"
            onClick={cycleTheme}
            aria-label={`Theme: ${preference}`}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-hover hover:text-ink"
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
          {currentUser && (
            <span
              className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold text-white"
              style={{ backgroundColor: currentUser.accentColor }}
              title={currentUser.displayName}
            >
              {currentUser.displayName.slice(0, 1).toUpperCase()}
            </span>
          )}
        </div>
      </header>

      {/* Main page viewport */}
      <main className="min-w-0 flex-1 pb-24 md:pb-12">
        <Outlet />
      </main>

      {/* Mobile bottom tab bar (< 768px) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-border bg-rail/95 px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              search={item.to === "/" ? { area: undefined } : undefined}
              className={`flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium transition-colors ${
                active ? "text-accent" : "text-ink-faint hover:text-ink-muted"
              }`}
            >
              <Icon className="h-4.5 w-4.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
