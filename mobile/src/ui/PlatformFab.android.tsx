import {
  ExtendedFloatingActionButton,
  FloatingActionButton,
  Host,
  Icon,
  Text,
} from "@expo/ui/jetpack-compose";
import { StyleSheet, View } from "react-native";

import { MATERIAL_ICONS } from "./icons";

export interface PlatformFabProps {
  label?: string;
  expanded?: boolean;
  onPress: () => void;
}

export function PlatformFab({
  label,
  expanded = true,
  onPress,
}: PlatformFabProps) {
  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      <Host matchContents>
        {label ? (
          <ExtendedFloatingActionButton expanded={expanded} onClick={onPress}>
            <ExtendedFloatingActionButton.Icon>
              <Icon
                source={MATERIAL_ICONS.add}
                size={22}
                contentDescription={label}
              />
            </ExtendedFloatingActionButton.Icon>
            <ExtendedFloatingActionButton.Text>
              <Text>{label}</Text>
            </ExtendedFloatingActionButton.Text>
          </ExtendedFloatingActionButton>
        ) : (
          <FloatingActionButton onClick={onPress}>
            <FloatingActionButton.Icon>
              <Icon
                source={MATERIAL_ICONS.add}
                size={24}
                contentDescription="New task"
              />
            </FloatingActionButton.Icon>
          </FloatingActionButton>
        )}
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    right: 16,
    bottom: 16,
    zIndex: 40,
  },
});
