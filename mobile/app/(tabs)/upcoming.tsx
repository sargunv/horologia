import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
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
import { SafeAreaView } from "react-native-safe-area-context";

import { TaskRow } from "../../src/components/TaskRow";
import { useUndoToast } from "../../src/components/UndoToast";
import { getErrorMessage, type TaskWithProjection } from "../../src/lib/api";
import { formatPlainDate } from "../../src/lib/dates";
import {
  useAreas,
  useCompleteTask,
  useRefreshAll,
  useTasks,
  useUndoTaskEvent,
  useUsers,
} from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

type Mode = "upcoming" | "anytime";

export default function UpcomingScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { showToast } = useUndoToast();

  const [mode, setMode] = useState<Mode>("upcoming");
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const tasksQuery = useTasks();
  const areasQuery = useAreas();
  const usersQuery = useUsers();
  const refreshAll = useRefreshAll();
  const completeTask = useCompleteTask();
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

  const groupedUpcoming = useMemo(() => {
    const items = (tasksQuery.data ?? [])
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

    const groups: Array<{ date: string; items: TaskWithProjection[] }> = [];
    for (const item of items) {
      const date = item.projection.nextDueDate ?? "Later";
      const last = groups[groups.length - 1];
      if (last && last.date === date) {
        last.items.push(item);
      } else {
        groups.push({ date, items: [item] });
      }
    }
    return groups;
  }, [tasksQuery.data]);

  const anytimeTasks = useMemo(
    () =>
      (tasksQuery.data ?? []).filter(
        (t) =>
          t.projection.bucket === "anytime" ||
          t.projection.bucket === "fresh" ||
          t.projection.bucket === "dormant_season" ||
          t.paused,
      ),
    [tasksQuery.data],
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
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: palette.canvas }]}
    >
      <View style={styles.topBar}>
        <Text style={[styles.heading, { color: palette.ink }]}>
          {mode === "upcoming" ? "Upcoming" : "Anytime"}
        </Text>
        <Pressable
          onPress={() => router.push("/task/new")}
          accessibilityRole="button"
          accessibilityLabel="Add task"
          style={[styles.iconBtn, { backgroundColor: palette.accent }]}
        >
          <Ionicons name="add" size={20} color={palette.accentInk} />
        </Pressable>
      </View>

      <View style={styles.filterWrap}>
        <View
          style={[
            styles.segmented,
            { backgroundColor: palette.subtle, borderColor: palette.border },
          ]}
        >
          {(
            [
              ["upcoming", "Upcoming"],
              ["anytime", "Anytime & Fresh"],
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
      </View>

      <ScrollView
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
        ) : mode === "upcoming" ? (
          groupedUpcoming.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                {
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                No scheduled tasks
              </Text>
              <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
                Add a recurring or dated task to see your upcoming rhythm.
              </Text>
            </View>
          ) : (
            groupedUpcoming.map((group) => (
              <View key={group.date} style={styles.section}>
                <Text style={[styles.dateLabel, { color: palette.inkMuted }]}>
                  {formatPlainDate(group.date)}
                </Text>
                <View
                  style={[
                    styles.card,
                    {
                      backgroundColor: palette.surface,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  {group.items.map((item) => (
                    <TaskRow
                      key={item.id}
                      item={item}
                      areaName={
                        item.areaId ? areaMap.get(item.areaId) : undefined
                      }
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
              </View>
            ))
          )
        ) : anytimeTasks.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              No anytime tasks
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Unscheduled, seasonal, and paused tasks appear here.
            </Text>
          </View>
        ) : (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            {anytimeTasks.map((item) => (
              <TaskRow
                key={item.id}
                item={item}
                areaName={item.areaId ? areaMap.get(item.areaId) : undefined}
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 10,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  filterWrap: {
    paddingHorizontal: 18,
    paddingBottom: 10,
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
    fontSize: 13,
  },
  scroll: {
    paddingHorizontal: 18,
    paddingBottom: 32,
    gap: 16,
  },
  section: {
    gap: 8,
  },
  dateLabel: {
    fontSize: 12.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    paddingHorizontal: 2,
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
    marginTop: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  emptyBody: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 19,
  },
});
