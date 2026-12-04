import { Stack, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { useUndoToast } from "../../../src/components/UndoToast";
import { getErrorMessage, type TaskWithProjection } from "../../../src/lib/api";
import { useAuth } from "../../../src/lib/auth";
import {
  isAwayPeriodActive,
  nextWeekMorningIso,
  tomorrowMorningIso,
} from "../../../src/lib/dates";
import {
  useAreas,
  useAwayPeriods,
  useCompleteTask,
  useRefreshAll,
  useSkipTask,
  useSnoozeTask,
  useTasks,
  useUndoTaskEvent,
  useUsers,
} from "../../../src/lib/queries";
import { MATERIAL_ICONS } from "../../../src/ui/icons";
import { PlatformFab } from "../../../src/ui/PlatformFab";
import { TaskList, type TaskListSection } from "../../../src/ui/TaskList";

type ScopeFilter = "everyone" | "mine";

const SCOPE_OPTIONS = [
  { value: "everyone", label: "Everyone" },
  { value: "mine", label: "Mine" },
] as const;

export default function TodayScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useUndoToast();

  const [scope, setScope] = useState<ScopeFilter>("everyone");
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const tasksQuery = useTasks();
  const areasQuery = useAreas();
  const usersQuery = useUsers();
  const awayQuery = useAwayPeriods();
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

  const activeAway = useMemo(
    () => (awayQuery.data ?? []).find(isAwayPeriodActive) ?? null,
    [awayQuery.data],
  );

  const sections = useMemo<TaskListSection[]>(() => {
    const all = (tasksQuery.data ?? []).filter((item) => {
      if (item.paused) return false;
      if (scope === "mine" && user) {
        return item.projection.effectiveAssigneeId === user.id;
      }
      return true;
    });

    const overdue = all
      .filter((t) => t.projection.bucket === "overdue")
      .sort(
        (a, b) => (b.projection.dueness ?? 0) - (a.projection.dueness ?? 0),
      );
    const dueToday = all.filter((t) => t.projection.bucket === "due_today");
    const comingUp = all
      .filter((t) => t.projection.bucket === "upcoming")
      .sort((a, b) =>
        (a.projection.nextDueDate ?? "9999").localeCompare(
          b.projection.nextDueDate ?? "9999",
        ),
      )
      .slice(0, 8);

    return [
      {
        key: "overdue",
        title: "Needs attention",
        tone: "overdue",
        items: overdue,
      },
      { key: "today", title: "Due today", tone: "today", items: dueToday },
      { key: "upcoming", title: "Coming up", tone: "muted", items: comingUp },
    ];
  }, [tasksQuery.data, scope, user]);

  const handleComplete = (item: TaskWithProjection) => {
    setCompletingId(item.id);
    completeTask.mutate(item.id, {
      onSuccess: (res) => {
        setCompletingId(null);
        showToast({
          title: `Completed "${item.title}"`,
          onUndo: () => {
            undoEvent.mutate(
              { taskId: item.id, eventId: res.event.id },
              {
                onError: (err) =>
                  showToast({ title: getErrorMessage(err), tone: "error" }),
              },
            );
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
      <Stack.Screen options={{ title: "Today" }} />
      <Stack.Toolbar placement="right">
        {Platform.OS === "ios" && (
          <Stack.Toolbar.Button
            icon="plus"
            variant="prominent"
            accessibilityLabel="Add task"
            onPress={() => router.push("/task/new")}
          />
        )}
        <Stack.Toolbar.Button
          icon={Platform.OS === "ios" ? "gearshape" : MATERIAL_ICONS.settings}
          accessibilityLabel="Settings"
          onPress={() => router.push("/settings")}
        />
      </Stack.Toolbar>

      <TaskList<ScopeFilter>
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
          options: SCOPE_OPTIONS,
          value: scope,
          onChange: setScope,
        }}
        activeAway={activeAway}
        onPressAway={() => router.push("/settings")}
        emptyTitle="All caught up"
        emptyDescription="Nothing is due right now. Enjoy the quiet."
        emptySystemImage="checkmark.circle"
        emptyAndroidIcon="checkCircle"
      />

      <PlatformFab label="New task" onPress={() => router.push("/task/new")} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
