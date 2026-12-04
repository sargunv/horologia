import { ActivityIndicator } from "react-native";

import { useHorologiaTheme } from "../lib/theme";

export function ExpressiveLoader({
  size = "large",
}: {
  size?: "small" | "large";
}) {
  const palette = useHorologiaTheme();
  return <ActivityIndicator size={size} color={palette.accent} />;
}
