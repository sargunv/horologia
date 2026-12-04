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
} from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";
import { NativeButton } from "../src/ui/NativeButton";

function formatTimeZone(iana: string | undefined): string {
  if (!iana) return "—";
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      timeZone: iana,
      timeZoneName: "longGeneric",
    }).formatToParts(new Date());
    const name = parts.find((p) => p.type === "timeZoneName")?.value;
    if (name) return name;
  } catch {
    // Fall back to formatted IANA city name.
  }
  const city = iana.split("/").pop()?.replace(/_/g, " ");
  return city || iana;
}

export default function SettingsScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { serverUrl, user, signOut } = useAuth();
  const { showToast } = useUndoToast();

  const householdQuery = useHousehold();
  const awayQuery = useAwayPeriods();
  const deleteAway = useDeleteAwayPeriod();

  const hostDisplay = serverUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");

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
      {Platform.OS === "ios" && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            accessibilityLabel="Close settings"
            variant="done"
            onPress={() => router.back()}
          >
            Done
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}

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
              <Text style={[styles.k, { color: palette.ink }]}>Signed in</Text>
              <Text style={[styles.v, { color: palette.inkMuted }]}>
                {user?.displayName ?? user?.username ?? "Member"}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.ink }]}>Household</Text>
              <Text style={[styles.v, { color: palette.inkMuted }]}>
                {householdQuery.data?.name ?? "—"}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.ink }]}>Time zone</Text>
              <Text style={[styles.v, { color: palette.inkMuted }]}>
                {formatTimeZone(householdQuery.data?.timezone)}
              </Text>
            </View>
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <View style={styles.kvRow}>
              <Text style={[styles.k, { color: palette.ink }]}>Server</Text>
              <Text
                numberOfLines={1}
                selectable
                style={[styles.v, { color: palette.inkMuted }]}
              >
                {hostDisplay}
              </Text>
            </View>
          </View>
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
                      color={palette.overdue}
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
              variant="tonal"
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
    flexShrink: 1,
    textAlign: "right",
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
