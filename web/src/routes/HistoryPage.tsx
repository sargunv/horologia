import { useQuery } from "@tanstack/react-query";
import {
  BellOff,
  Bell,
  Check,
  Code2,
  FastForward,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";

import { PageHeader } from "../components/PageHeader";
import { EmptyState, ListSkeleton } from "../components/TaskList";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  type TaskEvent,
  type TaskEventKind,
} from "../lib/api";
import {
  formatPlainDate,
  formatTimestamp,
  todayPlainDate,
  addDaysPlainDate,
} from "../lib/dates";
import { useAllTasksWithArchived, useUsers } from "../lib/queries";
import { useTaskActions } from "../lib/useTaskActions";
import { useInspector } from "../lib/view";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Select } from "../ui/Select";

const VERB: Record<TaskEventKind, string> = {
  completed: "completed",
  skipped: "skipped",
  snoozed: "snoozed",
  unsnoozed: "unsnoozed",
  rule_triggered: "rule ran on",
  created: "created",
};

function EventIcon({ kind }: { kind: TaskEventKind }) {
  const cls = "h-3.5 w-3.5";
  switch (kind) {
    case "completed":
      return <Check className={cn(cls, "text-sage")} strokeWidth={2.5} />;
    case "skipped":
      return <FastForward className={cn(cls, "text-ochre")} />;
    case "snoozed":
      return <BellOff className={cn(cls, "text-stone")} />;
    case "unsnoozed":
      return <Bell className={cn(cls, "text-stone")} />;
    case "rule_triggered":
      return <Code2 className={cn(cls, "text-accent")} />;
    case "created":
      return <Sparkles className={cn(cls, "text-ink-faint")} />;
  }
}

function localDay(iso: string): string {
  const d = new Date(iso);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function dayLabel(day: string): string {
  const today = todayPlainDate();
  if (day === today) return "Today";
  if (day === addDaysPlainDate(today, -1)) return "Yesterday";
  return formatPlainDate(day);
}

function timeOfDay(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

/** A chronological household activity log with member/task filters and Undo. */
export function HistoryPage() {
  const [userFilter, setUserFilter] = useState("__all__");
  const [taskFilter, setTaskFilter] = useState("__all__");
  const users = useUsers().data ?? [];
  const tasks = useAllTasksWithArchived().data ?? [];
  const actions = useTaskActions();
  const inspector = useInspector();

  const params = {
    userId: userFilter === "__all__" ? undefined : userFilter,
    taskId: taskFilter === "__all__" ? undefined : taskFilter,
    limit: 150,
  };
  const events = useQuery({
    queryKey: queryKeys.events(params),
    queryFn: async () =>
      unwrapData(await api.GET("/events", { params: { query: params } })),
  });

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const days = useMemo(() => {
    const groups: Array<{ day: string; events: TaskEvent[] }> = [];
    for (const ev of events.data ?? []) {
      const day = localDay(ev.occurredAt);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.events.push(ev);
      else groups.push({ day, events: [ev] });
    }
    return groups;
  }, [events.data]);

  const taskOptions = [
    { value: "__all__", label: "All tasks" },
    ...[...tasks]
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((t) => ({ value: t.id, label: t.title })),
  ];

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="History"
        personFilter={false}
        actions={
          <div className="flex items-center gap-1.5">
            <Select
              size="sm"
              ariaLabel="Member"
              className="w-32 sm:w-36"
              value={userFilter}
              onValueChange={setUserFilter}
              options={[
                { value: "__all__", label: "Everyone" },
                ...users.map((u) => ({ value: u.id, label: u.displayName })),
              ]}
            />
            <Select
              size="sm"
              ariaLabel="Task"
              className="hidden w-44 sm:inline-flex"
              value={taskFilter}
              onValueChange={setTaskFilter}
              options={taskOptions}
            />
          </div>
        }
      />

      {events.isLoading ? (
        <ListSkeleton />
      ) : events.error ? (
        <EmptyState title="Could not load activity">
          {getErrorMessage(events.error)}
        </EmptyState>
      ) : days.length === 0 ? (
        <EmptyState title="No activity yet">
          Completions, skips, snoozes and rule runs will appear here.
        </EmptyState>
      ) : (
        days.map(({ day, events: list }) => (
          <section key={day} className="border-b border-border">
            <h2 className="flex h-8 items-center border-b border-border px-4 text-xs font-semibold text-ink-muted">
              {dayLabel(day)}
            </h2>
            <ol className="divide-y divide-border">
              {list.map((ev) => {
                const actor = ev.actorUserId
                  ? userMap.get(ev.actorUserId)
                  : undefined;
                const undoable =
                  !ev.undoneAt &&
                  (ev.kind === "completed" ||
                    ev.kind === "skipped" ||
                    ev.kind === "snoozed");
                return (
                  <li
                    key={ev.id}
                    className={cn(
                      "group flex min-h-10 items-center gap-3 px-4 py-1.5",
                      ev.undoneAt && "opacity-55",
                    )}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <EventIcon kind={ev.kind} />
                    </span>
                    <div className="min-w-0 flex-1 text-[13px] leading-snug">
                      <p className="truncate">
                        <span className="text-ink-muted">
                          {actor ? actor.displayName : "Someone"}{" "}
                          {VERB[ev.kind]}{" "}
                        </span>
                        <button
                          type="button"
                          onClick={() => inspector.open(ev.taskId)}
                          className={cn(
                            "font-medium text-ink hover:underline",
                            ev.undoneAt && "line-through",
                          )}
                        >
                          {ev.taskTitle}
                        </button>
                        {ev.undoneAt && (
                          <span className="text-ink-faint"> · undone</span>
                        )}
                      </p>
                      {ev.note && (
                        <p className="truncate text-xs text-ink-faint">
                          {ev.note}
                        </p>
                      )}
                    </div>
                    {undoable && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => void actions.undo(ev.taskId, ev.id)}
                        className="md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Undo
                      </Button>
                    )}
                    <time
                      dateTime={ev.occurredAt}
                      title={formatTimestamp(ev.occurredAt)}
                      className="w-16 shrink-0 text-right text-xs text-ink-faint tabular-nums"
                    >
                      {timeOfDay(ev.occurredAt)}
                    </time>
                  </li>
                );
              })}
            </ol>
          </section>
        ))
      )}
    </div>
  );
}
