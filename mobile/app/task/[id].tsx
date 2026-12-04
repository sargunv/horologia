import { Host, Switch } from "@expo/ui";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  Platform,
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
  humanizeEvent,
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
import { ExpressiveLoader } from "../../src/ui/ExpressiveLoader";
import { NativeChoiceField } from "../../src/ui/NativeChoiceField";
import { TaskDetailToolbar } from "../../src/ui/TaskDetailToolbar";

const NO_AREA_VALUE = "__none__";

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

  const areaOptions = useMemo(
    () => [
      { value: NO_AREA_VALUE, label: "No area" },
      ...(areasQuery.data ?? []).map((a) => ({ value: a.id, label: a.name })),
    ],
    [areasQuery.data],
  );

  const isDirty = useMemo(() => {
    if (!item) return false;
    return (
      title.trim() !== item.title ||
      notes !== item.notes ||
      areaId !== item.areaId ||
      paused !== item.paused ||
      JSON.stringify(schedule) !== JSON.stringify(item.schedule)
    );
  }, [item, title, notes, areaId, paused, schedule]);

  const sortedEvents = useMemo(() => {
    const list = [...(eventsQuery.data ?? [])];
    list.sort((a, b) => {
      if (a.kind === "created" && b.kind !== "created") return 1;
      if (b.kind === "created" && a.kind !== "created") return -1;
      return Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
    });
    return list;
  }, [eventsQuery.data]);

  if (tasksQuery.isLoading || !item) {
    return (
      <View style={[styles.center, { backgroundColor: palette.canvas }]}>
        {tasksQuery.isLoading ? (
          <ExpressiveLoader size="large" />
        ) : (
          <Text style={{ color: palette.inkMuted }}>Task not found.</Text>
        )}
      </View>
    );
  }

  const handleSave = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast({ title: "Enter a task title.", tone: "error" });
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
        onSuccess: () => showToast({ title: "Saved changes" }),
        onError: (err) =>
          showToast({ title: getErrorMessage(err), tone: "error" }),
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

  const statusTone =
    item.projection.bucket === "overdue"
      ? palette.overdue
      : item.projection.bucket === "due_today"
        ? palette.today
        : palette.fresh;

  return (
    <View style={[styles.flex, { backgroundColor: palette.canvas }]}>
      <Stack.Screen
        options={{
          title: "Task",
          headerRight:
            Platform.OS === "android" && isDirty
              ? () => (
                  <Pressable
                    onPress={handleSave}
                    disabled={updateTask.isPending}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Save changes"
                    style={styles.headerAction}
                  >
                    <Text
                      style={[
                        styles.headerActionText,
                        { color: palette.accent },
                      ]}
                    >
                      {updateTask.isPending ? "Saving…" : "Save"}
                    </Text>
                  </Pressable>
                )
              : undefined,
        }}
      />
      {Platform.OS === "ios" && isDirty && (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            accessibilityLabel="Save changes"
            variant="done"
            disabled={updateTask.isPending}
            onPress={handleSave}
          >
            {updateTask.isPending ? "Saving…" : "Save"}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      )}

      <ScrollView
        style={styles.flex}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Platform.OS === "android" ? 24 : 112 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Status summary */}
        <View style={[styles.statusPill, { backgroundColor: palette.surface }]}>
          <View style={[styles.dot, { backgroundColor: statusTone }]} />
          <Text style={[styles.statusText, { color: statusTone }]}>
            {item.projection.reason}
          </Text>
        </View>

        {/* Details */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Details
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Task title"
              placeholderTextColor={palette.inkFaint}
              cursorColor={palette.accent}
              selectionColor={palette.accentSoft}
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
              placeholder="Notes, supplies, or instructions"
              placeholderTextColor={palette.inkFaint}
              cursorColor={palette.accent}
              selectionColor={palette.accentSoft}
              multiline
              style={[styles.notesInput, { color: palette.ink }]}
            />
          </View>
        </View>

        {/* Schedule */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            Schedule
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            <ScheduleBuilder value={schedule} onChange={setSchedule} />
          </View>
        </View>

        {/* Paused toggle */}
        <View style={[styles.group, { backgroundColor: palette.surface }]}>
          <Host
            matchContents={{ vertical: true }}
            colorScheme={palette.scheme}
            style={styles.hostStretch}
          >
            <Switch label="Paused" value={paused} onValueChange={setPaused} />
          </Host>
        </View>

        {/* Recent history */}
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionHeading, { color: palette.inkMuted }]}>
            History
          </Text>
          <View style={[styles.group, { backgroundColor: palette.surface }]}>
            {sortedEvents.length === 0 ? (
              <Text style={[styles.emptyHist, { color: palette.inkFaint }]}>
                No activity yet.
              </Text>
            ) : (
              sortedEvents.map((ev, idx) => {
                const actor = ev.actorUserId
                  ? (userMap.get(ev.actorUserId) ?? "Household member")
                  : "System";
                return (
                  <View
                    key={ev.id}
                    style={[
                      styles.histRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: palette.border,
                        paddingTop: 10,
                      },
                    ]}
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
                      {humanizeEvent(ev.kind, actor)}
                    </Text>
                    <Text
                      style={[styles.histTime, { color: palette.inkFaint }]}
                    >
                      {formatRelativeTime(ev.occurredAt)}
                    </Text>
                  </View>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>

      <TaskDetailToolbar
        completing={completeTask.isPending}
        onComplete={handleComplete}
        onSkip={handleSkip}
        onSnoozeTomorrow={() => handleSnooze(tomorrowMorningIso(), "tomorrow")}
        onSnoozeNextWeek={() => handleSnooze(nextWeekMorningIso(), "next week")}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hostStretch: { alignSelf: "stretch" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 112,
    gap: 18,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusText: {
    fontSize: 15,
    fontWeight: "600",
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
    minHeight: 68,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: "top",
  },
  emptyHist: {
    fontSize: 14,
  },
  histRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  histText: {
    fontSize: 14,
    flex: 1,
  },
  histTime: {
    fontSize: 13,
  },
  headerAction: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  headerActionText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
