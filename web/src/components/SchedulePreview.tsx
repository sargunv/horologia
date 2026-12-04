import { useQuery } from "@tanstack/react-query";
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

/**
 * Compact live preview from `POST /schedules/preview`: the next five dates
 * and what happens if it's done late or missed. Recurring schedules only.
 */
export function SchedulePreview({
  schedule,
  modifiers,
}: {
  schedule: Schedule;
  modifiers: TaskModifiers;
}) {
  const body = useMemo<SchedulePreviewRequest>(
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
  return (
    <div className="flex flex-col gap-2 rounded-md bg-subtle/70 px-3 py-2.5 text-xs">
      {preview.error ? (
        <p className="text-terracotta">{getErrorMessage(preview.error)}</p>
      ) : !data ? (
        <div className="h-10 animate-pulse rounded bg-hover/60" />
      ) : (
        <>
          <p className="font-medium text-ink">{data.summary}</p>
          {data.upcoming.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {data.upcoming.map((occ, i) => (
                <span
                  key={`${occ.date}-${i}`}
                  title={occ.label}
                  className="rounded-[4px] bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink tabular-nums"
                >
                  {formatPlainDate(occ.date)}
                </span>
              ))}
            </div>
          )}
          {data.ifCompletedLate.length > 0 && (
            <p className="text-ink-muted">
              <span className="text-ink-faint">If done 3d late → </span>
              {data.ifCompletedLate
                .slice(0, 2)
                .map((o) => formatPlainDate(o.date))
                .join(", ")}
            </p>
          )}
          {data.ifMissed && (
            <p className="text-ink-muted">
              <span className="text-ink-faint">If missed → </span>
              {data.ifMissed.summary}
            </p>
          )}
        </>
      )}
    </div>
  );
}
