import { ChevronRight, Plus, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import type {
  AwayBehavior,
  CalendarPattern,
  DayOfMonth,
  DurationUnit,
  MissPolicy,
  MonthDay,
  NthWeekday,
  Schedule,
  SnapMode,
  TaskModifiers,
  TaskWithProjection,
  Weekday,
} from "../lib/api";
import {
  MONTHS,
  WEEKDAYS,
  addDaysPlainDate,
  formatMonthDay,
  formatPlainDate,
  todayPlainDate,
} from "../lib/dates";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { InlineNumber, Input } from "../ui/Input";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import { SchedulePreview } from "./SchedulePreview";

type Kind = Schedule["kind"];
type PatternKind = CalendarPattern["kind"];
type MissKind = MissPolicy["kind"];

const UNIT_LABEL: Record<DurationUnit, [string, string]> = {
  days: ["day", "days"],
  weeks: ["week", "weeks"],
  months: ["month", "months"],
  years: ["year", "years"],
};

const NTH_LABEL: Record<NthWeekday, string> = {
  first: "first",
  second: "second",
  third: "third",
  fourth: "fourth",
  last: "last",
};

const NTH_ORDER: ReadonlyArray<NthWeekday> = [
  "first",
  "second",
  "third",
  "fourth",
  "last",
];

function plural(n: number, [one, many]: [string, string]) {
  return n === 1 ? one : `${n} ${many}`;
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function weekdayList(days: ReadonlyArray<Weekday>): string {
  return WEEKDAYS.filter((w) => days.includes(w.value))
    .map((w) => w.short)
    .join(", ");
}

/** One plain-English line describing a schedule definition. */
export function describeSchedule(schedule: Schedule): string {
  switch (schedule.kind) {
    case "once":
      return schedule.due
        ? `Once, ${formatPlainDate(schedule.due)}`
        : "No date";
    case "after_completion":
      return `Every ${plural(schedule.interval.count, UNIT_LABEL[schedule.interval.unit])} after it's done`;
    case "calendar": {
      const p = schedule.pattern;
      switch (p.kind) {
        case "daily":
          return p.everyNDays === 1
            ? "Every day"
            : `Every ${p.everyNDays} days`;
        case "weekly":
          return `${p.everyNWeeks === 1 ? "Weekly" : `Every ${p.everyNWeeks} weeks`} on ${weekdayList(p.weekdays)}`;
        case "monthly_day":
          return `${p.everyNMonths === 1 ? "Monthly" : `Every ${p.everyNMonths} months`} on the ${p.day.kind === "last" ? "last day" : ordinal(p.day.day)}`;
        case "monthly_weekday": {
          const wd =
            WEEKDAYS.find((w) => w.value === p.weekday)?.label ?? p.weekday;
          return `${p.everyNMonths === 1 ? "Monthly" : `Every ${p.everyNMonths} months`} on the ${NTH_LABEL[p.nth]} ${wd}`;
        }
        case "yearly":
          return `Yearly on ${p.dates.map(formatMonthDay).join(", ")}`;
      }
    }
  }
}

function toggleDay(list: ReadonlyArray<Weekday>, day: Weekday): Weekday[] {
  const order = WEEKDAYS.map((w) => w.value);
  const next = list.includes(day)
    ? list.filter((d) => d !== day)
    : [...list, day];
  return next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

function WeekdayPills({
  value,
  onChange,
  ariaLabel,
}: {
  value: ReadonlyArray<Weekday>;
  onChange: (next: Weekday[]) => void;
  ariaLabel: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-1">
      {WEEKDAYS.map((day) => {
        const active = value.includes(day.value);
        return (
          <button
            key={day.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(toggleDay(value, day.value))}
            className={cn(
              "h-6 min-w-9 rounded-md border px-1.5 text-[11px] font-medium transition-colors",
              active
                ? "border-accent bg-accent text-accent-ink"
                : "border-border text-ink-muted hover:border-border-strong hover:text-ink",
            )}
          >
            {day.short}
          </button>
        );
      })}
    </div>
  );
}

const MISS_OPTIONS: ReadonlyArray<{
  kind: MissKind;
  title: string;
  hint: string;
}> = [
  {
    kind: "accumulate",
    title: "Keep every missed one",
    hint: "Each missed slot stays owed until cleared (e.g., rent).",
  },
  {
    kind: "sticky",
    title: "Keep one open",
    hint: "Stays overdue as a single item until done or skipped (e.g., HVAC filter).",
  },
  {
    kind: "expire",
    title: "Let it go after",
    hint: "Rolls to the next date after the grace window (e.g., bin pickup).",
  },
];

interface EditorState {
  kind: Kind;
  onceDue: string;
  afterCount: number;
  afterUnit: DurationUnit;
  patternKind: PatternKind;
  everyN: number;
  weekdays: Weekday[];
  monthDay: number | "last";
  nth: NthWeekday;
  weekday: Weekday;
  yearlyDates: MonthDay[];
  anchorDate: string;
  missKind: MissKind;
  graceHours: number;
  prefDays: Weekday[];
  prefMode: SnapMode;
  seasonOn: boolean;
  seasonStart: MonthDay;
  seasonEnd: MonthDay;
  leadDays: string;
  leadPct: string;
  away: AwayBehavior;
}

function defaultAwayForKind(kind: Kind): AwayBehavior {
  return kind === "calendar" ? "keep_active" : "pause_while_away";
}

function initialState(
  task: TaskWithProjection,
  suggestRepeat: boolean,
): EditorState {
  const s = task.schedule;
  const m = task.modifiers;
  const kind: Kind =
    suggestRepeat && s.kind === "once" ? "after_completion" : s.kind;
  const p: CalendarPattern | null = s.kind === "calendar" ? s.pattern : null;
  const everyN =
    p === null
      ? 1
      : p.kind === "daily"
        ? p.everyNDays
        : p.kind === "weekly"
          ? p.everyNWeeks
          : p.kind === "yearly"
            ? 1
            : p.everyNMonths;
  return {
    kind,
    onceDue: s.kind === "once" ? (s.due ?? "") : "",
    afterCount: s.kind === "after_completion" ? s.interval.count : 1,
    afterUnit: s.kind === "after_completion" ? s.interval.unit : "weeks",
    patternKind: p?.kind ?? "weekly",
    everyN,
    weekdays: p?.kind === "weekly" ? p.weekdays : ["mon"],
    monthDay:
      p?.kind === "monthly_day"
        ? p.day.kind === "last"
          ? "last"
          : p.day.day
        : 1,
    nth: p?.kind === "monthly_weekday" ? p.nth : "first",
    weekday: p?.kind === "monthly_weekday" ? p.weekday : "sat",
    yearlyDates:
      p?.kind === "yearly" && p.dates.length > 0
        ? p.dates
        : [{ month: 1, day: 1 }],
    anchorDate: p && p.kind !== "yearly" ? (p.anchorDate ?? "") : "",
    missKind: s.kind === "calendar" ? s.missPolicy.kind : "sticky",
    graceHours:
      s.kind === "calendar" && s.missPolicy.kind === "expire"
        ? s.missPolicy.graceHours
        : 12,
    prefDays: m.preferredDays?.weekdays ?? [],
    prefMode: m.preferredDays?.mode ?? "next",
    seasonOn: Boolean(m.season),
    seasonStart: m.season?.start ?? { month: 4, day: 1 },
    seasonEnd: m.season?.end ?? { month: 10, day: 31 },
    leadDays:
      m.leadDays !== null && m.leadDays !== undefined ? String(m.leadDays) : "",
    leadPct:
      m.leadDueness !== null && m.leadDueness !== undefined
        ? String(Math.round(m.leadDueness * 100))
        : "",
    away: m.awayBehavior ?? defaultAwayForKind(kind),
  };
}

function buildSchedule(st: EditorState): Schedule {
  if (st.kind === "once") {
    return { kind: "once", due: st.onceDue || null };
  }
  if (st.kind === "after_completion") {
    return {
      kind: "after_completion",
      interval: { count: Math.max(1, st.afterCount), unit: st.afterUnit },
    };
  }
  const anchor = st.anchorDate || null;
  const n = Math.max(1, st.everyN);
  let pattern: CalendarPattern;
  switch (st.patternKind) {
    case "daily":
      pattern = { kind: "daily", everyNDays: n, anchorDate: anchor };
      break;
    case "weekly":
      pattern = {
        kind: "weekly",
        everyNWeeks: n,
        weekdays: st.weekdays.length > 0 ? st.weekdays : ["mon"],
        anchorDate: anchor,
      };
      break;
    case "monthly_day": {
      const day: DayOfMonth =
        st.monthDay === "last"
          ? { kind: "last" }
          : { kind: "day", day: st.monthDay };
      pattern = {
        kind: "monthly_day",
        everyNMonths: n,
        day,
        anchorDate: anchor,
      };
      break;
    }
    case "monthly_weekday":
      pattern = {
        kind: "monthly_weekday",
        everyNMonths: n,
        nth: st.nth,
        weekday: st.weekday,
        anchorDate: anchor,
      };
      break;
    case "yearly":
      pattern = { kind: "yearly", dates: st.yearlyDates };
      break;
  }
  const missPolicy: MissPolicy =
    st.missKind === "expire"
      ? { kind: "expire", graceHours: Math.max(0, st.graceHours) }
      : { kind: st.missKind };
  return { kind: "calendar", pattern, missPolicy };
}

function parseIntOrNull(text: string, min: number, max: number): number | null {
  const parsed = Number.parseInt(text, 10);
  if (Number.isNaN(parsed)) return null;
  return Math.max(min, Math.min(max, parsed));
}

function buildModifiers(st: EditorState): TaskModifiers {
  const undatedOnce = st.kind === "once" && !st.onceDue;
  if (undatedOnce) return {};
  const pct = parseIntOrNull(st.leadPct, 5, 100);
  return {
    preferredDays:
      st.kind === "after_completion" && st.prefDays.length > 0
        ? { weekdays: st.prefDays, mode: st.prefMode }
        : null,
    season:
      st.kind !== "once" && st.seasonOn
        ? { start: st.seasonStart, end: st.seasonEnd }
        : null,
    leadDays:
      st.kind !== "after_completion"
        ? parseIntOrNull(st.leadDays, 0, 365)
        : null,
    leadDueness:
      st.kind === "after_completion" && pct !== null ? pct / 100 : null,
    awayBehavior: st.kind !== "once" ? st.away : null,
  };
}

function MonthDayPicker({
  value,
  onChange,
  label,
}: {
  value: MonthDay;
  onChange: (next: MonthDay) => void;
  label: string;
}) {
  const maxDay = MONTHS.find((m) => m.value === value.month)?.maxDay ?? 31;
  return (
    <span className="inline-flex items-center gap-1">
      <Select
        size="sm"
        ariaLabel={`${label} month`}
        className="w-20"
        value={String(value.month)}
        onValueChange={(v) => {
          const month = Number(v);
          const max = MONTHS.find((m) => m.value === month)?.maxDay ?? 31;
          onChange({ month, day: Math.min(value.day, max) });
        }}
        options={MONTHS.map((m) => ({
          value: String(m.value),
          label: m.short,
        }))}
      />
      <InlineNumber
        ariaLabel={`${label} day`}
        min={1}
        max={maxDay}
        value={value.day}
        onChange={(day) => onChange({ ...value, day })}
      />
    </span>
  );
}

/**
 * Archetype-first schedule editing: No repeat, After it's done, or On a
 * schedule, each as a short sentence. Irrelevant modifiers stay hidden;
 * recurring schedules get a live preview from the engine.
 */
export function ScheduleEditor({
  task,
  suggestRepeat,
  saving,
  onCancel,
  onSave,
}: {
  task: TaskWithProjection;
  suggestRepeat: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (schedule: Schedule, modifiers: TaskModifiers) => void;
}) {
  const [st, setSt] = useState<EditorState>(() =>
    initialState(task, suggestRepeat),
  );
  const awayTouched = useRef(
    task.modifiers.awayBehavior !== null &&
      task.modifiers.awayBehavior !== undefined,
  );
  const set = <K extends keyof EditorState>(key: K, value: EditorState[K]) => {
    if (key === "away") awayTouched.current = true;
    setSt((prev) => ({ ...prev, [key]: value }));
  };
  const initialDefaultAway = defaultAwayForKind(
    suggestRepeat && task.schedule.kind === "once"
      ? "after_completion"
      : task.schedule.kind,
  );
  const [moreOpen, setMoreOpen] = useState(
    Boolean(
      task.modifiers.season ||
      task.modifiers.leadDays != null ||
      task.modifiers.leadDueness != null ||
      (task.modifiers.awayBehavior != null &&
        task.modifiers.awayBehavior !== initialDefaultAway),
    ),
  );
  const [newYearly, setNewYearly] = useState<MonthDay>({ month: 6, day: 1 });

  const schedule = useMemo(() => buildSchedule(st), [st]);
  const modifiers = useMemo(() => buildModifiers(st), [st]);
  const today = todayPlainDate();
  const tomorrow = addDaysPlainDate(today, 1);
  const n = st.everyN;
  const showAnchor =
    st.kind === "calendar" && st.patternKind !== "yearly" && st.everyN > 1;
  const hasMore = st.kind !== "once" || Boolean(st.onceDue);

  return (
    <div className="flex flex-col gap-3">
      <Segmented<Kind>
        ariaLabel="Repeat"
        value={st.kind}
        onChange={(kind) =>
          setSt((prev) => ({
            ...prev,
            kind,
            away: awayTouched.current ? prev.away : defaultAwayForKind(kind),
          }))
        }
        className="self-start"
        options={[
          { value: "once", label: "No repeat" },
          { value: "after_completion", label: "After it's done" },
          { value: "calendar", label: "On a schedule" },
        ]}
      />

      {st.kind === "once" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["No date", ""],
              ["Today", today],
              ["Tomorrow", tomorrow],
            ] as const
          ).map(([label, value]) => (
            <button
              key={label}
              type="button"
              aria-pressed={st.onceDue === value}
              onClick={() => set("onceDue", value)}
              className={cn(
                "h-7 rounded-md border px-2 text-xs font-medium transition-colors",
                st.onceDue === value
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-border text-ink-muted hover:text-ink",
              )}
            >
              {label}
            </button>
          ))}
          <Input
            type="date"
            aria-label="Due date"
            value={st.onceDue}
            onChange={(e) => set("onceDue", e.target.value)}
            className="h-7 w-36 text-xs"
          />
        </div>
      )}

      {st.kind === "after_completion" && (
        <div className="flex flex-col gap-2.5">
          <p className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
            Every
            <InlineNumber
              ariaLabel="Interval"
              min={1}
              max={365}
              value={st.afterCount}
              onChange={(v) => set("afterCount", v)}
            />
            <Select
              size="sm"
              ariaLabel="Unit"
              className="w-24"
              value={st.afterUnit}
              onValueChange={(v) => {
                if (
                  v === "days" ||
                  v === "weeks" ||
                  v === "months" ||
                  v === "years"
                ) {
                  set("afterUnit", v);
                }
              }}
              options={(["days", "weeks", "months", "years"] as const).map(
                (u) => ({
                  value: u,
                  label:
                    st.afterCount === 1 ? UNIT_LABEL[u][0] : UNIT_LABEL[u][1],
                }),
              )}
            />
            after it's done
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-ink-muted">
              Prefer these days{" "}
              <span className="text-ink-faint">(optional)</span>
            </span>
            <WeekdayPills
              ariaLabel="Preferred weekdays"
              value={st.prefDays}
              onChange={(v) => set("prefDays", v)}
            />
            {st.prefDays.length > 0 && (
              <Segmented<SnapMode>
                size="xs"
                ariaLabel="Snap to"
                className="self-start"
                value={st.prefMode}
                onChange={(v) => set("prefMode", v)}
                options={[
                  { value: "next", label: "Next preferred day" },
                  { value: "nearest", label: "Nearest preferred day" },
                ]}
              />
            )}
          </div>
        </div>
      )}

      {st.kind === "calendar" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
            <Select
              size="sm"
              ariaLabel="Pattern"
              className="w-36"
              value={st.patternKind}
              onValueChange={(v) => {
                if (
                  v === "daily" ||
                  v === "weekly" ||
                  v === "monthly_day" ||
                  v === "monthly_weekday" ||
                  v === "yearly"
                ) {
                  set("patternKind", v);
                }
              }}
              options={[
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Weekly" },
                { value: "monthly_day", label: "Monthly (date)" },
                { value: "monthly_weekday", label: "Monthly (weekday)" },
                { value: "yearly", label: "Yearly" },
              ]}
            />
            {st.patternKind !== "yearly" && (
              <>
                every
                <InlineNumber
                  ariaLabel="Every N"
                  min={1}
                  max={
                    st.patternKind === "daily"
                      ? 365
                      : st.patternKind === "weekly"
                        ? 52
                        : 24
                  }
                  value={n}
                  onChange={(v) => set("everyN", v)}
                />
                {st.patternKind === "daily"
                  ? n === 1
                    ? "day"
                    : "days"
                  : st.patternKind === "weekly"
                    ? n === 1
                      ? "week"
                      : "weeks"
                    : n === 1
                      ? "month"
                      : "months"}
              </>
            )}
            {st.patternKind === "monthly_day" && (
              <>
                on the
                <Select
                  size="sm"
                  ariaLabel="Day of month"
                  className="w-24"
                  value={String(st.monthDay)}
                  onValueChange={(v) =>
                    set("monthDay", v === "last" ? "last" : Number(v))
                  }
                  options={[
                    ...Array.from({ length: 31 }, (_, i) => ({
                      value: String(i + 1),
                      label: ordinal(i + 1),
                    })),
                    { value: "last", label: "last day" },
                  ]}
                />
              </>
            )}
            {st.patternKind === "monthly_weekday" && (
              <>
                on the
                <Select
                  size="sm"
                  ariaLabel="Which week"
                  className="w-24"
                  value={st.nth}
                  onValueChange={(v) => {
                    if (
                      v === "first" ||
                      v === "second" ||
                      v === "third" ||
                      v === "fourth" ||
                      v === "last"
                    ) {
                      set("nth", v);
                    }
                  }}
                  options={NTH_ORDER.map((k) => ({
                    value: k,
                    label: NTH_LABEL[k],
                  }))}
                />
                <Select
                  size="sm"
                  ariaLabel="Weekday"
                  className="w-28"
                  value={st.weekday}
                  onValueChange={(v) => {
                    const found = WEEKDAYS.find((w) => w.value === v);
                    if (found) set("weekday", found.value);
                  }}
                  options={WEEKDAYS.map((w) => ({
                    value: w.value,
                    label: w.label,
                  }))}
                />
              </>
            )}
          </div>

          {st.patternKind === "weekly" && (
            <WeekdayPills
              ariaLabel="On weekdays"
              value={st.weekdays}
              onChange={(v) => set("weekdays", v.length > 0 ? v : st.weekdays)}
            />
          )}

          {st.patternKind === "yearly" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {st.yearlyDates.map((md, idx) => (
                <span
                  key={`${md.month}-${md.day}`}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-border px-1.5 font-mono text-[11px] text-ink"
                >
                  {formatMonthDay(md)}
                  {st.yearlyDates.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${formatMonthDay(md)}`}
                      onClick={() =>
                        set(
                          "yearlyDates",
                          st.yearlyDates.filter((_, i) => i !== idx),
                        )
                      }
                      className="text-ink-faint hover:text-terracotta"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              <MonthDayPicker
                label="New date"
                value={newYearly}
                onChange={setNewYearly}
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  if (
                    !st.yearlyDates.some(
                      (d) =>
                        d.month === newYearly.month && d.day === newYearly.day,
                    )
                  ) {
                    set("yearlyDates", [...st.yearlyDates, newYearly]);
                  }
                }}
              >
                <Plus className="h-3 w-3" />
                Add
              </Button>
            </div>
          )}

          <fieldset className="flex flex-col gap-0.5">
            <legend className="mb-1 text-xs text-ink-muted">
              If it's missed
            </legend>
            {MISS_OPTIONS.map((opt) => {
              const checked = st.missKind === opt.kind;
              return (
                <label
                  key={opt.kind}
                  className={cn(
                    "flex cursor-pointer gap-2.5 rounded-md px-2 py-1.5 transition-colors",
                    checked ? "bg-subtle" : "hover:bg-subtle/60",
                  )}
                >
                  <input
                    type="radio"
                    name={`miss-${task.id}`}
                    checked={checked}
                    onChange={() => set("missKind", opt.kind)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                      {opt.title}
                      {opt.kind === "expire" && (
                        <>
                          <InlineNumber
                            ariaLabel="Grace hours"
                            min={0}
                            max={168}
                            value={st.graceHours}
                            onChange={(v) => set("graceHours", v)}
                            className="h-6 w-12"
                          />
                          h
                        </>
                      )}
                    </span>
                    <span className="block text-xs text-ink-faint">
                      {opt.hint}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        </div>
      )}

      {hasMore && (
        <div>
          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((o) => !o)}
            className="flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink"
          >
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform",
                moreOpen && "rotate-90",
              )}
            />
            More options
          </button>
          {moreOpen && (
            <div className="mt-2 flex flex-col gap-2.5 border-l border-border pl-3 text-[13px] text-ink">
              {st.kind === "after_completion" ? (
                <label className="flex flex-wrap items-center gap-1.5">
                  Show as coming up at
                  <input
                    type="number"
                    min={5}
                    max={100}
                    placeholder="75"
                    aria-label="Lead threshold percent"
                    value={st.leadPct}
                    onChange={(e) => set("leadPct", e.target.value)}
                    className="h-7 w-14 rounded-md border border-border-strong bg-surface px-1.5 text-center font-mono text-sm tabular-nums focus:border-accent focus:outline-none"
                  />
                  % of the interval
                </label>
              ) : (
                <label className="flex flex-wrap items-center gap-1.5">
                  Show as coming up
                  <input
                    type="number"
                    min={0}
                    max={365}
                    placeholder="3"
                    aria-label="Lead days"
                    value={st.leadDays}
                    onChange={(e) => set("leadDays", e.target.value)}
                    className="h-7 w-14 rounded-md border border-border-strong bg-surface px-1.5 text-center font-mono text-sm tabular-nums focus:border-accent focus:outline-none"
                  />
                  days ahead
                </label>
              )}
              {showAnchor && (
                <label className="flex flex-wrap items-center gap-1.5">
                  Counting from
                  <Input
                    type="date"
                    aria-label="Anchor date"
                    value={st.anchorDate}
                    onChange={(e) => set("anchorDate", e.target.value)}
                    className="h-7 w-36 text-xs"
                  />
                </label>
              )}
              {st.kind !== "once" && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={st.seasonOn}
                        onChange={(e) => set("seasonOn", e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      Only in season
                    </label>
                    {st.seasonOn && (
                      <>
                        <MonthDayPicker
                          label="Season start"
                          value={st.seasonStart}
                          onChange={(v) => set("seasonStart", v)}
                        />
                        <span className="text-ink-faint">to</span>
                        <MonthDayPicker
                          label="Season end"
                          value={st.seasonEnd}
                          onChange={(v) => set("seasonEnd", v)}
                        />
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    While away
                    <Segmented<AwayBehavior>
                      size="xs"
                      ariaLabel="While away"
                      value={st.away}
                      onChange={(v) => set("away", v)}
                      options={[
                        { value: "pause_while_away", label: "Pause" },
                        { value: "keep_active", label: "Keep going" },
                      ]}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {st.kind !== "once" && (
        <SchedulePreview schedule={schedule} modifiers={modifiers} />
      )}

      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={saving}
          onClick={() => onSave(schedule, modifiers)}
        >
          {saving ? "Saving…" : "Save schedule"}
        </Button>
      </div>
    </div>
  );
}
