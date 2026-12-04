import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { Suspense, lazy } from "react";

import { AppShell } from "./components/AppShell";
import { AreasPage } from "./routes/AreasPage";
import { FocusPage } from "./routes/FocusPage";
import { HistoryPage } from "./routes/HistoryPage";
import { SettingsPage } from "./routes/SettingsPage";

const LazyRulesPage = lazy(() =>
  import("./routes/RulesPage").then((mod) => ({ default: mod.RulesPage })),
);

function RulesRouteComponent() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl px-4 py-9 sm:px-8">
          <div className="h-10 w-44 animate-pulse rounded-xl bg-surface/70" />
          <div className="mt-6 h-80 animate-pulse rounded-2xl bg-surface/70" />
        </div>
      }
    >
      <LazyRulesPage />
    </Suspense>
  );
}

interface FocusSearch {
  area?: string;
}

const rootRoute = createRootRoute({
  component: AppShell,
});

const focusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search: Record<string, unknown>): FocusSearch => ({
    area:
      typeof search["area"] === "string" && search["area"].length > 0
        ? search["area"]
        : undefined,
  }),
  component: FocusRouteComponent,
});

function FocusRouteComponent() {
  const { area } = focusRoute.useSearch();
  return <FocusPage initialAreaId={area} />;
}

const areasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/areas",
  component: AreasPage,
});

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

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  focusRoute,
  areasRoute,
  historyRoute,
  rulesRoute,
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
