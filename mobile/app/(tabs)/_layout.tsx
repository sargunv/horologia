import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useMemo } from "react";

import { useTasks } from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

export default function TabsLayout() {
  const palette = useHorologiaTheme();
  const { data: tasks } = useTasks();

  const dueCount = useMemo(() => {
    if (!tasks) return 0;
    return tasks.filter(
      (t) =>
        !t.paused &&
        (t.projection.bucket === "overdue" ||
          t.projection.bucket === "due_today"),
    ).length;
  }, [tasks]);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.inkFaint,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
        },
        tabBarLabelStyle: {
          fontSize: 11.5,
          fontWeight: "600",
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Today",
          tabBarBadge: dueCount > 0 ? dueCount : undefined,
          tabBarBadgeStyle: {
            backgroundColor: palette.terracotta,
            color: "#ffffff",
            fontSize: 11,
          },
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="sunny-outline"
              size={size}
              color={typeof color === "string" ? color : palette.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="upcoming"
        options={{
          title: "Upcoming",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="calendar-outline"
              size={size}
              color={typeof color === "string" ? color : palette.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="areas"
        options={{
          title: "Areas",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="grid-outline"
              size={size}
              color={typeof color === "string" ? color : palette.inkMuted}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="steward"
        options={{
          title: "Steward",
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="sparkles-outline"
              size={size}
              color={typeof color === "string" ? color : palette.inkMuted}
            />
          ),
        }}
      />
    </Tabs>
  );
}
