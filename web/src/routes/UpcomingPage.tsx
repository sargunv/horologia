import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useMemo, useRef } from "react";

import { PageHeader } from "../components/PageHeader";
import { QuickAdd, type QuickAddHandle } from "../components/QuickAdd";
import {
  EmptyState,
  ListSkeleton,
  TaskSection,
  useTaskRows,
} from "../components/TaskList";
import { getErrorMessage, type TaskWithProjection } from "../lib/api";
import { dayGroupFor, todayPlainDate, type DayGroup } from "../lib/dates";
import { byDueDate } from "../lib/sort";
import { useVisibleTasks } from "../lib/useVisibleTasks";

/** Everything with a date ahead, grouped by day, then Next week and Later. */
export function UpcomingPage() {
  const quickAdd = useRef<QuickAddHandle | null>(null);
  const { query, tasks, search, setSearch } = useVisibleTasks();
  const renderRows = useTaskRows({ showArea: true });

  const { overdueCount, groups } = useMemo(() => {
    const today = todayPlainDate();
    let overdue = 0;
    const map = new Map<
      string,
      { group: DayGroup; tasks: TaskWithProjection[] }
    >();
    for (const task of tasks) {
      const { bucket, nextDueDate } = task.projection;
      if (bucket === "overdue") {
        overdue += 1;
        continue;
      }
      const dated =
        bucket === "due_today" ||
        bucket === "upcoming" ||
        bucket === "scheduled" ||
        (bucket === "fresh" && nextDueDate !== null);
      if (!dated) continue;
      const group = dayGroupFor(
        nextDueDate ? nextDueDate.slice(0, 10) : null,
        today,
      );
      const entry = map.get(group.key) ?? { group, tasks: [] };
      entry.tasks.push(task);
      map.set(group.key, entry);
    }
    const sorted = [...map.values()].sort(
      (a, b) => a.group.order - b.group.order,
    );
    for (const entry of sorted) entry.tasks.sort(byDueDate);
    return { overdueCount: overdue, groups: sorted };
  }, [tasks]);

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Upcoming"
        search={search}
        onSearchChange={setSearch}
        onNewTask={() => quickAdd.current?.focus()}
      />
      <QuickAdd ref={quickAdd} defaultDue="tomorrow" />

      {overdueCount > 0 && (
        <Link
          to="/"
          className="flex h-9 items-center gap-2 border-b border-border px-4 text-[13px] text-terracotta hover:bg-terracotta-soft/50"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-terracotta" />
          {overdueCount} overdue
          <ArrowRight className="h-3 w-3" />
          <span className="text-ink-faint">See Today</span>
        </Link>
      )}

      {query.isLoading ? (
        <ListSkeleton />
      ) : query.error ? (
        <EmptyState title="Could not load tasks">
          {getErrorMessage(query.error)}
        </EmptyState>
      ) : groups.length === 0 ? (
        <EmptyState title={search ? "No matches" : "Nothing scheduled ahead"}>
          {search
            ? "Try a different search."
            : "Dated and repeating tasks will line up here by day."}
        </EmptyState>
      ) : (
        groups.map(({ group, tasks: list }) => (
          <TaskSection
            key={group.key}
            title={group.label}
            count={list.length}
            tone={group.key === "today" ? "ochre" : undefined}
          >
            {renderRows(list)}
          </TaskSection>
        ))
      )}
    </div>
  );
}
