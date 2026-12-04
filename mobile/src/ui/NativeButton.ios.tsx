import { Button, Host, Label, Text } from "@expo/ui/swift-ui";
import {
  buttonStyle,
  controlSize,
  disabled as disabledMod,
  foregroundStyle,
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
  const isDestructive = variant === "destructive";
  const swStyle =
    variant === "filled"
      ? "glassProminent"
      : variant === "tonal" || variant === "outlined" || isDestructive
        ? "bordered"
        : "plain";

  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Button
        role={isDestructive ? "destructive" : undefined}
        onPress={onPress}
        modifiers={[
          buttonStyle(swStyle),
          controlSize(size),
          disabledMod(disabled),
          ...(isDestructive
            ? [tint(palette.overdue), foregroundStyle(palette.overdue)]
            : []),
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
