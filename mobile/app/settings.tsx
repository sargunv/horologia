import { Button, Host } from "@expo/ui";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useUndoToast } from "../src/components/UndoToast";
import { getErrorMessage } from "../src/lib/api";
import { useAuth } from "../src/lib/auth";
import {
  addDaysPlainDate,
  formatPlainDate,
  todayLocalDateString,
} from "../src/lib/dates";
import {
  useAwayPeriods,
  useCreateAwayPeriod,
  useDeleteAwayPeriod,
  useHousehold,
  useWidgetSummary,
} from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";

export default function SettingsScreen() {
  const palette = useHorologiaTheme();
  const { serverUrl, user, signOut } = useAuth();
  const { showToast } = useUndoToast();

  const householdQuery = useHousehold();
  const awayQuery = useAwayPeriods();
  const widgetQuery = useWidgetSummary();
  const createAway = useCreateAwayPeriod();
  const deleteAway = useDeleteAwayPeriod();

  const [awayLabel, setAwayLabel] = useState("");
  const [startDate, setStartDate] = useState(todayLocalDateString);
  const [endDate, setEndDate] = useState(() => addDaysPlainDate(5));

  const handleAddAway = () => {
    const label = awayLabel.trim() || "Trip";
    if (startDate.length !== 10 || endDate.length !== 10) {
      showToast({
        title: "Use YYYY-MM-DD dates for away periods.",
        tone: "error",
      });
      return;
    }
    createAway.mutate(
      { label, startDate, endDate },
      {
        onSuccess: () => {
          setAwayLabel("");
          showToast({ title: `Scheduled away period "${label}"` });
        },
        onError: (err) =>
          showToast({ title: getErrorMessage(err), tone: "error" }),
      },
    );
  };

  const handleSignOut = () => {
    Alert.alert(
      "Sign out",
      "This revokes this device's token on your Horologia server.",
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
    <ScrollView
      style={{ flex: 1, backgroundColor: palette.canvas }}
      contentContainerStyle={styles.scroll}
    >
      {/* Account & Server */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.inkMuted }]}>
          Account
        </Text>
        <View style={styles.kvRow}>
          <Text style={[styles.k, { color: palette.inkMuted }]}>Signed in</Text>
          <Text style={[styles.v, { color: palette.ink }]}>
            {user?.displayName ?? user?.username ?? "Member"}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.k, { color: palette.inkMuted }]}>Household</Text>
          <Text style={[styles.v, { color: palette.ink }]}>
            {householdQuery.data?.name ?? "—"}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.k, { color: palette.inkMuted }]}>Timezone</Text>
          <Text style={[styles.v, { color: palette.ink }]}>
            {householdQuery.data?.timezone ?? "—"}
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={[styles.k, { color: palette.inkMuted }]}>Server</Text>
          <Text
            numberOfLines={1}
            style={[styles.v, { color: palette.inkMuted }]}
          >
            {serverUrl}
          </Text>
        </View>
      </View>

      {/* Home Screen Widget */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.inkMuted }]}>
          Home Screen Widget
        </Text>
        <Text style={[styles.desc, { color: palette.inkMuted }]}>
          The Horologia widget syncs automatically whenever you complete tasks
          or open the app.
        </Text>
        <Host
          colorScheme={palette.scheme}
          seedColor={palette.accent}
          matchContents
        >
          <Button
            label={
              widgetQuery.isFetching ? "Syncing widget…" : "Refresh Widget Now"
            }
            variant="outlined"
            disabled={widgetQuery.isFetching}
            onPress={() => {
              void widgetQuery.refetch().then(() => {
                showToast({ title: "Home Screen widget refreshed" });
              });
            }}
          />
        </Host>
      </View>

      {/* Away Periods */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.inkMuted }]}>
          Away Periods
        </Text>

        {(awayQuery.data ?? []).length === 0 ? (
          <Text style={[styles.desc, { color: palette.inkFaint }]}>
            No upcoming trips scheduled.
          </Text>
        ) : (
          (awayQuery.data ?? []).map((p) => (
            <View
              key={p.id}
              style={[styles.awayRow, { borderTopColor: palette.border }]}
            >
              <View style={styles.awayInfo}>
                <Text style={[styles.awayTitle, { color: palette.ink }]}>
                  {p.label}
                </Text>
                <Text style={[styles.awayDates, { color: palette.inkMuted }]}>
                  {formatPlainDate(p.startDate)} – {formatPlainDate(p.endDate)}
                </Text>
              </View>
              <Pressable
                onPress={() =>
                  deleteAway.mutate(p.id, {
                    onError: (err) =>
                      showToast({ title: getErrorMessage(err), tone: "error" }),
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

        <View style={styles.awayForm}>
          <TextInput
            value={awayLabel}
            onChangeText={setAwayLabel}
            placeholder="Trip name (e.g., Visiting family)"
            placeholderTextColor={palette.inkFaint}
            style={[
              styles.input,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />
          <View style={styles.datePair}>
            <TextInput
              value={startDate}
              onChangeText={setStartDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={palette.inkFaint}
              style={[
                styles.input,
                styles.dateInput,
                {
                  borderColor: palette.borderStrong,
                  backgroundColor: palette.canvas,
                  color: palette.ink,
                },
              ]}
            />
            <Text style={{ color: palette.inkFaint }}>to</Text>
            <TextInput
              value={endDate}
              onChangeText={setEndDate}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={palette.inkFaint}
              style={[
                styles.input,
                styles.dateInput,
                {
                  borderColor: palette.borderStrong,
                  backgroundColor: palette.canvas,
                  color: palette.ink,
                },
              ]}
            />
          </View>
          <Host
            colorScheme={palette.scheme}
            seedColor={palette.accent}
            matchContents
          >
            <Button
              label={createAway.isPending ? "Adding…" : "Add Away Period"}
              variant="filled"
              disabled={createAway.isPending}
              onPress={handleAddAway}
            />
          </Host>
        </View>
      </View>

      {/* Sign out */}
      <Pressable
        onPress={handleSignOut}
        style={[
          styles.signOutBtn,
          {
            backgroundColor: palette.terracottaSoft,
            borderColor: palette.terracotta,
          },
        ]}
      >
        <Text style={[styles.signOutText, { color: palette.terracotta }]}>
          Sign Out
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: 18,
    paddingBottom: 40,
    gap: 16,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 11,
  },
  sectionTitle: {
    fontSize: 12.5,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  kvRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  k: {
    fontSize: 14,
  },
  v: {
    fontSize: 14,
    fontWeight: "500",
    flexShrink: 1,
    textAlign: "right",
  },
  desc: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  awayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  awayInfo: {
    gap: 2,
    flex: 1,
  },
  awayTitle: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  awayDates: {
    fontSize: 12.5,
  },
  awayForm: {
    gap: 8,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  datePair: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dateInput: {
    flex: 1,
  },
  signOutBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 13,
    alignItems: "center",
  },
  signOutText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
