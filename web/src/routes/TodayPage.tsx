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
import { formatPlainDate, todayPlainDate } from "../lib/dates";
import { byDueDate, byUrgency } from "../lib/sort";
import { useVisibleTasks } from "../lib/useVisibleTasks";

export function TodayPage() {
  const quickAdd = useRef<QuickAddHandle | null>(null);
  const { query, tasks, search, setSearch } = useVisibleTasks();
  const renderRows = useTaskRows({ showArea: true });

  const groups = useMemo(() => {
    const overdue: TaskWithProjection[] = [];
    const today: TaskWithProjection[] = [];
    const upcoming: TaskWithProjection[] = [];
    const later: TaskWithProjection[] = [];
    let anytime = 0;
    for (const task of tasks) {
      switch (task.projection.bucket) {
        case "overdue":
          overdue.push(task);
          break;
        case "due_today":
          today.push(task);
          break;
        case "upcoming":
          upcoming.push(task);
          break;
        case "anytime":
          anytime += 1;
          break;
        case "completed":
          break;
        default:
          later.push(task);
      }
    }
    overdue.sort(byUrgency);
    today.sort(byUrgency);
    upcoming.sort(byDueDate);
    later.sort(byDueDate);
    return { overdue, today, upcoming, later, anytime };
  }, [tasks]);

  const clear = groups.overdue.length === 0 && groups.today.length === 0;

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title={
          <>
            Today
            <span className="ml-2 text-[13px] font-normal text-ink-faint">
              {formatPlainDate(todayPlainDate())}
            </span>
          </>
        }
        search={search}
        onSearchChange={setSearch}
        onNewTask={() => quickAdd.current?.focus()}
      />
      <QuickAdd ref={quickAdd} defaultDue="today" />

      {query.isLoading ? (
        <ListSkeleton />
      ) : query.error ? (
        <EmptyState title="Could not load tasks">
          {getErrorMessage(query.error)}
        </EmptyState>
      ) : (
        <>
          {groups.overdue.length > 0 && (
            <TaskSection
              title="Overdue"
              count={groups.overdue.length}
              tone="terracotta"
            >
              {renderRows(groups.overdue)}
            </TaskSection>
          )}
          {groups.today.length > 0 && (
            <TaskSection title="Today" count={groups.today.length} tone="ochre">
              {renderRows(groups.today)}
            </TaskSection>
          )}

          {clear && (
            <div className="border-b border-border px-4 py-8 text-center">
              <p className="text-sm font-medium text-ink">
                {search
                  ? "Nothing due matches your search"
                  : "All clear for today"}
              </p>
              {groups.anytime > 0 && !search && (
                <Link
                  to="/anytime"
                  className="mt-1.5 inline-flex items-center gap-1 text-[13px] text-ink-muted hover:text-accent"
                >
                  {groups.anytime} open task{groups.anytime === 1 ? "" : "s"} in
                  Anytime
                  <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>
          )}

          {groups.upcoming.length > 0 && (
            <TaskSection title="Coming up" count={groups.upcoming.length}>
              {renderRows(groups.upcoming)}
            </TaskSection>
          )}

          {groups.later.length > 0 && (
            <TaskSection
              title="Later & quiet"
              count={groups.later.length}
              collapsible
              defaultOpen={false}
            >
              {renderRows(groups.later)}
            </TaskSection>
          )}
        </>
      )}
    </div>
  );
}
