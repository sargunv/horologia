import {
  DropdownMenu,
  DropdownMenuItem,
  HorizontalFloatingToolbar,
  Host,
  Icon,
  IconButton,
  Text,
} from "@expo/ui/jetpack-compose";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

export interface TaskDetailToolbarProps {
  completing: boolean;
  onComplete: () => void;
  onSkip: () => void;
  onSnoozeTomorrow: () => void;
  onSnoozeNextWeek: () => void;
}

/**
 * Material 3 Expressive HorizontalFloatingToolbar in a docked bottom container
 * so task details and schedule previews are never obscured at any scroll position.
 */
export function TaskDetailToolbar({
  completing,
  onComplete,
  onSkip,
  onSnoozeTomorrow,
  onSnoozeNextWeek,
}: TaskDetailToolbarProps) {
  const palette = useHorologiaTheme();
  const insets = useSafeAreaInsets();
  const [snoozeOpen, setSnoozeOpen] = useState(false);

  return (
    <View
      style={[
        styles.dock,
        {
          backgroundColor: palette.canvas,
          borderTopColor: palette.border,
          paddingBottom: Math.max(insets.bottom, 12),
        },
      ]}
    >
      <Host matchContents>
        <HorizontalFloatingToolbar
          variant="standard"
          colors={{
            fabContainerColor: palette.accent,
            fabContentColor: palette.accentInk,
          }}
        >
          <IconButton onClick={onSkip}>
            <Icon
              source={MATERIAL_ICONS.skipNext}
              size={22}
              contentDescription="Skip task"
            />
          </IconButton>

          <DropdownMenu
            expanded={snoozeOpen}
            onDismissRequest={() => setSnoozeOpen(false)}
          >
            <DropdownMenu.Trigger>
              <IconButton onClick={() => setSnoozeOpen(true)}>
                <Icon
                  source={MATERIAL_ICONS.schedule}
                  size={22}
                  contentDescription="Snooze task"
                />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Items>
              <DropdownMenuItem
                onClick={() => {
                  setSnoozeOpen(false);
                  onSnoozeTomorrow();
                }}
              >
                <DropdownMenuItem.LeadingIcon>
                  <Icon source={MATERIAL_ICONS.schedule} size={18} />
                </DropdownMenuItem.LeadingIcon>
                <DropdownMenuItem.Text>
                  <Text>Until tomorrow</Text>
                </DropdownMenuItem.Text>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  setSnoozeOpen(false);
                  onSnoozeNextWeek();
                }}
              >
                <DropdownMenuItem.LeadingIcon>
                  <Icon source={MATERIAL_ICONS.calendarToday} size={18} />
                </DropdownMenuItem.LeadingIcon>
                <DropdownMenuItem.Text>
                  <Text>Next week</Text>
                </DropdownMenuItem.Text>
              </DropdownMenuItem>
            </DropdownMenu.Items>
          </DropdownMenu>

          <HorizontalFloatingToolbar.FloatingActionButton
            onPress={completing ? undefined : onComplete}
          >
            <Icon
              source={MATERIAL_ICONS.check}
              size={24}
              contentDescription="Complete task"
            />
          </HorizontalFloatingToolbar.FloatingActionButton>
        </HorizontalFloatingToolbar>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    alignItems: "center",
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
