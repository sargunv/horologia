import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { TaskRow } from "../../src/components/TaskRow";
import { useUndoToast } from "../../src/components/UndoToast";
import { getErrorMessage, type TaskWithProjection } from "../../src/lib/api";
import {
  useAreas,
  useCompleteTask,
  useRefreshAll,
  useTasks,
  useUndoTaskEvent,
  useUsers,
} from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

export default function AreaDetailScreen() {
  const palette = useHorologiaTheme();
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

  const tasks = useMemo(
    () =>
      (tasksQuery.data ?? [])
        .filter((t) => t.areaId === id)
        .sort(
          (a, b) => (b.projection.dueness ?? -1) - (a.projection.dueness ?? -1),
        ),
    [tasksQuery.data, id],
  );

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

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: area?.name ?? "Area",
          headerRight: () => (
            <Pressable
              onPress={() =>
                router.push({ pathname: "/task/new", params: { areaId: id } })
              }
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Add task to area"
            >
              <Ionicons name="add" size={24} color={palette.accent} />
            </Pressable>
          ),
        }}
      />
      <ScrollView
        style={{ flex: 1, backgroundColor: palette.canvas }}
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={palette.accent}
          />
        }
      >
        {tasksQuery.isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.accent} />
          </View>
        ) : tasks.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              No tasks in {area?.name ?? "this area"}
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Tap + to add a recurring or one-off task here.
            </Text>
          </View>
        ) : (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            {tasks.map((item) => (
              <TaskRow
                key={item.id}
                item={item}
                assigneeName={
                  item.projection.effectiveAssigneeId
                    ? userMap.get(item.projection.effectiveAssigneeId)
                    : undefined
                }
                completing={completingId === item.id}
                onComplete={() => handleComplete(item)}
                onPress={() => router.push(`/task/${item.id}`)}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: 18,
    paddingBottom: 32,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
  },
  center: {
    paddingVertical: 48,
    alignItems: "center",
  },
  emptyCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 28,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  emptyBody: {
    fontSize: 13.5,
    textAlign: "center",
  },
});
