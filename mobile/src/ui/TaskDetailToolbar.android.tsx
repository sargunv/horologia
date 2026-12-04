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

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

export interface TaskDetailToolbarProps {
  completing: boolean;
  onComplete: () => void;
  onSkip: () => void;
  onSnoozeTomorrow: () => void;
  onSnoozeNextWeek: () => void;
}

/** Material 3 Expressive vibrant HorizontalFloatingToolbar with Snooze menu and Done FAB. */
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
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: Math.max(insets.bottom, 16) }]}
    >
      <Host
        matchContents
        colorScheme={palette.scheme}
        seedColor={palette.accent}
        colorOverrides={composeColorOverrides(palette)}
      >
        <HorizontalFloatingToolbar variant="vibrant">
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
              contentDescription="Mark done"
            />
          </HorizontalFloatingToolbar.FloatingActionButton>
        </HorizontalFloatingToolbar>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 40,
  },
});
