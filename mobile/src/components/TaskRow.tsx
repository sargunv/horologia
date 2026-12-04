import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { TaskWithProjection } from "../lib/api";
import { useHorologiaTheme } from "../lib/theme";

export function TaskRow({
  item,
  areaName,
  assigneeName,
  onPress,
  onComplete,
  completing = false,
}: {
  item: TaskWithProjection;
  areaName?: string;
  assigneeName?: string;
  onPress: () => void;
  onComplete: () => void;
  completing?: boolean;
}) {
  const palette = useHorologiaTheme();
  const { projection } = item;

  const toneColor =
    projection.bucket === "overdue"
      ? palette.terracotta
      : projection.bucket === "due_today"
        ? palette.ochre
        : projection.bucket === "fresh"
          ? palette.sage
          : palette.inkMuted;

  const metaParts: string[] = [];
  if (areaName) metaParts.push(areaName);
  if (assigneeName) metaParts.push(assigneeName);
  if (item.paused) metaParts.push("Paused");

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: pressed ? palette.hover : palette.surface,
          borderBottomColor: palette.border,
        },
      ]}
    >
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          onComplete();
        }}
        disabled={completing}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Complete ${item.title}`}
        style={styles.checkHit}
      >
        <View
          style={[
            styles.circle,
            {
              borderColor:
                projection.bucket === "overdue"
                  ? palette.terracotta
                  : projection.bucket === "due_today"
                    ? palette.ochre
                    : palette.borderStrong,
              backgroundColor: completing ? palette.accentSoft : "transparent",
            },
          ]}
        >
          {completing && (
            <Ionicons name="checkmark" size={14} color={palette.accent} />
          )}
        </View>
      </Pressable>

      <View style={styles.body}>
        <Text
          numberOfLines={1}
          style={[
            styles.title,
            { color: item.paused ? palette.inkFaint : palette.ink },
          ]}
        >
          {item.title}
        </Text>
        {metaParts.length > 0 && (
          <Text
            numberOfLines={1}
            style={[styles.meta, { color: palette.inkFaint }]}
          >
            {metaParts.join(" · ")}
          </Text>
        )}
      </View>

      <View style={styles.trailing}>
        <Text
          numberOfLines={1}
          style={[
            styles.reason,
            {
              color: toneColor,
              fontWeight:
                projection.bucket === "overdue" ||
                projection.bucket === "due_today"
                  ? "600"
                  : "400",
            },
          ]}
        >
          {projection.reason}
        </Text>
        {projection.openOccurrenceCount > 1 && (
          <View
            style={[styles.pill, { backgroundColor: palette.terracottaSoft }]}
          >
            <Text style={[styles.pillText, { color: palette.terracotta }]}>
              ×{projection.openOccurrenceCount}
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  checkHit: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  circle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.75,
    alignItems: "center",
    justifyContent: "center",
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: "500",
  },
  meta: {
    fontSize: 12.5,
  },
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  reason: {
    fontSize: 12.5,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 11,
    fontWeight: "600",
  },
});
