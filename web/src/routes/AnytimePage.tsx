import { Link } from "@tanstack/react-router";
import { useMemo, useRef } from "react";

import { AreaGlyph } from "../components/AreaDialog";
import { PageHeader } from "../components/PageHeader";
import { QuickAdd, type QuickAddHandle } from "../components/QuickAdd";
import {
  EmptyState,
  ListSkeleton,
  TaskSection,
  useTaskRows,
} from "../components/TaskList";
import { getErrorMessage, type TaskWithProjection } from "../lib/api";
import { useAreas } from "../lib/queries";
import { byCreated } from "../lib/sort";
import { useVisibleTasks } from "../lib/useVisibleTasks";

const isAnytimeBucket = (task: TaskWithProjection) =>
  task.projection.bucket === "anytime";

/** Every open one-off without a date, grouped by area. */
export function AnytimePage() {
  const quickAdd = useRef<QuickAddHandle | null>(null);
  const { query, tasks, search, setSearch } = useVisibleTasks(isAnytimeBucket);
  const areasQuery = useAreas();
  const areas = areasQuery.data ?? [];
  const renderRows = useTaskRows({ showArea: false });

  const groups = useMemo(() => {
    const knownAreaIds = new Set(areas.map((a) => a.id));
    const byArea = new Map<string | null, TaskWithProjection[]>();
    for (const task of tasks) {
      const key =
        task.areaId && knownAreaIds.has(task.areaId) ? task.areaId : null;
      const list = byArea.get(key) ?? [];
      list.push(task);
      byArea.set(key, list);
    }
    const ordered = [...areas]
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .flatMap((area) => {
        const list = byArea.get(area.id);
        return list ? [{ area, tasks: list.sort(byCreated) }] : [];
      });
    const loose = byArea.get(null);
    return {
      ordered,
      loose: loose ? loose.sort(byCreated) : [],
    };
  }, [tasks, areas]);

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Anytime"
        search={search}
        onSearchChange={setSearch}
        onNewTask={() => quickAdd.current?.focus()}
      />
      <QuickAdd ref={quickAdd} defaultDue={null} />

      {query.isLoading || areasQuery.isLoading ? (
        <ListSkeleton />
      ) : query.error ? (
        <EmptyState title="Could not load tasks">
          {getErrorMessage(query.error)}
        </EmptyState>
      ) : tasks.length === 0 ? (
        <EmptyState title={search ? "No matches" : "Nothing open"}>
          {search
            ? "Try a different search."
            : "One-off tasks without a date collect here until you get to them."}
        </EmptyState>
      ) : (
        <>
          {groups.ordered.map(({ area, tasks: list }) => (
            <TaskSection
              key={area.id}
              title={area.name}
              count={list.length}
              aside={
                <Link
                  to="/areas/$areaId"
                  params={{ areaId: area.id }}
                  aria-label={`Open ${area.name}`}
                  className="rounded p-0.5 hover:bg-hover"
                >
                  <AreaGlyph area={area} className="h-3 w-3" />
                </Link>
              }
            >
              {renderRows(list)}
            </TaskSection>
          ))}
          {groups.loose.length > 0 && (
            <TaskSection title="No area" count={groups.loose.length}>
              {renderRows(groups.loose)}
            </TaskSection>
          )}
        </>
      )}
    </div>
  );
}
