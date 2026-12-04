import { Host, LoadingIndicator } from "@expo/ui/jetpack-compose";
import { size as sizeMod } from "@expo/ui/jetpack-compose/modifiers";

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";

export function ExpressiveLoader({
  size = "large",
}: {
  size?: "small" | "large";
}) {
  const palette = useHorologiaTheme();
  const dp = size === "small" ? 24 : 44;
  return (
    <Host
      matchContents
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <LoadingIndicator color={palette.accent} modifiers={[sizeMod(dp, dp)]} />
    </Host>
  );
}
