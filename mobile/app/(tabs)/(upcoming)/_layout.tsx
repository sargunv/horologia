import { Stack } from "expo-router";
import { Platform } from "react-native";

import { useHorologiaTheme } from "../../../src/lib/theme";

export default function UpcomingStackLayout() {
  const palette = useHorologiaTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: palette.accent,
        headerLargeTitle: Platform.OS === "ios",
        headerTransparent: Platform.OS === "ios",
        headerLargeTitleShadowVisible: false,
        headerStyle:
          Platform.OS === "ios"
            ? undefined
            : { backgroundColor: palette.canvas },
        contentStyle: { backgroundColor: palette.canvas },
      }}
    />
  );
}
