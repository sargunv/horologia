import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useUndoToast } from "../src/components/UndoToast";
import { getErrorMessage } from "../src/lib/api";
import { addDaysPlainDate, todayLocalDateString } from "../src/lib/dates";
import { useCreateAwayPeriod } from "../src/lib/queries";
import { useHorologiaTheme } from "../src/lib/theme";
import { MATERIAL_ICONS } from "../src/ui/icons";
import { NativeDateRangeField } from "../src/ui/NativeDateField";

export default function AddAwayPeriodScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { showToast } = useUndoToast();
  const createAway = useCreateAwayPeriod();

  const [label, setLabel] = useState("");
  const [startDate, setStartDate] = useState(todayLocalDateString);
  const [endDate, setEndDate] = useState(() => addDaysPlainDate(5));

  const canSave = label.trim().length > 0 && !createAway.isPending;

  const handleSave = () => {
    const clean = label.trim();
    if (!clean) return;
    createAway.mutate(
      { label: clean, startDate, endDate },
      {
        onSuccess: () => {
          showToast({ title: `Scheduled away period "${clean}"` });
          router.back();
        },
        onError: (err) =>
          showToast({ title: getErrorMessage(err), tone: "error" }),
      },
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "Add away period" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon={Platform.OS === "android" ? MATERIAL_ICONS.close : undefined}
          accessibilityLabel="Cancel"
          onPress={() => router.back()}
        >
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon={Platform.OS === "android" ? MATERIAL_ICONS.check : undefined}
          tintColor={
            Platform.OS === "android"
              ? canSave
                ? palette.accent
                : palette.border
              : undefined
          }
          accessibilityLabel="Save away period"
          variant="done"
          disabled={!canSave}
          onPress={handleSave}
        >
          {createAway.isPending ? "Saving…" : "Save"}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>

      <ScrollView
        style={{ flex: 1, backgroundColor: palette.canvas }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Trip
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <TextInput
              value={label}
              onChangeText={setLabel}
              placeholder="e.g., Weekend in Bend"
              placeholderTextColor={palette.inkFaint}
              cursorColor={palette.accent}
              selectionColor={palette.accentSoft}
              autoFocus
              style={[
                styles.input,
                { color: palette.ink, fontWeight: label ? "500" : "400" },
              ]}
            />
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <NativeDateRangeField
              startDate={startDate}
              endDate={endDate}
              onChange={({ startDate: s, endDate: e }) => {
                setStartDate(s);
                setEndDate(e);
              }}
            />
          </View>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 32,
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
  input: {
    fontSize: 17,
    fontWeight: "500",
    paddingVertical: 2,
  },
});
