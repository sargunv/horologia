import {
  Button,
  FilledTonalButton,
  Host,
  OutlinedButton,
  Text,
  TextButton,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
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
}: NativeButtonProps) {
  const palette = useHorologiaTheme();
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      {variant === "filled" ? (
        <Button
          enabled={!disabled}
          onClick={onPress}
          modifiers={[fillMaxWidth()]}
        >
          <Text>{label}</Text>
        </Button>
      ) : variant === "tonal" ? (
        <FilledTonalButton
          enabled={!disabled}
          onClick={onPress}
          modifiers={[fillMaxWidth()]}
        >
          <Text>{label}</Text>
        </FilledTonalButton>
      ) : variant === "outlined" ? (
        <OutlinedButton
          enabled={!disabled}
          onClick={onPress}
          modifiers={[fillMaxWidth()]}
        >
          <Text>{label}</Text>
        </OutlinedButton>
      ) : variant === "destructive" ? (
        <FilledTonalButton
          enabled={!disabled}
          onClick={onPress}
          colors={{
            containerColor: palette.terracottaSoft,
            contentColor: palette.terracotta,
          }}
          modifiers={[fillMaxWidth()]}
        >
          <Text>{label}</Text>
        </FilledTonalButton>
      ) : (
        <TextButton enabled={!disabled} onClick={onPress}>
          <Text>{label}</Text>
        </TextButton>
      )}
    </Host>
  );
}
