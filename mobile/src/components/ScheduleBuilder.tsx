import { Host, Switch } from "@expo/ui";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { Schedule, SchedulePreviewResponse } from "../lib/api";
import { formatPlainDate, todayLocalDateString } from "../lib/dates";
import { usePreviewSchedule } from "../lib/queries";
import { useHorologiaTheme } from "../lib/theme";
import { ExpressiveLoader } from "../ui/ExpressiveLoader";
import { NativeDateField } from "../ui/NativeDateField";
import { NativeStepper } from "../ui/NativeStepper";
import { SegmentedFilter } from "../ui/SegmentedFilter";
import { WeekdayRow } from "../ui/WeekdayRow";

type Mode = "once" | "after_completion" | "weekly" | "monthly";
type IntervalUnit = "days" | "weeks" | "months" | "years";

const MODE_OPTIONS = [
  { value: "once", label: "Once" },
  { value: "after_completion", label: "After done" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
] as const;

const UNIT_OPTIONS = [
  { value: "days", label: "Days" },
  { value: "weeks", label: "Weeks" },
  { value: "months", label: "Months" },
  { value: "years", label: "Years" },
] as const;

function inferMode(schedule: Schedule): Mode {
  if (schedule.kind === "once") return "once";
  if (schedule.kind === "after_completion") return "after_completion";
  if (schedule.pattern.kind === "monthly_day") return "monthly";
  return "weekly";
}

export function ScheduleBuilder({
  value,
  onChange,
}: {
  value: Schedule;
  onChange: (next: Schedule) => void;
}) {
  const palette = useHorologiaTheme();
  const previewMutation = usePreviewSchedule();
  const [preview, setPreview] = useState<SchedulePreviewResponse | null>(null);
  const mode = inferMode(value);
  const serialized = JSON.stringify(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      previewMutation.mutate(
        {
          schedule: value,
          count: 4,
          includeActiveAwayPeriods: true,
        },
        {
          onSuccess: (res) => setPreview(res),
        },
      );
    }, 220);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialized]);

  const setMode = (nextMode: Mode) => {
    if (nextMode === "once") {
      onChange({ kind: "once", due: null });
    } else if (nextMode === "after_completion") {
      onChange({
        kind: "after_completion",
        interval: { count: 7, unit: "days" },
      });
    } else if (nextMode === "weekly") {
      onChange({
        kind: "calendar",
        pattern: {
          kind: "weekly",
          everyNWeeks: 1,
          weekdays: ["sat"],
          anchorDate: null,
        },
        missPolicy: { kind: "sticky" },
      });
    } else {
      onChange({
        kind: "calendar",
        pattern: {
          kind: "monthly_day",
          everyNMonths: 1,
          day: { kind: "day", day: 1 },
          anchorDate: null,
        },
        missPolicy: { kind: "sticky" },
      });
    }
  };

  return (
    <View style={styles.wrap}>
      <SegmentedFilter<Mode>
        options={MODE_OPTIONS}
        value={mode}
        onChange={setMode}
      />

      {value.kind === "once" && (
        <View style={styles.section}>
          <Host
            matchContents={{ vertical: true }}
            colorScheme={palette.scheme}
            style={styles.hostStretch}
          >
            <Switch
              label="Set a due date"
              value={value.due !== null}
              onValueChange={(hasDue) =>
                onChange({
                  kind: "once",
                  due: hasDue ? todayLocalDateString() : null,
                })
              }
            />
          </Host>
          {value.due != null && (
            <NativeDateField
              label="Due date"
              value={value.due}
              onChange={(plainDate) =>
                onChange({ kind: "once", due: plainDate })
              }
            />
          )}
        </View>
      )}

      {value.kind === "after_completion" && (
        <View style={styles.section}>
          <NativeStepper
            label={`Every ${value.interval.count} ${
              value.interval.count === 1
                ? value.interval.unit.slice(0, -1)
                : value.interval.unit
            }`}
            value={value.interval.count}
            min={1}
            max={365}
            onChange={(count) =>
              onChange({
                kind: "after_completion",
                interval: { ...value.interval, count },
              })
            }
          />
          <SegmentedFilter<IntervalUnit>
            options={UNIT_OPTIONS}
            value={value.interval.unit}
            onChange={(unit) =>
              onChange({
                kind: "after_completion",
                interval: { ...value.interval, unit },
              })
            }
          />
        </View>
      )}

      {value.kind === "calendar" && value.pattern.kind === "weekly" && (
        <View style={styles.section}>
          <WeekdayRow
            selected={value.pattern.weekdays}
            onChange={(weekdays) => {
              if (value.pattern.kind !== "weekly") return;
              onChange({
                ...value,
                pattern: { ...value.pattern, weekdays },
              });
            }}
          />
          <NativeStepper
            label={
              value.pattern.everyNWeeks === 1
                ? "Every week"
                : `Every ${value.pattern.everyNWeeks} weeks`
            }
            value={value.pattern.everyNWeeks}
            min={1}
            max={12}
            onChange={(everyNWeeks) => {
              if (value.pattern.kind !== "weekly") return;
              onChange({
                ...value,
                pattern: { ...value.pattern, everyNWeeks },
              });
            }}
          />
        </View>
      )}

      {value.kind === "calendar" && value.pattern.kind === "monthly_day" && (
        <View style={styles.section}>
          <NativeStepper
            label={`Day ${
              value.pattern.day.kind === "day" ? value.pattern.day.day : 1
            } of month`}
            value={value.pattern.day.kind === "day" ? value.pattern.day.day : 1}
            min={1}
            max={31}
            onChange={(day) => {
              if (value.pattern.kind !== "monthly_day") return;
              onChange({
                ...value,
                pattern: { ...value.pattern, day: { kind: "day", day } },
              });
            }}
          />
        </View>
      )}

      {/* Schedule preview footer */}
      <View style={[styles.previewBox, { backgroundColor: palette.subtle }]}>
        <View style={styles.previewHeader}>
          <Text style={[styles.previewTitle, { color: palette.ink }]}>
            {preview?.summary
              ? preview.summary.replace(
                  /\s*\(stays overdue as one item\)$/i,
                  "",
                )
              : "Schedule preview"}
          </Text>
          {previewMutation.isPending && <ExpressiveLoader size="small" />}
        </View>
        {preview && preview.upcoming.length > 0 && (
          <Text style={[styles.previewDates, { color: palette.inkMuted }]}>
            Next:{" "}
            {preview.upcoming
              .map((occ) => formatPlainDate(occ.date).replace(/ /g, "\u00A0"))
              .join(" · ")}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 14,
  },
  section: {
    gap: 12,
  },
  hostStretch: {
    alignSelf: "stretch",
  },
  previewBox: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 4,
  },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  previewTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    flex: 1,
  },
  previewDates: {
    fontSize: 13,
    lineHeight: 18,
  },
});
