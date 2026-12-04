import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ScheduleBuilder } from "../../src/components/ScheduleBuilder";
import { useUndoToast } from "../../src/components/UndoToast";
import { getErrorMessage, type Schedule } from "../../src/lib/api";
import { useAreas, useCreateTask } from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";
import { MATERIAL_ICONS } from "../../src/ui/icons";
import { NativeChoiceField } from "../../src/ui/NativeChoiceField";

const NO_AREA_VALUE = "__none__";

export default function NewTaskScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ areaId?: string }>();
  const { showToast } = useUndoToast();

  const areasQuery = useAreas();
  const createTask = useCreateTask();

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [areaId, setAreaId] = useState<string | null>(params.areaId ?? null);
  const [schedule, setSchedule] = useState<Schedule>({
    kind: "after_completion",
    interval: { count: 7, unit: "days" },
  });

  const areaOptions = useMemo(
    () => [
      { value: NO_AREA_VALUE, label: "No area" },
      ...(areasQuery.data ?? []).map((a) => ({ value: a.id, label: a.name })),
    ],
    [areasQuery.data],
  );

  const handleCreate = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast({ title: "Enter a task title.", tone: "error" });
      return;
    }

    createTask.mutate(
      {
        title: cleanTitle,
        notes: notes.trim() || undefined,
        areaId,
        schedule,
      },
      {
        onSuccess: () => {
          showToast({ title: `Added "${cleanTitle}"` });
          router.back();
        },
        onError: (err) => {
          showToast({ title: getErrorMessage(err), tone: "error" });
        },
      },
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: "New task" }} />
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
              ? title.trim()
                ? palette.accent
                : palette.border
              : undefined
          }
          accessibilityLabel="Add task"
          variant="done"
          disabled={!title.trim() || createTask.isPending}
          onPress={handleCreate}
        >
          {createTask.isPending ? "Adding…" : "Add"}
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
            Details
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="e.g., Water patio herbs"
              placeholderTextColor={palette.inkFaint}
              cursorColor={palette.accent}
              selectionColor={palette.accentSoft}
              autoFocus
              style={[
                styles.titleInput,
                { color: palette.ink, fontWeight: title ? "600" : "400" },
              ]}
            />
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <NativeChoiceField
              label="Area"
              options={areaOptions}
              value={areaId ?? NO_AREA_VALUE}
              onChange={(next) =>
                setAreaId(next === NO_AREA_VALUE ? null : next)
              }
            />
            <View
              style={[styles.divider, { backgroundColor: palette.border }]}
            />
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Optional notes"
              placeholderTextColor={palette.inkFaint}
              cursorColor={palette.accent}
              selectionColor={palette.accentSoft}
              multiline
              style={[styles.notesInput, { color: palette.ink }]}
            />
          </View>
        </View>

        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Schedule
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <ScheduleBuilder value={schedule} onChange={setSchedule} />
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
    paddingBottom: 40,
    gap: 18,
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
  titleInput: {
    fontSize: 17,
    fontWeight: "600",
    paddingVertical: 2,
  },
  notesInput: {
    minHeight: 64,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: "top",
  },
});
