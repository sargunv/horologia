import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useUndoToast } from "../../../src/components/UndoToast";
import { getErrorMessage, type TaskWithProjection } from "../../../src/lib/api";
import { nextWeekMorningIso, tomorrowMorningIso } from "../../../src/lib/dates";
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

export default function AreaDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { showToast } = useUndoToast();

  const [completingId, setCompletingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const areasQuery = useAreas();
  const tasksQuery = useTasks();
  const usersQuery = useUsers();
  const refreshAll = useRefreshAll();
  const completeTask = useCompleteTask();
  const skipTask = useSkipTask();
  const snoozeTask = useSnoozeTask();
  const undoEvent = useUndoTaskEvent();

  const area = useMemo(
    () => (areasQuery.data ?? []).find((a) => a.id === id) ?? null,
    [areasQuery.data, id],
  );

  const userMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of usersQuery.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [usersQuery.data]);

  const sections = useMemo<TaskListSection[]>(() => {
    const items = (tasksQuery.data ?? [])
      .filter((t) => t.areaId === id)
      .sort(
        (a, b) => (b.projection.dueness ?? -1) - (a.projection.dueness ?? -1),
      );
    return items.length > 0
      ? [{ key: "area", title: "Tasks", tone: "muted", items }]
      : [];
  }, [tasksQuery.data, id]);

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

  const openNewInArea = () =>
    router.push({ pathname: "/task/new", params: { areaId: id } });

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: area?.name ?? "Area" }} />
      {Platform.OS === "ios" && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            icon="plus"
            variant="prominent"
            accessibilityLabel="Add task to area"
            onPress={openNewInArea}
          />
        </Stack.Toolbar>
      )}

      <TaskList
        sections={sections}
        userMap={userMap}
        loading={tasksQuery.isLoading}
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
        emptyTitle={`No tasks in ${area?.name ?? "this area"}`}
        emptyDescription="Add a recurring or one-off task for this area."
        emptySystemImage="tray"
        emptyActionLabel="Add task"
        onEmptyAction={openNewInArea}
      />

      <PlatformFab onPress={openNewInArea} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
