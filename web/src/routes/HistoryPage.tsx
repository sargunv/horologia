import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellOff,
  Check,
  Code2,
  FastForward,
  Palmtree,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AwayPeriod,
  type TaskEvent,
  type TaskEventKind,
} from "../lib/api";
import {
  addDaysPlainDate,
  formatPlainDateLong,
  formatRelativeTime,
  formatTimestamp,
  isAwayPeriodActive,
  isAwayPeriodUpcoming,
  todayPlainDate,
} from "../lib/dates";
import { useToast } from "../lib/toast";
import { Badge, type BadgeTone } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Field, Input } from "../ui/Input";
import { Select } from "../ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";

function eventMeta(kind: TaskEventKind): { label: string; tone: BadgeTone } {
  switch (kind) {
    case "completed":
      return { label: "Completed", tone: "sage" };
    case "skipped":
      return { label: "Skipped", tone: "ochre" };
    case "snoozed":
      return { label: "Snoozed", tone: "stone" };
    case "unsnoozed":
      return { label: "Unsnoozed", tone: "neutral" };
    case "rule_triggered":
      return { label: "Rule action", tone: "accent" };
    case "created":
      return { label: "Created", tone: "neutral" };
  }
}

function EventIcon({ kind }: { kind: TaskEventKind }) {
  switch (kind) {
    case "completed":
      return <Check className="h-3.5 w-3.5 text-sage" />;
    case "skipped":
      return <FastForward className="h-3.5 w-3.5 text-ochre" />;
    case "snoozed":
      return <BellOff className="h-3.5 w-3.5 text-stone" />;
    case "rule_triggered":
      return <Code2 className="h-3.5 w-3.5 text-accent" />;
    default:
      return <Sparkles className="h-3.5 w-3.5 text-ink-faint" />;
  }
}

export function HistoryPage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-9">
      <div>
        <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
          History & Away
        </h1>
        <p className="mt-1.5 text-sm text-ink-muted">
          Look back at when chores were last done, undo recent actions, or pause
          routines while out of town.
        </p>
      </div>

      <Tabs defaultValue="activity" className="mt-6">
        <TabsList className="w-full max-w-sm">
          <TabsTrigger value="activity">Activity log</TabsTrigger>
          <TabsTrigger value="away">Away periods</TabsTrigger>
        </TabsList>

        <TabsContent value="activity">
          <ActivityLogSection />
        </TabsContent>

        <TabsContent value="away">
          <AwayPeriodsSection />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ActivityLogSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [userFilter, setUserFilter] = useState("__all__");
  const [taskFilter, setTaskFilter] = useState("__all__");

  const usersQuery = useQuery({
    queryKey: queryKeys.users,
    queryFn: async () => unwrapData(await api.GET("/users")),
  });

  const tasksQuery = useQuery({
    queryKey: queryKeys.tasks({ includePaused: true, includeArchived: true }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: true } },
        }),
      ),
  });

  const eventsQuery = useQuery({
    queryKey: queryKeys.events({
      userId: userFilter === "__all__" ? undefined : userFilter,
      taskId: taskFilter === "__all__" ? undefined : taskFilter,
      limit: 100,
    }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/events", {
          params: {
            query: {
              userId: userFilter === "__all__" ? undefined : userFilter,
              taskId: taskFilter === "__all__" ? undefined : taskFilter,
              limit: 100,
            },
          },
        }),
      ),
  });

  const undoMutation = useMutation({
    mutationFn: async (ev: TaskEvent) => {
      const res = await api.POST("/tasks/{id}/undo", {
        params: { path: { id: ev.taskId } },
        body: { eventId: ev.id },
      });
      return unwrapData(res);
    },
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["events"] }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      ]);
      pushToast({ title: `Undid event for “${updated.title}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not undo event",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const users = usersQuery.data ?? [];
  const tasks = tasksQuery.data ?? [];
  const events = eventsQuery.data ?? [];
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const userOptions = [
    { value: "__all__", label: "All household members" },
    ...users.map((u) => ({ value: u.id, label: u.displayName })),
  ];

  const taskOptions = [
    { value: "__all__", label: "All tasks" },
    ...tasks.map((t) => ({ value: t.id, label: t.title })),
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-surface p-3.5 sm:grid-cols-2">
        <Field label="Member" htmlFor="history-member-filter">
          <Select
            id="history-member-filter"
            value={userFilter}
            onValueChange={setUserFilter}
            options={userOptions}
          />
        </Field>
        <Field label="Task" htmlFor="history-task-filter">
          <Select
            id="history-task-filter"
            value={taskFilter}
            onValueChange={setTaskFilter}
            options={taskOptions}
          />
        </Field>
      </div>

      {eventsQuery.isLoading ? (
        <div className="flex flex-col gap-2">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-16 animate-pulse rounded-xl bg-surface/70"
            />
          ))}
        </div>
      ) : eventsQuery.error ? (
        <div className="rounded-xl border border-terracotta/30 bg-terracotta-soft p-4 text-sm text-terracotta">
          Could not load activity log: {getErrorMessage(eventsQuery.error)}
        </div>
      ) : events.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">
            No recorded activity yet
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Completions, skips, snoozes, and rule runs will appear here in
            order.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-sm)]">
          {events.map((ev) => {
            const meta = eventMeta(ev.kind);
            const actor = ev.actorUserId
              ? userMap.get(ev.actorUserId)
              : undefined;
            const canUndo =
              !ev.undoneAt &&
              (ev.kind === "completed" ||
                ev.kind === "skipped" ||
                ev.kind === "snoozed");

            return (
              <li
                key={ev.id}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${
                  ev.undoneAt ? "opacity-55" : ""
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-subtle">
                    <EventIcon kind={ev.kind} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`truncate text-sm font-medium text-ink ${
                          ev.undoneAt ? "line-through" : ""
                        }`}
                      >
                        {ev.taskTitle}
                      </span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {ev.undoneAt && <Badge tone="stone">Undone</Badge>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-muted">
                      {actor && (
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: actor.accentColor }}
                          />
                          {actor.displayName}
                        </span>
                      )}
                      <span title={formatTimestamp(ev.occurredAt)}>
                        {formatRelativeTime(ev.occurredAt)}
                      </span>
                      <span className="font-mono text-[11px] text-ink-faint tabular-nums">
                        {formatTimestamp(ev.occurredAt)}
                      </span>
                    </div>
                    {ev.note && (
                      <p className="mt-1 text-xs text-ink-muted italic">
                        “{ev.note}”
                      </p>
                    )}
                  </div>
                </div>

                {canUndo && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={undoMutation.isPending}
                    onClick={() => undoMutation.mutate(ev)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Undo
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function AwayPeriodsSection() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const today = todayPlainDate();
  const [label, setLabel] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(addDaysPlainDate(today, 5));

  const [editing, setEditing] = useState<AwayPeriod | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");

  const awayQuery = useQuery({
    queryKey: queryKeys.awayPeriods,
    queryFn: async () => unwrapData(await api.GET("/away-periods")),
  });

  const invalidateAway = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.awayPeriods }),
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST("/away-periods", {
        body: {
          label: label.trim(),
          startDate,
          endDate,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (created) => {
      await invalidateAway();
      pushToast({ title: `Scheduled away period “${created.label}”` });
      setLabel("");
    },
    onError: (err) => {
      pushToast({
        title: "Could not add away period",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await api.PATCH("/away-periods/{id}", {
        params: { path: { id } },
        body: {
          label: editLabel.trim(),
          startDate: editStart,
          endDate: editEnd,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (updated) => {
      await invalidateAway();
      pushToast({ title: `Updated “${updated.label}”` });
      setEditing(null);
    },
    onError: (err) => {
      pushToast({
        title: "Could not update away period",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (period: AwayPeriod) => {
      const res = await api.DELETE("/away-periods/{id}", {
        params: { path: { id: period.id } },
      });
      unwrapVoid(res);
      return period;
    },
    onSuccess: async (period) => {
      await invalidateAway();
      pushToast({ title: `Removed “${period.label}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not delete away period",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!label.trim() || !startDate || !endDate) return;
    createMutation.mutate();
  };

  const periods = awayQuery.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-border bg-surface p-5 shadow-[var(--shadow-sm)]"
      >
        <div className="flex items-center gap-2">
          <Palmtree className="h-4.5 w-4.5 text-sage" />
          <h2 className="font-display text-lg font-medium text-ink">
            Plan an away period
          </h2>
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          Floating chores freeze their decay clocks while you are away; bills
          marked “Keep active” stay on schedule.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
          <Field label="Trip or label" htmlFor="away-label">
            <Input
              id="away-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Autumn road trip"
              required
            />
          </Field>
          <Field label="Start date" htmlFor="away-start">
            <Input
              id="away-start"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (endDate < e.target.value) setEndDate(e.target.value);
              }}
              required
            />
          </Field>
          <Field label="End date" htmlFor="away-end">
            <Input
              id="away-end"
              type="date"
              min={startDate}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </Field>
        </div>

        <div className="mt-4 flex justify-end">
          <Button
            type="submit"
            variant="primary"
            disabled={createMutation.isPending || !label.trim()}
          >
            <Plus className="h-4 w-4" />
            {createMutation.isPending ? "Saving…" : "Add away period"}
          </Button>
        </div>
      </form>

      {awayQuery.isLoading ? (
        <div className="h-24 animate-pulse rounded-2xl bg-surface/70" />
      ) : periods.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">
            No away periods scheduled
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            When you head out of town, add your dates above so you never return
            to a wall of overdue chores.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {periods.map((period) => {
            const active = isAwayPeriodActive(period);
            const upcoming = isAwayPeriodUpcoming(period);
            const isEdit = editing?.id === period.id;

            if (isEdit) {
              return (
                <li
                  key={period.id}
                  className="rounded-2xl border border-accent bg-surface p-4 shadow-[var(--shadow-sm)]"
                >
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!editLabel.trim()) return;
                      updateMutation.mutate(period.id);
                    }}
                    className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_1fr]"
                  >
                    <Input
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      required
                    />
                    <Input
                      type="date"
                      value={editStart}
                      onChange={(e) => setEditStart(e.target.value)}
                      required
                    />
                    <Input
                      type="date"
                      min={editStart}
                      value={editEnd}
                      onChange={(e) => setEditEnd(e.target.value)}
                      required
                    />
                    <div className="flex justify-end gap-2 sm:col-span-3">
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
                  </form>
                </li>
              );
            }

            return (
              <li
                key={period.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3.5 shadow-[var(--shadow-sm)]"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {period.label}
                    </span>
                    {active ? (
                      <Badge tone="sage">Active now</Badge>
                    ) : upcoming ? (
                      <Badge tone="ochre">Upcoming</Badge>
                    ) : (
                      <Badge tone="stone">Past</Badge>
                    )}
                  </div>
                  <p className="mt-1 font-mono text-xs text-ink-muted tabular-nums">
                    {formatPlainDateLong(period.startDate)} —{" "}
                    {formatPlainDateLong(period.endDate)}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${period.label}`}
                    onClick={() => {
                      setEditing(period);
                      setEditLabel(period.label);
                      setEditStart(period.startDate);
                      setEditEnd(period.endDate);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${period.label}`}
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(period)}
                    className="text-terracotta hover:bg-terracotta-soft hover:text-terracotta"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
