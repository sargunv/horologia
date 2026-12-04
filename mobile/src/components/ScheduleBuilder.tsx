import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { Schedule, SchedulePreviewResponse, Weekday } from "../lib/api";
import { usePreviewSchedule } from "../lib/queries";
import { useHorologiaTheme } from "../lib/theme";

type Mode = "once" | "after_completion" | "weekly" | "monthly";

const WEEKDAY_OPTS: ReadonlyArray<{ key: Weekday; label: string }> = [
  { key: "mon", label: "M" },
  { key: "tue", label: "T" },
  { key: "wed", label: "W" },
  { key: "thu", label: "T" },
  { key: "fri", label: "F" },
  { key: "sat", label: "S" },
  { key: "sun", label: "S" },
];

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
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(value)]);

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
      <View
        style={[
          styles.segmented,
          { backgroundColor: palette.subtle, borderColor: palette.border },
        ]}
      >
        {(
          [
            ["once", "Once"],
            ["after_completion", "After done"],
            ["weekly", "Weekly"],
            ["monthly", "Monthly"],
          ] as const
        ).map(([key, label]) => {
          const active = mode === key;
          return (
            <Pressable
              key={key}
              onPress={() => setMode(key)}
              style={[
                styles.segBtn,
                active && { backgroundColor: palette.surface },
              ]}
            >
              <Text
                style={[
                  styles.segLabel,
                  {
                    color: active ? palette.ink : palette.inkMuted,
                    fontWeight: active ? "600" : "500",
                  },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {value.kind === "once" && (
        <View style={styles.row}>
          <Text style={[styles.inlineLabel, { color: palette.inkMuted }]}>
            Due date (YYYY-MM-DD, optional):
          </Text>
          <TextInput
            value={value.due ?? ""}
            onChangeText={(txt) =>
              onChange({
                kind: "once",
                due: txt.trim().length === 10 ? txt.trim() : null,
              })
            }
            placeholder="Anytime"
            placeholderTextColor={palette.inkFaint}
            style={[
              styles.smallInput,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />
        </View>
      )}

      {value.kind === "after_completion" && (
        <View style={styles.row}>
          <Text style={[styles.inlineLabel, { color: palette.inkMuted }]}>
            Every
          </Text>
          <TextInput
            keyboardType="number-pad"
            value={String(value.interval.count)}
            onChangeText={(txt) => {
              const n = Math.max(
                1,
                Math.min(365, Number.parseInt(txt, 10) || 1),
              );
              onChange({
                kind: "after_completion",
                interval: { ...value.interval, count: n },
              });
            }}
            style={[
              styles.numInput,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />
          {(["days", "weeks", "months"] as const).map((unit) => {
            const active = value.interval.unit === unit;
            return (
              <Pressable
                key={unit}
                onPress={() =>
                  onChange({
                    kind: "after_completion",
                    interval: { ...value.interval, unit },
                  })
                }
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? palette.accent : palette.subtle,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? palette.accentInk : palette.inkMuted,
                    fontSize: 12.5,
                    fontWeight: "600",
                  }}
                >
                  {unit}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {value.kind === "calendar" && value.pattern.kind === "weekly" && (
        <View style={styles.weekdaysRow}>
          {WEEKDAY_OPTS.map(({ key, label }) => {
            const selected =
              value.pattern.kind === "weekly" &&
              value.pattern.weekdays.includes(key);
            return (
              <Pressable
                key={key}
                onPress={() => {
                  if (value.pattern.kind !== "weekly") return;
                  const exists = value.pattern.weekdays.includes(key);
                  const next = exists
                    ? value.pattern.weekdays.filter((d) => d !== key)
                    : [...value.pattern.weekdays, key];
                  onChange({
                    ...value,
                    pattern: {
                      ...value.pattern,
                      weekdays: next.length > 0 ? next : [key],
                    },
                  });
                }}
                style={[
                  styles.dayPill,
                  {
                    backgroundColor: selected ? palette.accent : palette.subtle,
                  },
                ]}
              >
                <Text
                  style={{
                    color: selected ? palette.accentInk : palette.inkMuted,
                    fontSize: 12.5,
                    fontWeight: "600",
                  }}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {value.kind === "calendar" && value.pattern.kind === "monthly_day" && (
        <View style={styles.row}>
          <Text style={[styles.inlineLabel, { color: palette.inkMuted }]}>
            Day of month:
          </Text>
          <TextInput
            keyboardType="number-pad"
            value={
              value.pattern.day.kind === "day"
                ? String(value.pattern.day.day)
                : "1"
            }
            onChangeText={(txt) => {
              if (value.pattern.kind !== "monthly_day") return;
              const d = Math.max(
                1,
                Math.min(31, Number.parseInt(txt, 10) || 1),
              );
              onChange({
                ...value,
                pattern: {
                  ...value.pattern,
                  day: { kind: "day", day: d },
                },
              });
            }}
            style={[
              styles.numInput,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />
        </View>
      )}

      {/* Live Rust-backed schedule preview */}
      <View
        style={[
          styles.previewBox,
          { backgroundColor: palette.subtle, borderColor: palette.border },
        ]}
      >
        <View style={styles.previewHeader}>
          <Text style={[styles.previewTitle, { color: palette.ink }]}>
            {preview?.summary ?? "Schedule preview"}
          </Text>
          {previewMutation.isPending && (
            <ActivityIndicator size="small" color={palette.inkFaint} />
          )}
        </View>
        {preview && preview.upcoming.length > 0 && (
          <View style={styles.occList}>
            {preview.upcoming.map((occ) => (
              <View
                key={occ.date}
                style={[
                  styles.occChip,
                  {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                  },
                ]}
              >
                <Text style={[styles.occText, { color: palette.inkMuted }]}>
                  {occ.label}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
  },
  segmented: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 7,
    borderRadius: 7,
  },
  segLabel: {
    fontSize: 12.5,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  inlineLabel: {
    fontSize: 13.5,
  },
  numInput: {
    width: 56,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
    textAlign: "center",
  },
  smallInput: {
    minWidth: 120,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 14,
  },
  chip: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  weekdaysRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 6,
  },
  dayPill: {
    flex: 1,
    height: 36,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  previewBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  previewHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  previewTitle: {
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
  },
  occList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  occChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  occText: {
    fontSize: 12,
  },
});
