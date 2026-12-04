import { Stack } from "expo-router";

export interface TaskDetailToolbarProps {
  completing: boolean;
  onComplete: () => void;
  onSkip: () => void;
  onSnoozeTomorrow: () => void;
  onSnoozeNextWeek: () => void;
}

/** Native iOS bottom Stack.Toolbar with prominent Complete, Skip, and Snooze menu. */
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
      <Stack.Toolbar.Menu icon="moon.zzz" title="Snooze">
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
        icon="checkmark"
        variant="prominent"
        disabled={completing}
        onPress={onComplete}
      >
        {completing ? "Completing…" : "Complete"}
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  );
}
