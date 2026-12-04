import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useState } from "react";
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

import { useAreas, useRefreshAll } from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

export default function AreasScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const areasQuery = useAreas();
  const refreshAll = useRefreshAll();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setRefreshing(false);
    }
  };

  const areas = areasQuery.data ?? [];

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: palette.canvas }]}
    >
      <View style={styles.topBar}>
        <Text style={[styles.heading, { color: palette.ink }]}>Areas</Text>
        <Pressable
          onPress={() => router.push("/task/new")}
          accessibilityRole="button"
          accessibilityLabel="Add task"
          style={[styles.iconBtn, { backgroundColor: palette.accent }]}
        >
          <Ionicons name="add" size={20} color={palette.accentInk} />
        </Pressable>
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
        {areasQuery.isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.accent} />
          </View>
        ) : areas.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: palette.surface, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              No areas yet
            </Text>
            <Text style={[styles.emptyBody, { color: palette.inkMuted }]}>
              Group tasks by room or domain like Kitchen, Yard, or Car.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {areas.map((area) => {
              const dotColor =
                area.overdueCount > 0
                  ? palette.terracotta
                  : area.dueCount > 0
                    ? palette.ochre
                    : palette.sage;

              const statusLabel =
                area.overdueCount > 0
                  ? `${area.overdueCount} overdue`
                  : area.dueCount > 0
                    ? `${area.dueCount} due`
                    : "Fresh";

              return (
                <Pressable
                  key={area.id}
                  onPress={() => router.push(`/area/${area.id}`)}
                  style={({ pressed }) => [
                    styles.card,
                    {
                      backgroundColor: pressed
                        ? palette.hover
                        : palette.surface,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <View style={styles.cardLeft}>
                    <View style={[styles.dot, { backgroundColor: dotColor }]} />
                    <View style={styles.cardBody}>
                      <Text
                        numberOfLines={1}
                        style={[styles.areaName, { color: palette.ink }]}
                      >
                        {area.name}
                      </Text>
                      <Text
                        style={[styles.areaMeta, { color: palette.inkFaint }]}
                      >
                        {area.taskCount}{" "}
                        {area.taskCount === 1 ? "task" : "tasks"}
                        {area.anytimeCount > 0
                          ? ` · ${area.anytimeCount} anytime`
                          : ""}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cardRight}>
                    <Text
                      style={[
                        styles.statusText,
                        {
                          color: dotColor,
                          fontWeight:
                            area.overdueCount > 0 || area.dueCount > 0
                              ? "600"
                              : "500",
                        },
                      ]}
                    >
                      {statusLabel}
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={palette.inkFaint}
                    />
                  </View>
                </Pressable>
              );
            })}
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
    paddingBottom: 12,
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
  scroll: {
    paddingHorizontal: 18,
    paddingBottom: 32,
  },
  list: {
    gap: 10,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  cardLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  areaName: {
    fontSize: 16,
    fontWeight: "600",
  },
  areaMeta: {
    fontSize: 12.5,
  },
  cardRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusText: {
    fontSize: 13,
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
