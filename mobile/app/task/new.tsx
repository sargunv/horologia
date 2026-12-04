import { Button, Host } from "@expo/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import {
  Pressable,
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
      <Stack.Screen
        options={{
          title: "New Task",
          headerLeft: () => (
            <Pressable onPress={() => router.back()} hitSlop={10}>
              <Text style={[styles.headerBtn, { color: palette.inkMuted }]}>
                Cancel
              </Text>
            </Pressable>
          ),
        }}
      />

      <ScrollView
        style={{ flex: 1, backgroundColor: palette.canvas }}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.label, { color: palette.inkMuted }]}>Title</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g., Water patio herbs"
            placeholderTextColor={palette.inkFaint}
            autoFocus
            style={[
              styles.input,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />

          <Text style={[styles.label, { color: palette.inkMuted }]}>Area</Text>
          <View style={styles.chips}>
            <Pressable
              onPress={() => setAreaId(null)}
              style={[
                styles.chip,
                {
                  backgroundColor:
                    areaId === null ? palette.accent : palette.subtle,
                },
              ]}
            >
              <Text
                style={{
                  color: areaId === null ? palette.accentInk : palette.inkMuted,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                None
              </Text>
            </Pressable>
            {(areasQuery.data ?? []).map((a) => {
              const selected = areaId === a.id;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => setAreaId(a.id)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: selected
                        ? palette.accent
                        : palette.subtle,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: selected ? palette.accentInk : palette.inkMuted,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {a.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: palette.inkMuted }]}>
            Schedule
          </Text>
          <ScheduleBuilder value={schedule} onChange={setSchedule} />

          <Text style={[styles.label, { color: palette.inkMuted }]}>Notes</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Optional notes"
            placeholderTextColor={palette.inkFaint}
            multiline
            style={[
              styles.input,
              styles.notesInput,
              {
                borderColor: palette.borderStrong,
                backgroundColor: palette.canvas,
                color: palette.ink,
              },
            ]}
          />

          <View style={styles.submitWrap}>
            <Host
              colorScheme={palette.scheme}
              seedColor={palette.accent}
              matchContents
            >
              <Button
                label={createTask.isPending ? "Creating…" : "Create Task"}
                variant="filled"
                disabled={createTask.isPending}
                onPress={handleCreate}
              />
            </Host>
          </View>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  headerBtn: {
    fontSize: 15.5,
  },
  scroll: {
    padding: 18,
    paddingBottom: 40,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  label: {
    fontSize: 12.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginTop: 2,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  notesInput: {
    minHeight: 72,
    textAlignVertical: "top",
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },
  chip: {
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  submitWrap: {
    marginTop: 6,
  },
});
