import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { Suspense, lazy } from "react";

import { AppShell } from "./components/AppShell";
import { AnytimePage } from "./routes/AnytimePage";
import { AreaPage } from "./routes/AreaPage";
import { AreasPage } from "./routes/AreasPage";
import { HistoryPage } from "./routes/HistoryPage";
import { SettingsPage } from "./routes/SettingsPage";
import { TodayPage } from "./routes/TodayPage";
import { UpcomingPage } from "./routes/UpcomingPage";

const LazyRulesPage = lazy(() =>
  import("./routes/RulesPage").then((mod) => ({ default: mod.RulesPage })),
);

const LazyStewardPage = lazy(() =>
  import("./routes/StewardPage").then((mod) => ({ default: mod.StewardPage })),
);

function RulesRouteComponent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-12 items-center border-b border-border px-4 text-[13px] text-ink-faint">
          Loading rules…
        </div>
      }
    >
      <LazyRulesPage />
    </Suspense>
  );
}

function StewardRouteComponent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-12 items-center border-b border-border px-4 text-[13px] text-ink-faint">
          Loading Steward…
        </div>
      }
    >
      <LazyStewardPage />
    </Suspense>
  );
}

export interface StewardSearch {
  session?: string;
  new?: boolean;
  prompt?: string;
}

/** `?task=<id>` opens the inspector beside any list; `edit=schedule` opens its schedule editor. */
export interface AppSearch {
  task?: string;
  edit?: "schedule";
}

const rootRoute = createRootRoute({
  validateSearch: (search: Record<string, unknown>): AppSearch => ({
    task:
      typeof search["task"] === "string" && search["task"].length > 0
        ? search["task"]
        : undefined,
    edit: search["edit"] === "schedule" ? "schedule" : undefined,
  }),
  component: AppShell,
});

const todayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: TodayPage,
});

const upcomingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/upcoming",
  component: UpcomingPage,
});

const anytimeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/anytime",
  component: AnytimePage,
});

const areasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/areas",
  component: AreasPage,
});

export const areaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/areas/$areaId",
  component: AreaRouteComponent,
});

function AreaRouteComponent() {
  const { areaId } = areaRoute.useParams();
  return <AreaPage key={areaId} areaId={areaId} />;
}

const historyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/history",
  component: HistoryPage,
});

const rulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/rules",
  component: RulesRouteComponent,
});

const stewardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/steward",
  validateSearch: (search: Record<string, unknown>): StewardSearch => ({
    session:
      typeof search["session"] === "string" && search["session"].length > 0
        ? search["session"]
        : undefined,
    new: search["new"] === true || search["new"] === "true" ? true : undefined,
    prompt:
      typeof search["prompt"] === "string" && search["prompt"].length > 0
        ? search["prompt"]
        : undefined,
  }),
  component: StewardRouteComponent,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  todayRoute,
  upcomingRoute,
  anytimeRoute,
  areasRoute,
  areaRoute,
  historyRoute,
  rulesRoute,
  stewardRoute,
  settingsRoute,
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
