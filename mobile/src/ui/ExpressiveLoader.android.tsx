import { Host, LoadingIndicator } from "@expo/ui/jetpack-compose";
import { size as sizeMod } from "@expo/ui/jetpack-compose/modifiers";

export function ExpressiveLoader({
  size = "large",
}: {
  size?: "small" | "large";
}) {
  const dp = size === "small" ? 24 : 44;
  return (
    <Host matchContents>
      <LoadingIndicator modifiers={[sizeMod(dp, dp)]} />
    </Host>
  );
}
