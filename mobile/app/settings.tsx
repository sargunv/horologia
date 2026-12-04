import { Ionicons } from "@expo/vector-icons";
import { Stack, useRouter } from "expo-router";
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useUndoToast } from "../src/components/UndoToast";
import { getErrorMessage } from "../src/lib/api";
import { useAuth } from "../src/lib/auth";
import { formatPlainDate } from "../src/lib/dates";
import {
  useAwayPeriods,
  useDeleteAwayPeriod,
  useHousehold,
  useWidgetSummary,
} from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";
import { MATERIAL_ICONS } from "../src/ui/icons";
import { NativeButton } from "../src/ui/NativeButton";

export default function SettingsScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { serverUrl, user, signOut } = useAuth();
  const { showToast } = useUndoToast();

  const householdQuery = useHousehold();
  const awayQuery = useAwayPeriods();
  const widgetQuery = useWidgetSummary();
  const deleteAway = useDeleteAwayPeriod();

  const handleSignOut = () => {
    Alert.alert(
      "Sign out",
      "This revokes this device's access token on your Horologia server.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => void signOut(),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "Settings" }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon={Platform.OS === "android" ? MATERIAL_ICONS.close : undefined}
          accessibilityLabel="Close settings"
          variant="done"
          onPress={() => router.back()}
        >
          Done
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <ScrollView
        style={{ flex: 1, backgroundColor: palette.canvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scroll}
      >
        {/* Account */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Account
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.inkMuted }]}>
                Signed in
              </Text>
              <Text style={[styles.v, { color: palette.ink }]}>
                {user?.displayName ?? user?.username ?? "Member"}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.inkMuted }]}>
                Household
              </Text>
              <Text style={[styles.v, { color: palette.ink }]}>
                {householdQuery.data?.name ?? "—"}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.inkMuted }]}>
                Time zone
              </Text>
              <Text style={[styles.v, { color: palette.ink }]}>
                {householdQuery.data?.timezone ?? "—"}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.inkMuted }]}>
                Server
              </Text>
              <Text
                numberOfLines={1}
                selectable
                style={[styles.v, { color: palette.inkMuted }]}
              >
                {serverUrl}
              </Text>
            </View>
          </View>
        </View>

        {/* Home Screen widget */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Home Screen widget
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <NativeButton
              label={
                widgetQuery.isFetching ? "Syncing widget…" : "Refresh widget"
              }
              variant="tonal"
              size="regular"
              systemImage="arrow.clockwise"
              disabled={widgetQuery.isFetching}
              onPress={() => {
                void widgetQuery.refetch().then(() => {
                  showToast({ title: "Home Screen widget refreshed" });
                });
              }}
            />
          </View>
          <Text style={[styles.footerNote, { color: palette.inkFaint }]}>
            Updates automatically when you complete tasks or open Horologia.
          </Text>
        </View>

        {/* Away periods */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Away periods
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            {(awayQuery.data ?? []).length === 0 ? (
              <Text style={[styles.emptyText, { color: palette.inkFaint }]}>
                No trips scheduled.
              </Text>
            ) : (
              (awayQuery.data ?? []).map((p, idx) => (
                <View
                  key={p.id}
                  style={[
                    styles.awayRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: palette.border,
                      paddingTop: 12,
                    },
                  ]}
                >
                  <View style={styles.awayInfo}>
                    <Text style={[styles.awayTitle, { color: palette.ink }]}>
                      {p.label}
                    </Text>
                    <Text
                      style={[styles.awayDates, { color: palette.inkMuted }]}
                    >
                      {formatPlainDate(p.startDate)} –{" "}
                      {formatPlainDate(p.endDate)}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      deleteAway.mutate(p.id, {
                        onError: (err) =>
                          showToast({
                            title: getErrorMessage(err),
                            tone: "error",
                          }),
                      })
                    }
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${p.label}`}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={18}
                      color={palette.terracotta}
                    />
                  </Pressable>
                </View>
              ))
            )}
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <NativeButton
              label="Add away period"
              variant="filled"
              size="regular"
              systemImage="airplane"
              onPress={() => router.push("/settings-away")}
            />
          </View>
        </View>

        {/* Sign out */}
        <View style={styles.signOutBlock}>
          <NativeButton
            label="Sign out"
            variant="destructive"
            size="large"
            onPress={handleSignOut}
          />
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 40,
    gap: 20,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeading: {
    fontSize: 14,
    fontWeight: "600",
    paddingHorizontal: 4,
  },
  group: {
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  kvRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  k: {
    fontSize: 15,
  },
  v: {
    fontSize: 15,
    fontWeight: "500",
    flexShrink: 1,
    textAlign: "right",
  },
  footerNote: {
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 6,
  },
  emptyText: {
    fontSize: 14,
  },
  awayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  awayInfo: {
    gap: 2,
    flex: 1,
  },
  awayTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  awayDates: {
    fontSize: 13,
  },
  signOutBlock: {
    marginTop: 4,
  },
});
