import { Stack } from "expo-router";
import { Platform } from "react-native";

import { useHorologiaTheme } from "../../../src/lib/theme";

export default function StewardStackLayout() {
  const palette = useHorologiaTheme();
  return (
    <Stack
      screenOptions={{
        headerTintColor: Platform.OS === "android" ? palette.ink : undefined,
        headerLargeTitle: false,
        headerShadowVisible: Platform.OS === "ios",
        headerStyle:
          Platform.OS === "ios"
            ? undefined
            : { backgroundColor: palette.canvas },
        contentStyle: { backgroundColor: palette.canvas },
      }}
    />
  );
}
