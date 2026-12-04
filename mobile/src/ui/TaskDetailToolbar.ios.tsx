import { Stack } from "expo-router";

export interface TaskDetailToolbarProps {
  completing: boolean;
  onComplete: () => void;
  onSkip: () => void;
  onSnoozeTomorrow: () => void;
  onSnoozeNextWeek: () => void;
}

/** Native iOS 26 bottom Stack.Toolbar with prominent Done, Skip, and Snooze menu. */
export function TaskDetailToolbar({
  completing,
  onComplete,
  onSkip,
  onSnoozeTomorrow,
  onSnoozeNextWeek,
}: TaskDetailToolbarProps) {
  return (
    <Stack.Toolbar placement="bottom">
      <Stack.Toolbar.Button
        icon="forward.end"
        accessibilityLabel="Skip task"
        onPress={onSkip}
      >
        Skip
      </Stack.Toolbar.Button>
      <Stack.Toolbar.Menu icon="clock" title="Snooze">
        <Stack.Toolbar.MenuAction icon="sunrise" onPress={onSnoozeTomorrow}>
          Until tomorrow
        </Stack.Toolbar.MenuAction>
        <Stack.Toolbar.MenuAction
          icon="calendar.badge.clock"
          onPress={onSnoozeNextWeek}
        >
          Next week
        </Stack.Toolbar.MenuAction>
      </Stack.Toolbar.Menu>
      <Stack.Toolbar.Spacer />
      <Stack.Toolbar.Button
        variant="prominent"
        disabled={completing}
        onPress={onComplete}
      >
        {completing ? "Completing…" : "Done"}
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}
