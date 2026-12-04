import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { NativeTabs } from "expo-router/native-tabs";
import { useMemo } from "react";

import { useTasks } from "../../src/lib/queries";

export default function TabsLayout() {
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
    <NativeTabs
      labelVisibilityMode="labeled"
      minimizeBehavior="onScrollDown"
      tabBarRespectsIMEInsets
    >
      <NativeTabs.Trigger name="(today)">
        <NativeTabs.Trigger.Label>Today</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "sun.max", selected: "sun.max.fill" }}
          src={
            <NativeTabs.Trigger.VectorIcon
              family={MaterialIcons}
              name="wb-sunny"
            />
          }
        />
        <NativeTabs.Trigger.Badge hidden={dueCount === 0}>
          {String(dueCount)}
        </NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(upcoming)">
        <NativeTabs.Trigger.Label>Upcoming</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="calendar"
          src={
            <NativeTabs.Trigger.VectorIcon
              family={MaterialIcons}
              name="calendar-month"
            />
          }
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(areas)">
        <NativeTabs.Trigger.Label>Areas</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf={{ default: "square.grid.2x2", selected: "square.grid.2x2.fill" }}
          src={
            <NativeTabs.Trigger.VectorIcon
              family={MaterialIcons}
              name="grid-view"
            />
          }
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="(steward)">
        <NativeTabs.Trigger.Label>Steward</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="sparkles"
          src={
            <NativeTabs.Trigger.VectorIcon
              family={MaterialIcons}
              name="auto-awesome"
            />
          }
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
