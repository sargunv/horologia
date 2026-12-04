import { Button, Host, Switch } from "@expo/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import {
  formatRelativeTime,
  nextWeekMorningIso,
  tomorrowMorningIso,
} from "../../src/lib/dates";
import {
  useAreas,
  useCompleteTask,
  useSkipTask,
  useSnoozeTask,
  useTaskEvents,
  useTasks,
  useUndoTaskEvent,
  useUpdateTask,
  useUsers,
} from "../../src/lib/queries";
import { useHorologiaTheme } from "../../src/lib/theme";

export default function TaskDetailScreen() {
  const palette = useHorologiaTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { showToast } = useUndoToast();

  const tasksQuery = useTasks();
  const areasQuery = useAreas();
  const usersQuery = useUsers();
  const eventsQuery = useTaskEvents(id);

  const completeTask = useCompleteTask();
  const skipTask = useSkipTask();
  const snoozeTask = useSnoozeTask();
  const undoEvent = useUndoTaskEvent();
  const updateTask = useUpdateTask();

  const item = useMemo(
    () => (tasksQuery.data ?? []).find((t) => t.id === id) ?? null,
    [tasksQuery.data, id],
  );

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [areaId, setAreaId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [schedule, setSchedule] = useState<Schedule>({
    kind: "once",
    due: null,
  });
  const [initializedFor, setInitializedFor] = useState<string | null>(null);

  useEffect(() => {
    if (item && initializedFor !== item.id) {
      setTitle(item.title);
      setNotes(item.notes);
      setAreaId(item.areaId);
      setPaused(item.paused);
      setSchedule(item.schedule);
      setInitializedFor(item.id);
    }
  }, [item, initializedFor]);

  const userMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of usersQuery.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [usersQuery.data]);

  if (tasksQuery.isLoading || !item) {
    return (
      <View style={[styles.center, { backgroundColor: palette.canvas }]}>
        {tasksQuery.isLoading ? (
          <ActivityIndicator color={palette.accent} />
        ) : (
          <Text style={{ color: palette.inkMuted }}>Task not found.</Text>
        )}
      </View>
    );
  }

  const handleSave = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast({ title: "Title cannot be empty.", tone: "error" });
      return;
    }
    updateTask.mutate(
      {
        taskId: item.id,
        body: {
          title: cleanTitle,
          notes,
          areaId,
          paused,
          schedule,
        },
      },
      {
        onSuccess: () => {
          showToast({ title: "Saved task" });
        },
        onError: (err) => {
          showToast({ title: getErrorMessage(err), tone: "error" });
        },
      },
    );
  };

  const handleComplete = () => {
    completeTask.mutate(item.id, {
      onSuccess: (res) => {
        showToast({
          title: `Completed "${item.title}"`,
          onUndo: () => {
            undoEvent.mutate({ taskId: item.id, eventId: res.event.id });
          },
        });
        router.back();
      },
      onError: (err) =>
        showToast({ title: getErrorMessage(err), tone: "error" }),
    });
  };

  const handleSkip = () => {
    skipTask.mutate(item.id, {
      onSuccess: (res) => {
        showToast({
          title: `Skipped "${item.title}"`,
          onUndo: () => {
            undoEvent.mutate({ taskId: item.id, eventId: res.event.id });
          },
        });
        router.back();
      },
      onError: (err) =>
        showToast({ title: getErrorMessage(err), tone: "error" }),
    });
  };

  const handleSnooze = (until: string, label: string) => {
    snoozeTask.mutate(
      { taskId: item.id, until },
      {
        onSuccess: () => {
          showToast({ title: `Snoozed until ${label}` });
          router.back();
        },
        onError: (err) =>
          showToast({ title: getErrorMessage(err), tone: "error" }),
      },
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: item.title,
          headerRight: () => (
            <Pressable
              onPress={handleSave}
              disabled={updateTask.isPending}
              hitSlop={10}
            >
              <Text style={[styles.saveHeader, { color: palette.accent }]}>
                {updateTask.isPending ? "Saving…" : "Save"}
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
        {/* Status & Quick Actions */}
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.statusReason, { color: palette.inkMuted }]}>
            {item.projection.reason}
          </Text>

          <Host
            colorScheme={palette.scheme}
            seedColor={palette.accent}
            matchContents
          >
            <Button
              label={completeTask.isPending ? "Completing…" : "Mark Done"}
              variant="filled"
              disabled={completeTask.isPending}
              onPress={handleComplete}
            />
          </Host>

          <View style={styles.actionRow}>
            <Pressable
              onPress={handleSkip}
              disabled={skipTask.isPending}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: palette.subtle,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.secondaryText, { color: palette.ink }]}>
                Skip
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleSnooze(tomorrowMorningIso(), "tomorrow")}
              disabled={snoozeTask.isPending}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: palette.subtle,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.secondaryText, { color: palette.ink }]}>
                Tomorrow
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleSnooze(nextWeekMorningIso(), "next week")}
              disabled={snoozeTask.isPending}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: palette.subtle,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text style={[styles.secondaryText, { color: palette.ink }]}>
                +1 week
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Details editor */}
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
            placeholder="Task title"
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
            placeholder="Optional notes, supplies, or instructions"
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

          <View style={styles.switchRow}>
            <Host
              colorScheme={palette.scheme}
              seedColor={palette.accent}
              matchContents
            >
              <Switch label="Paused" value={paused} onValueChange={setPaused} />
            </Host>
          </View>
        </View>

        {/* Recent history */}
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.label, { color: palette.inkMuted }]}>
            Recent history
          </Text>
          {(eventsQuery.data ?? []).length === 0 ? (
            <Text style={[styles.emptyHist, { color: palette.inkFaint }]}>
              No events yet.
            </Text>
          ) : (
            (eventsQuery.data ?? []).map((ev) => {
              const actor = ev.actorUserId
                ? (userMap.get(ev.actorUserId) ?? "Member")
                : "System";
              return (
                <View
                  key={ev.id}
                  style={[styles.histRow, { borderTopColor: palette.border }]}
                >
                  <Text
                    style={[
                      styles.histText,
                      {
                        color: ev.undoneAt ? palette.inkFaint : palette.ink,
                        textDecorationLine: ev.undoneAt
                          ? "line-through"
                          : "none",
                      },
                    ]}
                  >
                    {ev.kind} · {actor}
                  </Text>
                  <Text style={[styles.histTime, { color: palette.inkFaint }]}>
                    {formatRelativeTime(ev.occurredAt)}
                  </Text>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  saveHeader: {
    fontSize: 16,
    fontWeight: "600",
  },
  scroll: {
    padding: 18,
    paddingBottom: 40,
    gap: 16,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  statusReason: {
    fontSize: 14,
    fontWeight: "500",
  },
  actionRow: {
    flexDirection: "row",
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    borderRadius: 9,
    borderWidth: 1,
    paddingVertical: 9,
    alignItems: "center",
  },
  secondaryText: {
    fontSize: 13.5,
    fontWeight: "600",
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
    minHeight: 76,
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
  switchRow: {
    paddingTop: 4,
  },
  emptyHist: {
    fontSize: 13.5,
  },
  histRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  histText: {
    fontSize: 13.5,
  },
  histTime: {
    fontSize: 12.5,
  },
});
