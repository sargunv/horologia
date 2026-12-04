import {
  Link,
  Outlet,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarRange,
  Code2,
  History,
  Inbox,
  LayoutGrid,
  Monitor,
  Moon,
  MoreHorizontal,
  Palmtree,
  Plus,
  Settings,
  Sparkles,
  Sun,
  SunMedium,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import type { AreaSummary } from "../lib/api";
import { formatPlainDate, isAwayPeriodActive } from "../lib/dates";
import {
  useAgentSessions,
  useAreas,
  useAuthStatus,
  useAwayPeriods,
  useHousehold,
  useTasks,
} from "../lib/queries";
import { StewardProvider, useSteward } from "../lib/steward";
import { useTheme } from "../lib/theme";
import { useMediaQuery } from "../lib/useMediaQuery";
import { useInspector } from "../lib/view";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Dialog, DrawerContent } from "../ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Tooltip } from "../ui/Tooltip";
import { AreaDialog, AreaGlyph } from "./AreaDialog";
import { AuthGate } from "./AuthGate";
import { BrandMark } from "./BrandMark";
import { StewardDrawer } from "./StewardDrawer";
import { TaskInspector } from "./TaskInspector";

function useThemeToggle() {
  const { preference, cycleTheme } = useTheme();
  const Icon =
    preference === "dark" ? Moon : preference === "light" ? Sun : Monitor;
  return { preference, cycleTheme, Icon };
}

function useNavCounts() {
  const tasks = useTasks().data ?? [];
  return useMemo(() => {
    let overdue = 0;
    let today = 0;
    let anytime = 0;
    for (const t of tasks) {
      if (t.projection.bucket === "overdue") overdue += 1;
      else if (t.projection.bucket === "due_today") today += 1;
      else if (t.projection.bucket === "anytime") anytime += 1;
    }
    return { overdue, today: overdue + today, anytime };
  }, [tasks]);
}

function isActive(pathname: string, to: string): boolean {
  return to === "/"
    ? pathname === "/"
    : pathname === to || pathname.startsWith(`${to}/`);
}

function NavItem({
  to,
  label,
  icon: Icon,
  count,
  countTone,
  pathname,
}: {
  to: "/" | "/upcoming" | "/anytime" | "/history" | "/rules";
  label: string;
  icon: LucideIcon;
  count?: number;
  countTone?: "terracotta" | "ochre";
  pathname: string;
}) {
  const active = isActive(pathname, to);
  return (
    <Link
      to={to}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
        active
          ? "bg-hover font-medium text-ink"
          : "text-ink-muted hover:bg-hover/60 hover:text-ink",
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          active ? "text-ink" : "text-ink-faint",
        )}
      />
      <span className="flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            "text-xs tabular-nums",
            countTone === "terracotta"
              ? "font-medium text-terracotta"
              : countTone === "ochre"
                ? "font-medium text-ochre"
                : "text-ink-faint",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

function AreaNavItem({
  area,
  pathname,
}: {
  area: AreaSummary;
  pathname: string;
}) {
  const active = pathname === `/areas/${area.id}`;
  const count = area.dueCount + area.anytimeCount;
  return (
    <Link
      to="/areas/$areaId"
      params={{ areaId: area.id }}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
        active
          ? "bg-hover font-medium text-ink"
          : "text-ink-muted hover:bg-hover/60 hover:text-ink",
      )}
    >
      <AreaGlyph area={area} className="h-4 w-4" />
      <span className="flex-1 truncate">{area.name}</span>
      {count > 0 && (
        <span
          className={cn(
            "text-xs tabular-nums",
            area.overdueCount > 0
              ? "font-medium text-terracotta"
              : area.dueCount > 0
                ? "font-medium text-ochre"
                : "text-ink-faint",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

function Sidebar({
  pathname,
  householdName,
  awayLabel,
  user,
}: {
  pathname: string;
  householdName: string | null;
  awayLabel: string | null;
  user: { displayName: string; accentColor: string } | null;
}) {
  const counts = useNavCounts();
  const areas = [...(useAreas().data ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
  const [addingArea, setAddingArea] = useState(false);
  const { preference, cycleTheme, Icon: ThemeIcon } = useThemeToggle();
  const steward = useSteward();
  const inspector = useInspector();
  const agentSessions = useAgentSessions(true).data ?? [];
  const pendingProposals = agentSessions.reduce(
    (sum, s) => sum + s.pendingProposalCount,
    0,
  );

  return (
    <aside className="sticky top-0 hidden h-dvh w-[220px] shrink-0 flex-col border-r border-border bg-rail md:flex">
      <Link
        to="/"
        className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4"
      >
        <BrandMark />
        <span className="font-display text-[15px] font-medium tracking-tight text-ink">
          Horologia
        </span>
        {householdName && (
          <span className="min-w-0 truncate text-xs text-ink-faint">
            {householdName}
          </span>
        )}
      </Link>

      <nav
        aria-label="Primary"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 py-2"
      >
        <div className="flex flex-col gap-px">
          <NavItem
            to="/"
            label="Today"
            icon={SunMedium}
            count={counts.today}
            countTone={counts.overdue > 0 ? "terracotta" : "ochre"}
            pathname={pathname}
          />
          <NavItem
            to="/upcoming"
            label="Upcoming"
            icon={CalendarRange}
            pathname={pathname}
          />
          <NavItem
            to="/anytime"
            label="Anytime"
            icon={Inbox}
            count={counts.anytime}
            pathname={pathname}
          />
        </div>

        <div className="my-2 h-px bg-border" />
        <div className="flex h-7 items-center justify-between px-2">
          <Link
            to="/areas"
            className="text-[11px] font-semibold tracking-wide text-ink-faint uppercase hover:text-ink"
          >
            Areas
          </Link>
          <Tooltip content="New area" side="right">
            <button
              type="button"
              aria-label="New area"
              onClick={() => setAddingArea(true)}
              className="rounded p-0.5 text-ink-faint hover:bg-hover hover:text-ink"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
        <div className="flex flex-col gap-px">
          {areas.map((area) => (
            <AreaNavItem key={area.id} area={area} pathname={pathname} />
          ))}
          {areas.length === 0 && (
            <button
              type="button"
              onClick={() => setAddingArea(true)}
              className="flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] text-ink-faint hover:bg-hover/60 hover:text-ink"
            >
              <Plus className="h-4 w-4" />
              Add an area
            </button>
          )}
        </div>

        <div className="my-2 h-px bg-border" />
        <div className="flex flex-col gap-px">
          <NavItem
            to="/history"
            label="History"
            icon={History}
            pathname={pathname}
          />
          <NavItem to="/rules" label="Rules" icon={Code2} pathname={pathname} />
          <button
            type="button"
            onClick={() => {
              if (!steward.open) inspector.close();
              steward.toggle();
            }}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors",
              steward.open
                ? "bg-hover font-medium text-ink"
                : "text-ink-muted hover:bg-hover/60 hover:text-ink",
            )}
          >
            <Sparkles
              className={cn(
                "h-4 w-4 shrink-0",
                steward.open ? "text-sage" : "text-ink-faint",
              )}
            />
            <span className="flex-1 truncate text-left">Steward</span>
            {pendingProposals > 0 && (
              <span className="text-xs font-medium text-ochre tabular-nums">
                {pendingProposals}
              </span>
            )}
          </button>
        </div>
      </nav>

      {awayLabel && (
        <Link
          to="/settings"
          hash="away"
          className="flex h-8 shrink-0 items-center gap-2 border-t border-border px-4 text-xs text-sage hover:bg-sage-soft/60"
        >
          <Palmtree className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{awayLabel}</span>
        </Link>
      )}

      <div className="flex h-12 shrink-0 items-center gap-2 border-t border-border px-3">
        {user && (
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ backgroundColor: user.accentColor }}
            aria-hidden="true"
          >
            {user.displayName.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink">
          {user?.displayName}
        </span>
        <Tooltip content="Settings">
          <Link
            to="/settings"
            aria-label="Settings"
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-md text-ink-faint hover:bg-hover hover:text-ink",
              isActive(pathname, "/settings") && "bg-hover text-ink",
            )}
          >
            <Settings className="h-4 w-4" />
          </Link>
        </Tooltip>
        <Tooltip content={`Theme: ${preference}`}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Theme: ${preference}`}
            onClick={cycleTheme}
          >
            <ThemeIcon className="h-4 w-4" />
          </Button>
        </Tooltip>
      </div>

      <AreaDialog open={addingArea} onOpenChange={setAddingArea} />
    </aside>
  );
}

function TabLink({
  to,
  label,
  icon: Icon,
  active,
  badge,
}: {
  to: "/" | "/upcoming" | "/anytime" | "/areas";
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: number;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium",
        active ? "text-ink" : "text-ink-faint",
      )}
    >
      <Icon className="h-5 w-5" />
      {label}
      {badge !== undefined && badge > 0 && (
        <span className="absolute top-1 left-[calc(50%+6px)] rounded-full bg-terracotta px-1 text-[9px] leading-[14px] font-semibold text-white tabular-nums">
          {badge}
        </span>
      )}
    </Link>
  );
}

function MobileTabBar({
  pathname,
  awayLabel,
}: {
  pathname: string;
  awayLabel: string | null;
}) {
  const counts = useNavCounts();
  const { preference, cycleTheme, Icon: ThemeIcon } = useThemeToggle();
  const steward = useSteward();
  const moreActive =
    steward.open ||
    ["/history", "/rules", "/settings"].some((p) => isActive(pathname, p));
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] border-t border-border bg-rail/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden"
    >
      <TabLink
        to="/"
        label="Today"
        icon={SunMedium}
        active={pathname === "/"}
        badge={counts.today}
      />
      <TabLink
        to="/upcoming"
        label="Upcoming"
        icon={CalendarRange}
        active={isActive(pathname, "/upcoming")}
      />
      <TabLink
        to="/anytime"
        label="Anytime"
        icon={Inbox}
        active={isActive(pathname, "/anytime")}
      />
      <TabLink
        to="/areas"
        label="Areas"
        icon={LayoutGrid}
        active={isActive(pathname, "/areas")}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium outline-none",
            moreActive ? "text-ink" : "text-ink-faint",
          )}
        >
          <MoreHorizontal className="h-5 w-5" />
          More
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => steward.setOpen(true)}>
            <span className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-sage" />
              Steward
            </span>
          </DropdownMenuItem>
          <MoreLink to="/history" icon={History} label="History" />
          <MoreLink to="/rules" icon={Code2} label="Rules" />
          <MoreLink to="/settings" icon={Settings} label="Settings" />
          <DropdownMenuSeparator />
          {awayLabel && (
            <DropdownMenuItem asChild>
              <Link to="/settings" hash="away" className="text-sage">
                <span className="flex items-center gap-2">
                  <Palmtree className="h-3.5 w-3.5" />
                  {awayLabel}
                </span>
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault();
              cycleTheme();
            }}
          >
            <span className="flex items-center gap-2">
              <ThemeIcon className="h-3.5 w-3.5 text-ink-faint" />
              Theme
            </span>
            <span className="text-xs text-ink-faint capitalize">
              {preference}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}

function MoreLink({
  to,
  icon: Icon,
  label,
}: {
  to: "/history" | "/rules" | "/settings";
  icon: LucideIcon;
  label: string;
}) {
  return (
    <DropdownMenuItem asChild>
      <Link to={to}>
        <span className="flex items-center gap-2">
          <Icon className="h-3.5 w-3.5 text-ink-faint" />
          {label}
        </span>
      </Link>
    </DropdownMenuItem>
  );
}

function CenteredMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6 text-center">
      {children}
    </div>
  );
}

/** Hosts `?task=` details: a 420px split pane at ≥1024px, a drawer below. */
function InspectorHost() {
  const { task, edit } = useSearch({ strict: false });
  const inspector = useInspector();
  const steward = useSteward();
  const wide = useMediaQuery("(min-width: 1024px)");
  if (!task || (wide && steward.open)) return null;
  const content = (
    <TaskInspector
      taskId={task}
      editSchedule={edit === "schedule"}
      onClose={inspector.close}
    />
  );
  if (wide) {
    return (
      <aside
        aria-label="Task details"
        className="sticky top-0 h-dvh w-[420px] shrink-0 border-l border-border bg-surface"
      >
        {content}
      </aside>
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && inspector.close()}>
      <DrawerContent title="Task details">{content}</DrawerContent>
    </Dialog>
  );
}

/** Hosts the optional AI Steward drawer: a 440px split pane at ≥1024px, a sheet below. */
function StewardHost() {
  const steward = useSteward();
  const wide = useMediaQuery("(min-width: 1024px)");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        steward.toggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [steward]);

  if (!steward.open) return null;

  const content = <StewardDrawer onClose={() => steward.setOpen(false)} />;
  if (wide) {
    return (
      <aside
        aria-label="AI Steward"
        className="sticky top-0 h-dvh w-[440px] shrink-0 border-l border-border bg-surface"
      >
        {content}
      </aside>
    );
  }
  return (
    <Dialog open onOpenChange={steward.setOpen}>
      <DrawerContent title="Steward">{content}</DrawerContent>
    </Dialog>
  );
}

export function AppShell() {
  const authQuery = useAuthStatus();
  const authenticated = Boolean(authQuery.data?.authenticated);
  const household = useHousehold(authenticated).data;
  const away = useAwayPeriods(authenticated).data;
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  if (authQuery.isLoading) {
    return (
      <CenteredMessage>
        <span className="flex items-center gap-2 text-[13px] text-ink-muted">
          <BrandMark className="animate-pulse" />
          Opening Horologia…
        </span>
      </CenteredMessage>
    );
  }

  if (authQuery.error || !authQuery.data) {
    return (
      <CenteredMessage>
        <div className="max-w-sm">
          <p className="text-[15px] font-semibold text-ink">
            Cannot reach Horologia
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Check that the server is running, then try again.
          </p>
          <Button
            variant="primary"
            className="mt-4"
            onClick={() => void authQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      </CenteredMessage>
    );
  }

  if (authQuery.data.setupRequired || !authQuery.data.authenticated) {
    return <AuthGate status={authQuery.data} />;
  }

  const user = authQuery.data.user;
  const name = household?.name.trim() ?? "";
  const householdName =
    name &&
    name.toLowerCase() !== "horologia" &&
    name.toLowerCase() !== "our home"
      ? name
      : null;
  const activeAway = away?.find((p) => isAwayPeriodActive(p));
  const awayLabel = activeAway
    ? `Away: ${activeAway.label} · until ${formatPlainDate(activeAway.endDate)}`
    : null;

  return (
    <StewardProvider>
      <div className="flex min-h-dvh w-full max-w-full overflow-x-clip">
        <Sidebar
          pathname={pathname}
          householdName={householdName}
          awayLabel={awayLabel}
          user={user}
        />
        <div className="flex min-w-0 flex-1">
          <main className="min-w-0 max-w-full flex-1 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
            <Outlet />
          </main>
          <InspectorHost />
          <StewardHost />
        </div>
        <MobileTabBar pathname={pathname} awayLabel={awayLabel} />
      </div>
    </StewardProvider>
  );
}
