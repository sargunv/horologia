import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type AreaSummary,
  type AwayBehavior,
  type CalendarPattern,
  type DayOfMonth,
  type DurationUnit,
  type MissPolicy,
  type MonthDay,
  type NthWeekday,
  type Ownership,
  type Schedule,
  type SnapMode,
  type TaskModifiers,
  type TaskWithProjection,
  type User,
  type Weekday,
} from "../lib/api";
import { MONTHS, WEEKDAYS, formatMonthDay, todayPlainDate } from "../lib/dates";
import { useToast } from "../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog, DialogContent } from "../ui/Dialog";
import { Field, Input, Textarea } from "../ui/Input";
import { Select } from "../ui/Select";
import { Switch } from "../ui/Switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/Tabs";
import { SchedulePreviewPanel } from "./SchedulePreviewPanel";

type ScheduleKind = "once" | "after_completion" | "calendar";
type CalendarPatternKind =
  | "daily"
  | "weekly"
  | "monthly_day"
  | "monthly_weekday"
  | "yearly";
type OwnershipKind = "unassigned" | "fixed" | "rotating";
type MissPolicyKind = "accumulate" | "sticky" | "expire";

const NTH_OPTIONS: ReadonlyArray<{ value: NthWeekday; label: string }> = [
  { value: "first", label: "First" },
  { value: "second", label: "Second" },
  { value: "third", label: "Third" },
  { value: "fourth", label: "Fourth" },
  { value: "last", label: "Last" },
];

const UNIT_OPTIONS: ReadonlyArray<{ value: DurationUnit; label: string }> = [
  { value: "days", label: "Days" },
  { value: "weeks", label: "Weeks" },
  { value: "months", label: "Months" },
  { value: "years", label: "Years" },
];

const PATTERN_OPTIONS: ReadonlyArray<{
  value: CalendarPatternKind;
  label: string;
}> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly_day", label: "Monthly by day" },
  { value: "monthly_weekday", label: "Monthly by weekday" },
  { value: "yearly", label: "Yearly dates" },
];

const MISS_POLICY_CARDS: ReadonlyArray<{
  kind: MissPolicyKind;
  title: string;
  example: string;
  description: string;
}> = [
  {
    kind: "accumulate",
    title: "Accumulate",
    example: "Bills",
    description: "Missed slots pile up as open obligations until cleared.",
  },
  {
    kind: "sticky",
    title: "Sticky",
    example: "Filters",
    description: "Stays overdue as one single item until completed or skipped.",
  },
  {
    kind: "expire",
    title: "Expire",
    example: "Trash",
    description: "Rolls forward to the next slot after a grace window.",
  },
];

function clampInt(
  value: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function TaskEditorDialog({
  open,
  onOpenChange,
  task,
  defaultAreaId,
  areas,
  users,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: TaskWithProjection | null;
  defaultAreaId?: string | null;
  areas: ReadonlyArray<AreaSummary>;
  users: ReadonlyArray<User>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <TaskEditorForm
          key={
            task
              ? `edit-${task.id}-${task.updatedAt}`
              : `new-${defaultAreaId ?? "none"}`
          }
          task={task}
          defaultAreaId={defaultAreaId ?? null}
          areas={areas}
          users={users}
          onClose={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}

function TaskEditorForm({
  task,
  defaultAreaId,
  areas,
  users,
  onClose,
}: {
  task: TaskWithProjection | null;
  defaultAreaId: string | null;
  areas: ReadonlyArray<AreaSummary>;
  users: ReadonlyArray<User>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const isEditing = task !== null;

  // Core metadata
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [areaId, setAreaId] = useState<string>(
    task?.areaId ?? defaultAreaId ?? "__none__",
  );
  const [paused, setPaused] = useState<boolean>(task?.paused ?? false);

  // Ownership state
  const initialOwnership = task?.ownership ?? { kind: "unassigned" as const };
  const [ownershipKind, setOwnershipKind] = useState<OwnershipKind>(
    initialOwnership.kind,
  );
  const [fixedUserId, setFixedUserId] = useState<string>(
    initialOwnership.kind === "fixed"
      ? initialOwnership.userId
      : (users[0]?.id ?? ""),
  );
  const [rotatingUserIds, setRotatingUserIds] = useState<string[]>(
    initialOwnership.kind === "rotating"
      ? initialOwnership.userIds
      : users.map((u) => u.id),
  );
  const [rotatingNextIndex, setRotatingNextIndex] = useState<number>(
    initialOwnership.kind === "rotating" ? initialOwnership.nextIndex : 0,
  );

  // Schedule state
  const initSched = task?.schedule ?? {
    kind: "after_completion" as const,
    interval: { count: 7, unit: "days" as const },
  };
  const [scheduleKind, setScheduleKind] = useState<ScheduleKind>(
    initSched.kind,
  );

  // Once
  const [onceDue, setOnceDue] = useState<string>(
    initSched.kind === "once" ? (initSched.due ?? "") : todayPlainDate(),
  );

  // After completion
  const [afterCount, setAfterCount] = useState<number>(
    initSched.kind === "after_completion" ? initSched.interval.count : 7,
  );
  const [afterUnit, setAfterUnit] = useState<DurationUnit>(
    initSched.kind === "after_completion" ? initSched.interval.unit : "days",
  );

  // Calendar pattern
  const initPattern: CalendarPattern =
    initSched.kind === "calendar"
      ? initSched.pattern
      : { kind: "weekly", everyNWeeks: 1, weekdays: ["sun"] };
  const [patternKind, setPatternKind] = useState<CalendarPatternKind>(
    initPattern.kind,
  );
  const [everyNDays, setEveryNDays] = useState<number>(
    initPattern.kind === "daily" ? initPattern.everyNDays : 1,
  );
  const [everyNWeeks, setEveryNWeeks] = useState<number>(
    initPattern.kind === "weekly" ? initPattern.everyNWeeks : 1,
  );
  const [weeklyDays, setWeeklyDays] = useState<Weekday[]>(
    initPattern.kind === "weekly" ? initPattern.weekdays : ["tue"],
  );
  const [everyNMonthsDay, setEveryNMonthsDay] = useState<number>(
    initPattern.kind === "monthly_day" ? initPattern.everyNMonths : 1,
  );
  const [monthDayMode, setMonthDayMode] = useState<"day" | "last">(
    initPattern.kind === "monthly_day" ? initPattern.day.kind : "day",
  );
  const [monthDayNum, setMonthDayNum] = useState<number>(
    initPattern.kind === "monthly_day" && initPattern.day.kind === "day"
      ? initPattern.day.day
      : 1,
  );
  const [everyNMonthsWeekday, setEveryNMonthsWeekday] = useState<number>(
    initPattern.kind === "monthly_weekday" ? initPattern.everyNMonths : 1,
  );
  const [monthlyNth, setMonthlyNth] = useState<NthWeekday>(
    initPattern.kind === "monthly_weekday" ? initPattern.nth : "first",
  );
  const [monthlyWeekday, setMonthlyWeekday] = useState<Weekday>(
    initPattern.kind === "monthly_weekday" ? initPattern.weekday : "sun",
  );
  const [yearlyDates, setYearlyDates] = useState<MonthDay[]>(
    initPattern.kind === "yearly" && initPattern.dates.length > 0
      ? initPattern.dates
      : [
          { month: 4, day: 1 },
          { month: 11, day: 1 },
        ],
  );
  const [newYearMonth, setNewYearMonth] = useState<number>(5);
  const [newYearDay, setNewYearDay] = useState<number>(1);
  const [anchorDate, setAnchorDate] = useState<string>(
    initPattern.kind !== "yearly" ? (initPattern.anchorDate ?? "") : "",
  );

  // Miss policy
  const initMiss: MissPolicy =
    initSched.kind === "calendar" ? initSched.missPolicy : { kind: "sticky" };
  const [missKind, setMissKind] = useState<MissPolicyKind>(initMiss.kind);
  const [graceHours, setGraceHours] = useState<number>(
    initMiss.kind === "expire" ? initMiss.graceHours : 12,
  );

  // Modifiers
  const initMod = task?.modifiers ?? {};
  const hasAnyInitialModifier = Boolean(
    initMod.preferredDays ||
    initMod.season ||
    (initMod.leadDays !== undefined && initMod.leadDays !== null) ||
    (initMod.leadDueness !== undefined && initMod.leadDueness !== null) ||
    initMod.awayBehavior,
  );
  const [modifiersOpen, setModifiersOpen] = useState<boolean>(
    hasAnyInitialModifier,
  );

  const [prefEnabled, setPrefEnabled] = useState<boolean>(
    Boolean(initMod.preferredDays),
  );
  const [prefWeekdays, setPrefWeekdays] = useState<Weekday[]>(
    initMod.preferredDays?.weekdays ?? ["sat"],
  );
  const [prefSnapMode, setPrefSnapMode] = useState<SnapMode>(
    initMod.preferredDays?.mode ?? "next",
  );

  const [seasonEnabled, setSeasonEnabled] = useState<boolean>(
    Boolean(initMod.season),
  );
  const [seasonStart, setSeasonStart] = useState<MonthDay>(
    initMod.season?.start ?? { month: 4, day: 1 },
  );
  const [seasonEnd, setSeasonEnd] = useState<MonthDay>(
    initMod.season?.end ?? { month: 10, day: 31 },
  );

  const [leadDaysStr, setLeadDaysStr] = useState<string>(
    initMod.leadDays !== null && initMod.leadDays !== undefined
      ? String(initMod.leadDays)
      : "",
  );
  const [leadDuenessStr, setLeadDuenessStr] = useState<string>(
    initMod.leadDueness !== null && initMod.leadDueness !== undefined
      ? String(Math.round(initMod.leadDueness * 100))
      : "",
  );

  const [awayBehavior, setAwayBehavior] = useState<AwayBehavior>(
    initMod.awayBehavior ?? "pause_while_away",
  );

  const [confirmDelete, setConfirmDelete] = useState(false);

  // Build typed Schedule & Modifiers
  const buildSchedule = (): Schedule => {
    if (scheduleKind === "once") {
      return {
        kind: "once",
        due: onceDue.trim() ? onceDue.trim() : null,
      };
    }
    if (scheduleKind === "after_completion") {
      return {
        kind: "after_completion",
        interval: {
          count: Math.max(1, afterCount),
          unit: afterUnit,
        },
      };
    }

    let pattern: CalendarPattern;
    const anchor = anchorDate.trim() ? anchorDate.trim() : null;
    if (patternKind === "daily") {
      pattern = {
        kind: "daily",
        everyNDays: Math.max(1, everyNDays),
        anchorDate: anchor,
      };
    } else if (patternKind === "weekly") {
      pattern = {
        kind: "weekly",
        everyNWeeks: Math.max(1, everyNWeeks),
        weekdays: weeklyDays.length > 0 ? weeklyDays : ["mon"],
        anchorDate: anchor,
      };
    } else if (patternKind === "monthly_day") {
      const day: DayOfMonth =
        monthDayMode === "last"
          ? { kind: "last" }
          : { kind: "day", day: Math.max(1, Math.min(31, monthDayNum)) };
      pattern = {
        kind: "monthly_day",
        everyNMonths: Math.max(1, everyNMonthsDay),
        day,
        anchorDate: anchor,
      };
    } else if (patternKind === "monthly_weekday") {
      pattern = {
        kind: "monthly_weekday",
        everyNMonths: Math.max(1, everyNMonthsWeekday),
        nth: monthlyNth,
        weekday: monthlyWeekday,
        anchorDate: anchor,
      };
    } else {
      pattern = {
        kind: "yearly",
        dates: yearlyDates.length > 0 ? yearlyDates : [{ month: 1, day: 1 }],
      };
    }

    const missPolicy: MissPolicy =
      missKind === "accumulate"
        ? { kind: "accumulate" }
        : missKind === "expire"
          ? { kind: "expire", graceHours: Math.max(0, graceHours) }
          : { kind: "sticky" };

    return {
      kind: "calendar",
      pattern,
      missPolicy,
    };
  };

  const buildModifiers = (): TaskModifiers => {
    const parsedLeadDays =
      leadDaysStr.trim() !== "" ? clampInt(leadDaysStr, 0, 365, 0) : null;
    const parsedLeadDueness =
      leadDuenessStr.trim() !== ""
        ? Math.max(
            0.05,
            Math.min(1, clampInt(leadDuenessStr, 5, 100, 75) / 100),
          )
        : null;

    return {
      preferredDays:
        scheduleKind === "after_completion" &&
        prefEnabled &&
        prefWeekdays.length > 0
          ? { weekdays: prefWeekdays, mode: prefSnapMode }
          : null,
      season: seasonEnabled ? { start: seasonStart, end: seasonEnd } : null,
      leadDays: scheduleKind !== "after_completion" ? parsedLeadDays : null,
      leadDueness:
        scheduleKind === "after_completion" ? parsedLeadDueness : null,
      awayBehavior,
    };
  };

  const buildOwnership = (): Ownership => {
    if (ownershipKind === "fixed" && fixedUserId) {
      return { kind: "fixed", userId: fixedUserId };
    }
    if (ownershipKind === "rotating" && rotatingUserIds.length > 0) {
      return {
        kind: "rotating",
        userIds: rotatingUserIds,
        nextIndex: rotatingNextIndex % rotatingUserIds.length,
      };
    }
    return { kind: "unassigned" };
  };

  const currentSchedule = buildSchedule();
  const currentModifiers = buildModifiers();

  const saveMutation = useMutation({
    mutationFn: async () => {
      const cleanedTitle = title.trim();
      const resolvedAreaId = areaId === "__none__" ? null : areaId;
      if (isEditing && task) {
        const res = await api.PATCH("/tasks/{id}", {
          params: { path: { id: task.id } },
          body: {
            title: cleanedTitle,
            notes,
            areaId: resolvedAreaId,
            ownership: buildOwnership(),
            schedule: currentSchedule,
            modifiers: currentModifiers,
            paused,
          },
        });
        return unwrapData(res);
      }
      const res = await api.POST("/tasks", {
        body: {
          title: cleanedTitle,
          notes,
          areaId: resolvedAreaId,
          ownership: buildOwnership(),
          schedule: currentSchedule,
          modifiers: currentModifiers,
          paused,
        },
      });
      return unwrapData(res);
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      ]);
      pushToast({
        title: isEditing
          ? `Saved “${saved.title}”`
          : `Created “${saved.title}”`,
      });
      onClose();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!task) return;
      const res = await api.DELETE("/tasks/{id}", {
        params: { path: { id: task.id } },
      });
      unwrapVoid(res);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      ]);
      pushToast({ title: `Deleted “${task?.title ?? "task"}”` });
      onClose();
    },
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) return;
    saveMutation.mutate();
  };

  const toggleWeekday = (
    list: Weekday[],
    day: Weekday,
    setter: (next: Weekday[]) => void,
  ) => {
    if (list.includes(day)) {
      if (list.length > 1) {
        setter(list.filter((d) => d !== day));
      }
    } else {
      const order = WEEKDAYS.map((w) => w.value);
      setter(
        [...list, day].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      );
    }
  };

  const toggleRotatingUser = (userId: string) => {
    setRotatingUserIds((prev) => {
      if (prev.includes(userId)) {
        return prev.filter((id) => id !== userId);
      }
      return [...prev, userId];
    });
  };

  const moveRotatingUser = (index: number, delta: -1 | 1) => {
    setRotatingUserIds((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const currentItem = next[index];
      const swapItem = next[target];
      if (!currentItem || !swapItem) return prev;
      next[index] = swapItem;
      next[target] = currentItem;
      return next;
    });
  };

  const areaOptions = [
    { value: "__none__", label: "No area" },
    ...areas.map((a) => ({ value: a.id, label: a.name })),
  ];

  const userMap = new Map(users.map((u) => [u.id, u]));

  return (
    <DialogContent
      size="xl"
      title={isEditing ? "Edit task" : "New task"}
      description={
        isEditing
          ? "Adjust schedule, ownership, or modifiers and inspect the live preview."
          : "Describe a chore or obligation and see how it behaves before saving."
      }
      headerExtra={
        isEditing ? (
          <Button
            variant={paused ? "primary" : "soft"}
            size="sm"
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5" />
            )}
            {paused ? "Resume" : "Pause"}
          </Button>
        ) : undefined
      }
    >
      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 gap-6 lg:grid-cols-[1.15fr_0.85fr]"
      >
        <div className="flex flex-col gap-5">
          {/* Core details */}
          <div className="flex flex-col gap-3.5">
            <Field label="Task title" htmlFor="task-title">
              <Input
                id="task-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Change HVAC air filter"
                required
              />
            </Field>
            <Field label="Notes" htmlFor="task-notes">
              <Textarea
                id="task-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="16x25x1 MERV 11, spares on top closet shelf…"
                rows={2}
              />
            </Field>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <Field label="Area" htmlFor="task-area">
                <Select
                  id="task-area"
                  value={areaId}
                  onValueChange={setAreaId}
                  options={areaOptions}
                />
              </Field>
              <Field label="Ownership">
                <div className="flex rounded-xl border border-border bg-subtle p-1">
                  {(["unassigned", "fixed", "rotating"] as const).map(
                    (kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setOwnershipKind(kind)}
                        className={`flex-1 rounded-lg px-2 py-1 text-xs font-medium capitalize transition-colors ${
                          ownershipKind === kind
                            ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                            : "text-ink-muted hover:text-ink"
                        }`}
                      >
                        {kind}
                      </button>
                    ),
                  )}
                </div>
              </Field>
            </div>

            {ownershipKind === "fixed" && users.length > 0 && (
              <Field label="Assigned member" htmlFor="task-fixed-user">
                <Select
                  id="task-fixed-user"
                  value={fixedUserId}
                  onValueChange={setFixedUserId}
                  options={users.map((u) => ({
                    value: u.id,
                    label: u.displayName,
                  }))}
                />
              </Field>
            )}

            {ownershipKind === "rotating" && users.length > 0 && (
              <div className="rounded-xl border border-border bg-subtle/60 p-3.5">
                <p className="text-xs font-medium text-ink-muted">
                  Rotation order (pitching in automatically hands the next turn
                  to the next person)
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {users.map((user) => {
                    const included = rotatingUserIds.includes(user.id);
                    return (
                      <button
                        key={user.id}
                        type="button"
                        onClick={() => toggleRotatingUser(user.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                          included
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border bg-surface text-ink-muted hover:text-ink"
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: user.accentColor }}
                        />
                        {user.displayName}
                      </button>
                    );
                  })}
                </div>
                {rotatingUserIds.length > 0 && (
                  <ol className="mt-3 flex flex-col gap-1.5">
                    {rotatingUserIds.map((uid, idx) => {
                      const member = userMap.get(uid);
                      if (!member) return null;
                      const isNext =
                        idx === rotatingNextIndex % rotatingUserIds.length;
                      return (
                        <li
                          key={uid}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-ink-faint">
                              {idx + 1}.
                            </span>
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: member.accentColor }}
                            />
                            <span className="font-medium text-ink">
                              {member.displayName}
                            </span>
                            {isNext && <Badge tone="accent">Up next</Badge>}
                          </div>
                          <div className="flex items-center gap-1">
                            {!isNext && (
                              <button
                                type="button"
                                onClick={() => setRotatingNextIndex(idx)}
                                className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-subtle hover:text-ink"
                              >
                                Set next
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveRotatingUser(idx, -1)}
                              aria-label={`Move ${member.displayName} up`}
                              className="rounded p-1 text-ink-muted hover:bg-subtle disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === rotatingUserIds.length - 1}
                              onClick={() => moveRotatingUser(idx, 1)}
                              aria-label={`Move ${member.displayName} down`}
                              className="rounded p-1 text-ink-muted hover:bg-subtle disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}
          </div>

          <div className="h-px bg-border" />

          {/* 3-tab Schedule selector */}
          <div>
            <p className="mb-2 text-xs font-medium text-ink-muted">Schedule</p>
            <Tabs
              value={scheduleKind}
              onValueChange={(next) => {
                if (
                  next === "once" ||
                  next === "after_completion" ||
                  next === "calendar"
                ) {
                  setScheduleKind(next);
                }
              }}
            >
              <TabsList className="w-full">
                <TabsTrigger value="once">One-off</TabsTrigger>
                <TabsTrigger value="after_completion">
                  After completion
                </TabsTrigger>
                <TabsTrigger value="calendar">Calendar</TabsTrigger>
              </TabsList>

              <TabsContent value="once">
                <div className="rounded-xl border border-border bg-surface p-4">
                  <Field
                    label="Due date (optional)"
                    htmlFor="once-due"
                    hint="Leave empty for an open-ended household errand."
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        id="once-due"
                        type="date"
                        value={onceDue}
                        onChange={(e) => setOnceDue(e.target.value)}
                      />
                      {onceDue && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setOnceDue("")}
                        >
                          Clear
                        </Button>
                      )}
                    </div>
                  </Field>
                </div>
              </TabsContent>

              <TabsContent value="after_completion">
                <div className="rounded-xl border border-border bg-surface p-4">
                  <p className="text-xs text-ink-muted">
                    Next due date resets each time this chore is completed or
                    skipped.
                  </p>
                  <div className="mt-3 flex items-end gap-3">
                    <Field
                      label="Repeat every"
                      htmlFor="after-count"
                      className="w-28"
                    >
                      <Input
                        id="after-count"
                        type="number"
                        min={1}
                        max={365}
                        value={afterCount}
                        onChange={(e) =>
                          setAfterCount(clampInt(e.target.value, 1, 365, 1))
                        }
                        className="font-mono tabular-nums"
                      />
                    </Field>
                    <Field label="Unit" htmlFor="after-unit" className="flex-1">
                      <Select
                        id="after-unit"
                        value={afterUnit}
                        onValueChange={(val) => {
                          if (
                            val === "days" ||
                            val === "weeks" ||
                            val === "months" ||
                            val === "years"
                          ) {
                            setAfterUnit(val);
                          }
                        }}
                        options={UNIT_OPTIONS}
                      />
                    </Field>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="calendar">
                <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4">
                  <Field label="Pattern" htmlFor="cal-pattern">
                    <Select
                      id="cal-pattern"
                      value={patternKind}
                      onValueChange={(val) => {
                        if (
                          val === "daily" ||
                          val === "weekly" ||
                          val === "monthly_day" ||
                          val === "monthly_weekday" ||
                          val === "yearly"
                        ) {
                          setPatternKind(val);
                        }
                      }}
                      options={PATTERN_OPTIONS}
                    />
                  </Field>

                  {patternKind === "daily" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label="Every N days" htmlFor="cal-daily-n">
                        <Input
                          id="cal-daily-n"
                          type="number"
                          min={1}
                          max={365}
                          value={everyNDays}
                          onChange={(e) =>
                            setEveryNDays(clampInt(e.target.value, 1, 365, 1))
                          }
                          className="font-mono tabular-nums"
                        />
                      </Field>
                      {everyNDays > 1 && (
                        <Field label="Anchor date" htmlFor="cal-daily-anchor">
                          <Input
                            id="cal-daily-anchor"
                            type="date"
                            value={anchorDate}
                            onChange={(e) => setAnchorDate(e.target.value)}
                          />
                        </Field>
                      )}
                    </div>
                  )}

                  {patternKind === "weekly" && (
                    <div className="flex flex-col gap-3">
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-ink-muted">
                          On weekdays
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {WEEKDAYS.map((day) => {
                            const active = weeklyDays.includes(day.value);
                            return (
                              <button
                                key={day.value}
                                type="button"
                                onClick={() =>
                                  toggleWeekday(
                                    weeklyDays,
                                    day.value,
                                    setWeeklyDays,
                                  )
                                }
                                className={`h-8 min-w-10 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                                  active
                                    ? "border-accent bg-accent text-accent-ink"
                                    : "border-border-strong bg-canvas text-ink-muted hover:text-ink"
                                }`}
                              >
                                {day.short}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Field label="Every N weeks" htmlFor="cal-weekly-n">
                          <Input
                            id="cal-weekly-n"
                            type="number"
                            min={1}
                            max={52}
                            value={everyNWeeks}
                            onChange={(e) =>
                              setEveryNWeeks(clampInt(e.target.value, 1, 52, 1))
                            }
                            className="font-mono tabular-nums"
                          />
                        </Field>
                        {everyNWeeks > 1 && (
                          <Field
                            label="Anchor date"
                            htmlFor="cal-weekly-anchor"
                          >
                            <Input
                              id="cal-weekly-anchor"
                              type="date"
                              value={anchorDate}
                              onChange={(e) => setAnchorDate(e.target.value)}
                            />
                          </Field>
                        )}
                      </div>
                    </div>
                  )}

                  {patternKind === "monthly_day" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label="Every N months" htmlFor="cal-md-n">
                        <Input
                          id="cal-md-n"
                          type="number"
                          min={1}
                          max={24}
                          value={everyNMonthsDay}
                          onChange={(e) =>
                            setEveryNMonthsDay(
                              clampInt(e.target.value, 1, 24, 1),
                            )
                          }
                          className="font-mono tabular-nums"
                        />
                      </Field>
                      <Field label="Day rule" htmlFor="cal-md-mode">
                        <Select
                          id="cal-md-mode"
                          value={monthDayMode}
                          onValueChange={(v) =>
                            setMonthDayMode(v === "last" ? "last" : "day")
                          }
                          options={[
                            { value: "day", label: "Specific day (1–31)" },
                            { value: "last", label: "Last day of month" },
                          ]}
                        />
                      </Field>
                      {monthDayMode === "day" && (
                        <Field label="Day of month" htmlFor="cal-md-day">
                          <Input
                            id="cal-md-day"
                            type="number"
                            min={1}
                            max={31}
                            value={monthDayNum}
                            onChange={(e) =>
                              setMonthDayNum(clampInt(e.target.value, 1, 31, 1))
                            }
                            className="font-mono tabular-nums"
                          />
                        </Field>
                      )}
                    </div>
                  )}

                  {patternKind === "monthly_weekday" && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field label="Every N months" htmlFor="cal-mw-n">
                        <Input
                          id="cal-mw-n"
                          type="number"
                          min={1}
                          max={24}
                          value={everyNMonthsWeekday}
                          onChange={(e) =>
                            setEveryNMonthsWeekday(
                              clampInt(e.target.value, 1, 24, 1),
                            )
                          }
                          className="font-mono tabular-nums"
                        />
                      </Field>
                      <Field label="Which week" htmlFor="cal-mw-nth">
                        <Select
                          id="cal-mw-nth"
                          value={monthlyNth}
                          onValueChange={(v) => {
                            if (
                              v === "first" ||
                              v === "second" ||
                              v === "third" ||
                              v === "fourth" ||
                              v === "last"
                            ) {
                              setMonthlyNth(v);
                            }
                          }}
                          options={NTH_OPTIONS}
                        />
                      </Field>
                      <Field label="Weekday" htmlFor="cal-mw-wd">
                        <Select
                          id="cal-mw-wd"
                          value={monthlyWeekday}
                          onValueChange={(v) => {
                            const found = WEEKDAYS.find((w) => w.value === v);
                            if (found) setMonthlyWeekday(found.value);
                          }}
                          options={WEEKDAYS.map((w) => ({
                            value: w.value,
                            label: w.label,
                          }))}
                        />
                      </Field>
                    </div>
                  )}

                  {patternKind === "yearly" && (
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap gap-1.5">
                        {yearlyDates.map((md, idx) => (
                          <span
                            key={`${md.month}-${md.day}-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-subtle px-2.5 py-1 font-mono text-xs text-ink"
                          >
                            {formatMonthDay(md)}
                            {yearlyDates.length > 1 && (
                              <button
                                type="button"
                                aria-label={`Remove ${formatMonthDay(md)}`}
                                onClick={() =>
                                  setYearlyDates((prev) =>
                                    prev.filter((_, i) => i !== idx),
                                  )
                                }
                                className="text-ink-faint hover:text-terracotta"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label="Month" className="w-36">
                          <Select
                            value={String(newYearMonth)}
                            onValueChange={(v) =>
                              setNewYearMonth(clampInt(v, 1, 12, 1))
                            }
                            options={MONTHS.map((m) => ({
                              value: String(m.value),
                              label: m.label,
                            }))}
                          />
                        </Field>
                        <Field label="Day" className="w-20">
                          <Input
                            type="number"
                            min={1}
                            max={31}
                            value={newYearDay}
                            onChange={(e) =>
                              setNewYearDay(clampInt(e.target.value, 1, 31, 1))
                            }
                            className="font-mono tabular-nums"
                          />
                        </Field>
                        <Button
                          variant="soft"
                          size="md"
                          onClick={() => {
                            const maxDay =
                              MONTHS.find((m) => m.value === newYearMonth)
                                ?.maxDay ?? 31;
                            const nextMd: MonthDay = {
                              month: newYearMonth,
                              day: Math.min(maxDay, Math.max(1, newYearDay)),
                            };
                            setYearlyDates((prev) => {
                              const exists = prev.some(
                                (p) =>
                                  p.month === nextMd.month &&
                                  p.day === nextMd.day,
                              );
                              return exists ? prev : [...prev, nextMd];
                            });
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add date
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Explicit 3-card Miss Policy selector */}
                  <div className="pt-1">
                    <p className="mb-2 text-xs font-medium text-ink-muted">
                      If a due slot is missed
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {MISS_POLICY_CARDS.map((card) => {
                        const selected = missKind === card.kind;
                        return (
                          <button
                            key={card.kind}
                            type="button"
                            onClick={() => setMissKind(card.kind)}
                            className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                              selected
                                ? "border-accent bg-accent-soft/70 ring-1 ring-accent"
                                : "border-border bg-canvas hover:border-border-strong"
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-1">
                              <span className="text-sm font-semibold text-ink">
                                {card.title}
                              </span>
                              <span className="text-[11px] font-medium text-ink-faint">
                                {card.example}
                              </span>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                              {card.description}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    {missKind === "expire" && (
                      <div className="mt-3 flex items-center gap-3 rounded-xl bg-subtle/80 px-3.5 py-2.5">
                        <label
                          htmlFor="grace-hours"
                          className="text-xs font-medium text-ink-muted"
                        >
                          Grace window (hours)
                        </label>
                        <Input
                          id="grace-hours"
                          type="number"
                          min={0}
                          max={168}
                          value={graceHours}
                          onChange={(e) =>
                            setGraceHours(clampInt(e.target.value, 0, 168, 12))
                          }
                          className="h-8 w-24 font-mono tabular-nums"
                        />
                        <span className="text-xs text-ink-faint">
                          0 expires at end of due day
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          </div>

          {/* Collapsible Modifiers */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface">
            <button
              type="button"
              onClick={() => setModifiersOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-ink transition-colors hover:bg-subtle/60"
            >
              <span>
                Modifiers (snap day, season, lead time, away behavior)
              </span>
              {modifiersOpen ? (
                <ChevronDown className="h-4 w-4 text-ink-faint" />
              ) : (
                <ChevronRight className="h-4 w-4 text-ink-faint" />
              )}
            </button>

            {modifiersOpen && (
              <div className="flex flex-col gap-4 border-t border-border p-4">
                {scheduleKind === "after_completion" && (
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-ink">
                          Preferred weekday snap
                        </p>
                        <p className="text-xs text-ink-faint">
                          Keep a floating chore anchored to convenient days of
                          the week.
                        </p>
                      </div>
                      <Switch
                        checked={prefEnabled}
                        onCheckedChange={setPrefEnabled}
                        ariaLabel="Enable preferred weekday snap"
                      />
                    </div>
                    {prefEnabled && (
                      <div className="flex flex-col gap-2.5 rounded-xl bg-subtle/70 p-3">
                        <div className="flex flex-wrap gap-1.5">
                          {WEEKDAYS.map((day) => {
                            const active = prefWeekdays.includes(day.value);
                            return (
                              <button
                                key={day.value}
                                type="button"
                                onClick={() =>
                                  toggleWeekday(
                                    prefWeekdays,
                                    day.value,
                                    setPrefWeekdays,
                                  )
                                }
                                className={`h-7.5 min-w-9 rounded-lg border px-2 text-xs font-medium transition-colors ${
                                  active
                                    ? "border-accent bg-accent text-accent-ink"
                                    : "border-border bg-surface text-ink-muted hover:text-ink"
                                }`}
                              >
                                {day.short}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-ink-muted">
                            Snap mode:
                          </span>
                          {(["next", "nearest"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setPrefSnapMode(mode)}
                              className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                                prefSnapMode === mode
                                  ? "bg-surface text-ink shadow-[var(--shadow-sm)]"
                                  : "text-ink-muted hover:text-ink"
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Active season */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-ink">
                        Active season
                      </p>
                      <p className="text-xs text-ink-faint">
                        Dormant outside this date window without accumulating
                        debt.
                      </p>
                    </div>
                    <Switch
                      checked={seasonEnabled}
                      onCheckedChange={setSeasonEnabled}
                      ariaLabel="Enable active season"
                    />
                  </div>
                  {seasonEnabled && (
                    <div className="flex flex-col gap-3 rounded-xl bg-subtle/70 p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-ink-faint">
                          Presets:
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSeasonStart({ month: 4, day: 1 });
                            setSeasonEnd({ month: 10, day: 31 });
                          }}
                          className="rounded-lg border border-border bg-surface px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
                        >
                          Apr – Oct (Warm)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSeasonStart({ month: 11, day: 1 });
                            setSeasonEnd({ month: 3, day: 31 });
                          }}
                          className="rounded-lg border border-border bg-surface px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
                        >
                          Nov – Mar (Winter)
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-ink-muted">
                            Start
                          </span>
                          <div className="flex gap-1.5">
                            <Select
                              value={String(seasonStart.month)}
                              onValueChange={(v) =>
                                setSeasonStart((s) => ({
                                  ...s,
                                  month: clampInt(v, 1, 12, 4),
                                }))
                              }
                              options={MONTHS.map((m) => ({
                                value: String(m.value),
                                label: m.short,
                              }))}
                            />
                            <Input
                              type="number"
                              min={1}
                              max={31}
                              value={seasonStart.day}
                              onChange={(e) =>
                                setSeasonStart((s) => ({
                                  ...s,
                                  day: clampInt(e.target.value, 1, 31, 1),
                                }))
                              }
                              className="w-16 font-mono tabular-nums"
                            />
                          </div>
                        </div>
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-ink-muted">
                            End
                          </span>
                          <div className="flex gap-1.5">
                            <Select
                              value={String(seasonEnd.month)}
                              onValueChange={(v) =>
                                setSeasonEnd((s) => ({
                                  ...s,
                                  month: clampInt(v, 1, 12, 10),
                                }))
                              }
                              options={MONTHS.map((m) => ({
                                value: String(m.value),
                                label: m.short,
                              }))}
                            />
                            <Input
                              type="number"
                              min={1}
                              max={31}
                              value={seasonEnd.day}
                              onChange={(e) =>
                                setSeasonEnd((s) => ({
                                  ...s,
                                  day: clampInt(e.target.value, 1, 31, 31),
                                }))
                              }
                              className="w-16 font-mono tabular-nums"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Lead time & Away behavior */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {scheduleKind === "after_completion" ? (
                    <Field
                      label="Lead threshold (%)"
                      htmlFor="mod-lead-dueness"
                      hint="Default 75% of interval."
                    >
                      <Input
                        id="mod-lead-dueness"
                        type="number"
                        min={5}
                        max={100}
                        placeholder="75"
                        value={leadDuenessStr}
                        onChange={(e) => setLeadDuenessStr(e.target.value)}
                        className="font-mono tabular-nums"
                      />
                    </Field>
                  ) : (
                    <Field
                      label="Lead time (days)"
                      htmlFor="mod-lead-days"
                      hint="How early to show in Coming Up."
                    >
                      <Input
                        id="mod-lead-days"
                        type="number"
                        min={0}
                        max={365}
                        placeholder="3"
                        value={leadDaysStr}
                        onChange={(e) => setLeadDaysStr(e.target.value)}
                        className="font-mono tabular-nums"
                      />
                    </Field>
                  )}

                  <Field label="During away periods" htmlFor="mod-away">
                    <Select
                      id="mod-away"
                      value={awayBehavior}
                      onValueChange={(v) =>
                        setAwayBehavior(
                          v === "keep_active"
                            ? "keep_active"
                            : "pause_while_away",
                        )
                      }
                      options={[
                        {
                          value: "pause_while_away",
                          label: "Pause while away",
                          description: "Freeze decay / routine during trips",
                        },
                        {
                          value: "keep_active",
                          label: "Keep active",
                          description: "Bills & obligations stay on schedule",
                        },
                      ]}
                    />
                  </Field>
                </div>
              </div>
            )}
          </div>

          {saveMutation.error && (
            <p
              role="alert"
              className="rounded-xl border border-terracotta/30 bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta"
            >
              {getErrorMessage(saveMutation.error)}
            </p>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div>
              {isEditing && !confirmDelete && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  className="text-terracotta hover:bg-terracotta-soft hover:text-terracotta"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete task
                </Button>
              )}
              {isEditing && confirmDelete && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate()}
                  >
                    {deleteMutation.isPending ? "Deleting…" : "Confirm delete"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={saveMutation.isPending || !title.trim()}
              >
                {saveMutation.isPending
                  ? "Saving…"
                  : isEditing
                    ? "Save changes"
                    : "Create task"}
              </Button>
            </div>
          </div>
        </div>

        {/* Right column: live Rust-backed schedule preview */}
        <div>
          <SchedulePreviewPanel
            schedule={currentSchedule}
            modifiers={currentModifiers}
          />
        </div>
      </form>
    </DialogContent>
  );
}
