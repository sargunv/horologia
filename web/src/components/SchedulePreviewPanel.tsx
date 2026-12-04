import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  CalendarClock,
  Clock3,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  api,
  getErrorMessage,
  unwrapData,
  type Schedule,
  type SchedulePreviewRequest,
  type TaskModifiers,
} from "../lib/api";
import { formatPlainDate } from "../lib/dates";
import { Badge } from "../ui/Badge";

export function SchedulePreviewPanel({
  schedule,
  modifiers,
}: {
  schedule: Schedule;
  modifiers: TaskModifiers;
}) {
  const payload = useMemo<SchedulePreviewRequest>(
    () => ({
      schedule,
      modifiers,
      count: 5,
      simulateLateDays: 3,
      simulateMissCount: 2,
      includeActiveAwayPeriods: true,
    }),
    [schedule, modifiers],
  );

  const serialized = useMemo(() => JSON.stringify(payload), [payload]);
  const [debounced, setDebounced] = useState<{
    key: string;
    body: SchedulePreviewRequest;
  }>({ key: serialized, body: payload });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced({ key: serialized, body: payload });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [serialized, payload]);

  const previewQuery = useQuery({
    queryKey: ["schedule-preview", debounced.key],
    queryFn: async () => {
      const res = await api.POST("/schedules/preview", {
        body: debounced.body,
      });
      return unwrapData(res);
    },
    staleTime: 15_000,
    retry: false,
  });

  const data = previewQuery.data;

  return (
    <aside className="flex flex-col gap-4 rounded-2xl border border-border bg-subtle/75 p-4 sm:p-5 lg:sticky lg:top-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <CalendarClock className="h-4 w-4 text-accent" />
          Live schedule preview
        </div>
        {previewQuery.isFetching && (
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-ink-faint" />
        )}
      </div>

      {previewQuery.error ? (
        <div className="flex items-start gap-2 rounded-xl border border-terracotta/30 bg-terracotta-soft p-3 text-xs text-terracotta">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{getErrorMessage(previewQuery.error)}</span>
        </div>
      ) : data ? (
        <>
          <div className="rounded-xl border border-border bg-surface px-3.5 py-3">
            <p className="text-sm font-medium leading-snug text-ink">
              {data.summary}
            </p>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-ink-muted">
              Next {data.upcoming.length || 5} occurrences
            </p>
            {data.upcoming.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-strong px-3 py-2.5 text-xs text-ink-faint">
                No upcoming dates scheduled.
              </p>
            ) : (
              <ol className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
                {data.upcoming.map((occ, idx) => (
                  <li
                    key={`${occ.date}-${idx}`}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-medium text-ink tabular-nums">
                      {formatPlainDate(occ.date)}
                    </span>
                    <span className="truncate text-ink-muted">{occ.label}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {data.ifCompletedLate.length > 0 && (
            <div className="rounded-xl border border-border bg-surface p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
                <Clock3 className="h-3.5 w-3.5 text-ochre" />
                If completed 3 days late
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {data.ifCompletedLate.slice(0, 3).map((occ, idx) => (
                  <span
                    key={`${occ.date}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2 py-1 font-mono text-xs text-ink tabular-nums"
                  >
                    {formatPlainDate(occ.date)}
                    {occ.label && (
                      <span className="font-sans text-[11px] text-ink-faint">
                        {occ.label}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {data.ifMissed && (
            <div className="rounded-xl border border-border bg-surface p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
                  <Sparkles className="h-3.5 w-3.5 text-terracotta" />
                  If 2 occurrences are missed
                </div>
                {data.ifMissed.openCount > 0 && (
                  <Badge
                    tone={data.ifMissed.openCount > 1 ? "terracotta" : "ochre"}
                  >
                    {data.ifMissed.openCount} open
                  </Badge>
                )}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                {data.ifMissed.summary}
              </p>
              {data.ifMissed.nextDueDate && (
                <p className="mt-1.5 font-mono text-[11px] text-ink-faint tabular-nums">
                  Next due: {formatPlainDate(data.ifMissed.nextDueDate)}
                </p>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="h-10 animate-pulse rounded-xl bg-hover" />
          <div className="h-32 animate-pulse rounded-xl bg-hover" />
          <div className="h-16 animate-pulse rounded-xl bg-hover" />
        </div>
      )}
    </aside>
  );
}
