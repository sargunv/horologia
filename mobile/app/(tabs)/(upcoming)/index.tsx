import { Stack, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useUndoToast } from "../../../src/components/UndoToast";
import { getErrorMessage, type TaskWithProjection } from "../../../src/lib/api";
import {
  formatSectionDate,
  nextWeekMorningIso,
  tomorrowMorningIso,
} from "../../../src/lib/dates";
import {
  useAreas,
  useCompleteTask,
  useRefreshAll,
  useSkipTask,
  useSnoozeTask,
  useTasks,
  useUndoTaskEvent,
  useUsers,
} from "../../../src/lib/queries";
import { PlatformFab } from "../../../src/ui/PlatformFab";
import { TaskList, type TaskListSection } from "../../../src/ui/TaskList";

type Mode = "scheduled" | "anytime";

const MODE_OPTIONS = [
  { value: "scheduled", label: "Scheduled" },
  { value: "anytime", label: "Anytime" },
] as const;

export default function UpcomingScreen() {
  const router = useRouter();
  const { showToast } = useUndoToast();

  const [mode, setMode] = useState<Mode>("scheduled");
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const tasksQuery = useTasks();
  const areasQuery = useAreas();
  const usersQuery = useUsers();
  const refreshAll = useRefreshAll();
  const completeTask = useCompleteTask();
  const skipTask = useSkipTask();
  const snoozeTask = useSnoozeTask();
  const undoEvent = useUndoTaskEvent();

  const areaMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of areasQuery.data ?? []) m.set(a.id, a.name);
    return m;
  }, [areasQuery.data]);

  const userMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of usersQuery.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [usersQuery.data]);

  const sections = useMemo<TaskListSection[]>(() => {
    const all = tasksQuery.data ?? [];
    if (mode === "anytime") {
      const items = all.filter(
        (t) =>
          t.projection.bucket === "anytime" ||
          t.projection.bucket === "fresh" ||
          t.projection.bucket === "dormant_season" ||
          t.paused,
      );
      return items.length > 0
        ? [{ key: "anytime", title: "Anytime and fresh", tone: "muted", items }]
        : [];
    }

    const sorted = all
      .filter(
        (t) =>
          !t.paused &&
          t.projection.nextDueDate !== null &&
          t.projection.bucket !== "completed",
      )
      .sort((a, b) =>
        (a.projection.nextDueDate ?? "9999").localeCompare(
          b.projection.nextDueDate ?? "9999",
        ),
      );

    const groups: TaskListSection[] = [];
    const overdue = sorted.filter((t) => t.projection.bucket === "overdue");
    if (overdue.length > 0) {
      groups.push({
        key: "overdue",
        title: "Overdue",
        tone: "overdue",
        items: overdue,
      });
    }

    for (const item of sorted) {
      if (item.projection.bucket === "overdue") continue;
      const date = item.projection.nextDueDate ?? "Later";
      const last = groups[groups.length - 1];
      if (last && last.key === date) {
        last.items.push(item);
      } else {
        groups.push({
          key: date,
          title: formatSectionDate(date),
          tone: item.projection.bucket === "due_today" ? "today" : "muted",
          items: [item],
        });
      }
    }
    return groups;
  }, [tasksQuery.data, mode]);

  const handleComplete = (item: TaskWithProjection) => {
    setCompletingId(item.id);
    completeTask.mutate(item.id, {
      onSuccess: (res) => {
        setCompletingId(null);
        showToast({
          title: `Completed "${item.title}"`,
          onUndo: () => {
            undoEvent.mutate({ taskId: item.id, eventId: res.event.id });
          },
        });
      },
      onError: (err) => {
        setCompletingId(null);
        showToast({ title: getErrorMessage(err), tone: "error" });
      },
    });
  };

  const handleSkip = (item: TaskWithProjection) => {
    skipTask.mutate(item.id, {
      onSuccess: (res) => {
        showToast({
          title: `Skipped "${item.title}"`,
          onUndo: () => {
            undoEvent.mutate({ taskId: item.id, eventId: res.event.id });
          },
        });
      },
      onError: (err) =>
        showToast({ title: getErrorMessage(err), tone: "error" }),
    });
  };

  const handleSnooze = (
    item: TaskWithProjection,
    until: string,
    label: string,
  ) => {
    snoozeTask.mutate(
      { taskId: item.id, until },
      {
        onSuccess: () => showToast({ title: `Snoozed until ${label}` }),
        onError: (err) =>
          showToast({ title: getErrorMessage(err), tone: "error" }),
      },
    );
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: "Upcoming" }} />
      {Platform.OS === "ios" && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            variant="prominent"
            accessibilityLabel="Add task"
            onPress={() => router.push("/task/new")}
          />
        </Stack.Toolbar>
      )}

      <TaskList<Mode>
        sections={sections}
        areaMap={areaMap}
        userMap={userMap}
        loading={tasksQuery.isLoading}
        errorMessage={
          tasksQuery.isError ? getErrorMessage(tasksQuery.error) : null
        }
        refreshing={refreshing}
        onRefresh={handleRefresh}
        onPressTask={(item) => router.push(`/task/${item.id}`)}
        onCompleteTask={handleComplete}
        onSkipTask={handleSkip}
        onSnoozeTomorrow={(item) =>
          handleSnooze(item, tomorrowMorningIso(), "tomorrow")
        }
        onSnoozeNextWeek={(item) =>
          handleSnooze(item, nextWeekMorningIso(), "next week")
        }
        completingId={completingId}
        filter={{
          options: MODE_OPTIONS,
          value: mode,
          onChange: setMode,
        }}
        emptyTitle={
          mode === "scheduled" ? "No scheduled tasks" : "No anytime tasks"
        }
        emptyDescription={
          mode === "scheduled"
            ? "Tasks with a schedule appear here."
            : "Unscheduled, seasonal, and paused tasks appear here."
        }
        emptySystemImage="calendar"
        emptyAndroidIcon="calendarToday"
      />

      <PlatformFab onPress={() => router.push("/task/new")} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
