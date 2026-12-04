import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  api,
  getErrorMessage,
  unwrapData,
  type PreviewOccurrence,
  type Schedule,
  type SchedulePreviewRequest,
  type TaskModifiers,
} from "../lib/api";
import { cn } from "../ui/cn";

type PreviewView = "on_time" | "late" | "missed";

function splitPlainDate(plainDate: string): {
  weekday: string;
  shortDate: string;
} {
  const parts = plainDate.split("-");
  if (parts.length !== 3) return { weekday: "", shortDate: plainDate };
  const date = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
  );
  if (Number.isNaN(date.getTime())) {
    return { weekday: "", shortDate: plainDate };
  }
  return {
    weekday: new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(
      date,
    ),
    shortDate: new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(date),
  };
}

interface TimelineStop {
  key: string;
  date: string;
  ghostDate?: string;
  badge?: string;
  state: "next" | "future" | "shifted" | "overdue" | "held" | "skipped";
}

function buildOnTimeStops(
  upcoming: ReadonlyArray<PreviewOccurrence>,
): TimelineStop[] {
  return upcoming.slice(0, 5).map((occ, idx) => ({
    key: `on-${occ.date}-${idx}`,
    date: occ.date,
    state: idx === 0 ? "next" : "future",
  }));
}

function buildLateStops(
  upcoming: ReadonlyArray<PreviewOccurrence>,
  late: ReadonlyArray<PreviewOccurrence>,
): { stops: TimelineStop[]; shifted: boolean } {
  const first = upcoming[0];
  if (!first) return { stops: [], shifted: false };
  const baseline = upcoming.slice(1, 5);
  const afterLate = late.slice(0, 4);
  const shifted = afterLate.some(
    (occ, idx) =>
      baseline[idx] !== undefined && occ.date !== baseline[idx].date,
  );
  const stops: TimelineStop[] = [
    {
      key: `late-0-${first.date}`,
      date: first.date,
      badge: "+3d",
      state: "shifted",
    },
    ...afterLate.map((occ, idx): TimelineStop => {
      const orig = baseline[idx]?.date;
      const moved = orig !== undefined && orig !== occ.date;
      return {
        key: `late-${idx + 1}-${occ.date}`,
        date: occ.date,
        ghostDate: moved ? orig : undefined,
        state: moved ? "shifted" : "future",
      };
    }),
  ];
  return { stops, shifted };
}

function buildMissedStops(
  upcoming: ReadonlyArray<PreviewOccurrence>,
  openCount: number,
  nextDueDate: string | null,
): TimelineStop[] {
  const missedSlots = upcoming.slice(0, 2);
  const stops: TimelineStop[] = missedSlots.map((occ, idx) => {
    if (openCount >= 2) {
      return {
        key: `miss-${idx}-${occ.date}`,
        date: occ.date,
        state: "overdue",
      };
    }
    if (openCount === 1) {
      return {
        key: `miss-${idx}-${occ.date}`,
        date: occ.date,
        state: idx === 0 ? "overdue" : "held",
      };
    }
    return {
      key: `miss-${idx}-${occ.date}`,
      date: occ.date,
      state: "skipped",
    };
  });

  if (nextDueDate && !stops.some((s) => s.date === nextDueDate)) {
    stops.push({
      key: `next-${nextDueDate}`,
      date: nextDueDate,
      state: "next",
    });
  }

  for (const occ of upcoming.slice(2)) {
    if (stops.length >= 4) break;
    if (stops.some((s) => s.date === occ.date)) continue;
    stops.push({
      key: `after-${occ.date}`,
      date: occ.date,
      state: stops.some((s) => s.state === "next") ? "future" : "next",
    });
  }

  return stops;
}

/**
 * Visual timeline preview backed by `POST /schedules/preview`: shows the
 * upcoming rhythm and lets you toggle `3d late` or `Missed` to see dates
 * shift, stack, hold, or roll over without walls of prose.
 */
export function SchedulePreview({
  schedule,
  modifiers,
  anchorFallbackDate,
}: {
  schedule: Schedule;
  modifiers: TaskModifiers;
  anchorFallbackDate?: string;
}) {
  const [view, setView] = useState<PreviewView>("on_time");
  const body = useMemo<SchedulePreviewRequest>(
    () => ({
      schedule,
      modifiers,
      anchorFallbackDate,
      count: 5,
      simulateLateDays: 3,
      simulateMissCount: 2,
      includeActiveAwayPeriods: true,
    }),
    [schedule, modifiers, anchorFallbackDate],
  );
  const key = JSON.stringify(body);
  const [debounced, setDebounced] = useState({ key, body });
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced({ key, body }), 220);
    return () => window.clearTimeout(timer);
  }, [key, body]);

  const preview = useQuery({
    queryKey: ["schedule-preview", debounced.key],
    queryFn: async () =>
      unwrapData(
        await api.POST("/schedules/preview", { body: debounced.body }),
      ),
    staleTime: 15_000,
    retry: false,
    placeholderData: (prev) => prev,
  });

  const data = preview.data;
  const hasLate = (data?.ifCompletedLate.length ?? 0) > 0;
  const hasMissed = Boolean(data?.ifMissed);
  const activeView: PreviewView =
    view === "late" && !hasLate
      ? "on_time"
      : view === "missed" && !hasMissed
        ? "on_time"
        : view;

  const lateInfo = useMemo(
    () =>
      data
        ? buildLateStops(data.upcoming, data.ifCompletedLate)
        : { stops: [], shifted: false },
    [data],
  );

  const stops: TimelineStop[] = useMemo(() => {
    if (!data) return [];
    if (activeView === "late") return lateInfo.stops;
    if (activeView === "missed" && data.ifMissed) {
      return buildMissedStops(
        data.upcoming,
        data.ifMissed.openCount,
        data.ifMissed.nextDueDate,
      );
    }
    return buildOnTimeStops(data.upcoming);
  }, [activeView, data, lateInfo]);

  const statusPill = useMemo<{
    label: string;
    tone: "neutral" | "ochre" | "terracotta" | "accent";
  } | null>(() => {
    if (!data) return null;
    if (activeView === "late") {
      return lateInfo.shifted
        ? { label: "Dates shift", tone: "ochre" }
        : { label: "Dates stay fixed", tone: "accent" };
    }
    if (activeView === "missed" && data.ifMissed) {
      if (data.ifMissed.openCount >= 2) {
        return {
          label: `${data.ifMissed.openCount} owed`,
          tone: "terracotta",
        };
      }
      if (data.ifMissed.openCount === 1) {
        return { label: "1 overdue", tone: "terracotta" };
      }
      return { label: "Rolls forward", tone: "neutral" };
    }
    return null;
  }, [activeView, data, lateInfo.shifted]);

  const tabs: ReadonlyArray<{ value: PreviewView; label: string }> = [
    { value: "on_time", label: "On time" },
    ...(hasLate ? [{ value: "late" as const, label: "3d late" }] : []),
    ...(hasMissed ? [{ value: "missed" as const, label: "Missed" }] : []),
  ];

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-subtle/55 px-3 py-2.5">
      {preview.error ? (
        <p className="text-xs text-terracotta">
          {getErrorMessage(preview.error)}
        </p>
      ) : !data ? (
        <div className="h-14 animate-pulse rounded bg-hover/60" />
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Preview scenario"
              className="inline-flex items-center gap-0.5 rounded-md bg-canvas/80 p-0.5"
            >
              {tabs.map((tab) => {
                const selected = activeView === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setView(tab.value)}
                    className={cn(
                      "rounded-[4px] px-2 py-0.5 text-[11px] font-medium transition-colors",
                      selected
                        ? "bg-surface text-ink shadow-[0_0_0_1px_var(--border)]"
                        : "text-ink-muted hover:text-ink",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {statusPill && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-medium",
                  statusPill.tone === "terracotta" &&
                    "bg-terracotta-soft text-terracotta",
                  statusPill.tone === "ochre" && "bg-ochre-soft text-ochre",
                  statusPill.tone === "accent" && "bg-accent-soft text-accent",
                  statusPill.tone === "neutral" && "bg-stone-soft text-stone",
                )}
              >
                {statusPill.label}
              </span>
            )}
          </div>

          {stops.length > 0 && (
            <div className="relative pt-1">
              <div
                aria-hidden="true"
                className="absolute top-[25px] right-4 left-4 h-px bg-border-strong"
              />
              <ol
                className="relative grid gap-1"
                style={{
                  gridTemplateColumns: `repeat(${stops.length}, minmax(0, 1fr))`,
                }}
              >
                {stops.map((stop) => {
                  const { weekday, shortDate } = splitPlainDate(stop.date);
                  const ghost = stop.ghostDate
                    ? splitPlainDate(stop.ghostDate).shortDate
                    : null;
                  return (
                    <li
                      key={stop.key}
                      className="flex min-w-0 flex-col items-center text-center"
                    >
                      <span
                        className={cn(
                          "h-3.5 text-[10px] leading-3.5",
                          stop.badge
                            ? "font-mono font-medium text-ochre"
                            : ghost
                              ? "font-mono text-ink-faint line-through"
                              : "text-ink-faint",
                        )}
                      >
                        {stop.badge ?? ghost ?? weekday}
                      </span>

                      <span className="my-1.5 flex h-3.5 w-3.5 items-center justify-center">
                        {stop.state === "skipped" ? (
                          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border-strong bg-surface text-ink-faint">
                            <X className="h-2 w-2" strokeWidth={2.5} />
                          </span>
                        ) : stop.state === "held" ? (
                          <span className="h-2.5 w-2.5 rounded-full border border-dashed border-border-strong bg-surface" />
                        ) : stop.state === "overdue" ? (
                          <span className="h-2.5 w-2.5 rounded-full bg-terracotta ring-2 ring-terracotta/25" />
                        ) : stop.state === "shifted" ? (
                          <span className="h-2.5 w-2.5 rounded-full bg-ochre ring-2 ring-ochre/20" />
                        ) : stop.state === "next" ? (
                          <span className="h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-accent/20" />
                        ) : (
                          <span className="h-2.5 w-2.5 rounded-full border-2 border-accent bg-surface" />
                        )}
                      </span>

                      <span
                        className={cn(
                          "truncate font-mono text-[10.5px] leading-tight tabular-nums",
                          stop.state === "skipped" || stop.state === "held"
                            ? "text-ink-faint line-through"
                            : stop.state === "overdue"
                              ? "font-medium text-terracotta"
                              : stop.state === "shifted"
                                ? "font-medium text-ochre"
                                : stop.state === "next"
                                  ? "font-medium text-ink"
                                  : "text-ink-muted",
                        )}
                      >
                        {shortDate}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </>
      )}
    </div>
  );
}
