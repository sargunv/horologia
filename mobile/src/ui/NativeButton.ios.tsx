import { Button, Host, Label, Text } from "@expo/ui/swift-ui";
import {
  buttonStyle,
  controlSize,
  disabled as disabledMod,
  frame,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { useHorologiaTheme } from "../lib/theme";
import type { SFSymbolName } from "./icons";

export type NativeButtonVariant =
  | "filled"
  | "tonal"
  | "outlined"
  | "text"
  | "destructive";

export interface NativeButtonProps {
  label: string;
  onPress: () => void;
  variant?: NativeButtonVariant;
  disabled?: boolean;
  systemImage?: SFSymbolName;
  size?: "regular" | "large";
}

export function NativeButton({
  label,
  onPress,
  variant = "filled",
  disabled = false,
  systemImage,
  size = "large",
}: NativeButtonProps) {
  const palette = useHorologiaTheme();
  const swStyle =
    variant === "filled"
      ? "glassProminent"
      : variant === "tonal" || variant === "outlined"
        ? "bordered"
        : "plain";

  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <Button
        role={variant === "destructive" ? "destructive" : undefined}
        onPress={onPress}
        modifiers={[
          buttonStyle(swStyle),
          controlSize(size),
          tint(variant === "destructive" ? palette.terracotta : palette.accent),
          disabledMod(disabled),
        ]}
      >
        {systemImage ? (
          <Label
            title={label}
            systemImage={systemImage}
            modifiers={[frame({ maxWidth: Infinity })]}
          />
        ) : (
          <Text modifiers={[frame({ maxWidth: Infinity })]}>{label}</Text>
        )}
      </Button>
    </Host>
  );
}
