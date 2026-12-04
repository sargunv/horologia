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
import { useAuth } from "../../src/lib/auth";
import { formatPlainDate, isAwayPeriodActive } from "../../src/lib/dates";
import {
  useAreas,
  useAwayPeriods,
  useCompleteTask,
  useHousehold,
  useRefreshAll,
  useTasks,
  useUndoTaskEvent,
  useUsers,
} from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

type ScopeFilter = "everyone" | "mine";

export default function TodayScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useUndoToast();

  const [scope, setScope] = useState<ScopeFilter>("everyone");
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const tasksQuery = useTasks();
  const areasQuery = useAreas();
  const usersQuery = useUsers();
  const householdQuery = useHousehold();
  const awayQuery = useAwayPeriods();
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

  const activeAway = useMemo(
    () => (awayQuery.data ?? []).find(isAwayPeriodActive) ?? null,
    [awayQuery.data],
  );

  const filtered = useMemo(() => {
    const all = tasksQuery.data ?? [];
    return all.filter((item) => {
      if (item.paused) return false;
      if (scope === "mine" && user) {
        return item.projection.effectiveAssigneeId === user.id;
      }
      return true;
    });
  }, [tasksQuery.data, scope, user]);

  const overdue = useMemo(
    () =>
      filtered
        .filter((t) => t.projection.bucket === "overdue")
        .sort(
          (a, b) => (b.projection.dueness ?? 0) - (a.projection.dueness ?? 0),
        ),
    [filtered],
  );

  const dueToday = useMemo(
    () => filtered.filter((t) => t.projection.bucket === "due_today"),
    [filtered],
  );

  const comingUp = useMemo(
    () =>
      filtered
        .filter((t) => t.projection.bucket === "upcoming")
        .sort((a, b) =>
          (a.projection.nextDueDate ?? "9999").localeCompare(
            b.projection.nextDueDate ?? "9999",
          ),
        )
        .slice(0, 8),
    [filtered],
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
                  showToast({
                    title: getErrorMessage(err),
                    tone: "error",
                  }),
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

  const renderSection = (
    title: string,
    items: TaskWithProjection[],
    accentColor: string,
  ) => {
    if (items.length === 0) return null;
    return (
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: accentColor }]}>
            {title}
          </Text>
          <Text style={[styles.sectionCount, { color: palette.inkFaint }]}>
            {items.length}
          </Text>
        </View>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          {items.map((item) => (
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
      </View>
    );
  };

  const totalFocus = overdue.length + dueToday.length;

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: palette.canvas }]}
    >
      <View style={styles.topBar}>
        <View style={styles.topTitles}>
          <Text style={[styles.heading, { color: palette.ink }]}>Today</Text>
          <Text style={[styles.subheading, { color: palette.inkFaint }]}>
            {householdQuery.data?.name ?? "Household"}
          </Text>
        </View>

        <View style={styles.topActions}>
          <Pressable
            onPress={() => router.push("/task/new")}
            accessibilityRole="button"
            accessibilityLabel="Add task"
            style={[styles.iconBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={20} color={palette.accentInk} />
          </Pressable>
          <Pressable
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={[
              styles.iconBtn,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                borderWidth: 1,
              },
            ]}
          >
            <Ionicons
              name="settings-outline"
              size={18}
              color={palette.inkMuted}
            />
          </Pressable>
        </View>
      </View>

      {/* Mine / Everyone segmented filter */}
      <View style={styles.filterWrap}>
        <View
          style={[
            styles.segmented,
            { backgroundColor: palette.subtle, borderColor: palette.border },
          ]}
        >
          {(
            [
              ["everyone", "Everyone"],
              ["mine", "Mine"],
            ] as const
          ).map(([key, label]) => {
            const active = scope === key;
            return (
              <Pressable
                key={key}
                onPress={() => setScope(key)}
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
        {activeAway && (
          <Pressable
            onPress={() => router.push("/settings")}
            style={[
              styles.awayBanner,
              {
                backgroundColor: palette.ochreSoft,
                borderColor: palette.ochre,
              },
            ]}
          >
            <Ionicons name="airplane-outline" size={16} color={palette.ochre} />
            <Text style={[styles.awayText, { color: palette.ochre }]}>
              Away: {activeAway.label} ({formatPlainDate(activeAway.startDate)}{" "}
              – {formatPlainDate(activeAway.endDate)})
            </Text>
          </Pressable>
        )}

        {tasksQuery.isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.accent} />
          </View>
        ) : tasksQuery.isError ? (
          <View
            style={[
              styles.emptyCard,
              {
                backgroundColor: palette.terracottaSoft,
                borderColor: palette.terracotta,
              },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.terracotta }]}>
              Could not reach Horologia
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              {getErrorMessage(tasksQuery.error)}
            </Text>
          </View>
        ) : totalFocus === 0 && comingUp.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Ionicons
              name="checkmark-circle-outline"
              size={34}
              color={palette.sage}
            />
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              All caught up
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Nothing is due right now. Enjoy the quiet.
            </Text>
          </View>
        ) : (
          <>
            {renderSection("Needs Attention", overdue, palette.terracotta)}
            {renderSection("Due Today", dueToday, palette.ochre)}
            {renderSection("Coming Up", comingUp, palette.inkMuted)}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 10,
  },
  topTitles: {
    gap: 2,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  subheading: {
    fontSize: 13,
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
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
    gap: 18,
  },
  awayBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  awayText: {
    fontSize: 13,
    fontWeight: "500",
    flex: 1,
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  sectionCount: {
    fontSize: 12.5,
    fontWeight: "600",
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
    gap: 8,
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
