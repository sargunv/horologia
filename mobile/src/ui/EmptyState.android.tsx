import {
  Box,
  Column,
  FilledTonalButton,
  Host,
  Icon,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clip,
  fillMaxSize,
  padding,
  Shapes,
  size,
} from "@expo/ui/jetpack-compose/modifiers";

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
import {
  MATERIAL_ICONS,
  type MaterialIconKey,
  type SFSymbolName,
} from "./icons";

export interface EmptyStateProps {
  title: string;
  description: string;
  systemImage: SFSymbolName;
  androidIcon?: MaterialIconKey;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  title,
  description,
  androidIcon = "checkCircle",
  actionLabel,
  onAction,
}: EmptyStateProps) {
  const palette = useHorologiaTheme();
  return (
    <Host
      style={{ flex: 1 }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <Column
        horizontalAlignment="center"
        verticalArrangement="center"
        modifiers={[fillMaxSize(), padding(28, 32, 28, 32)]}
      >
        <Box
          contentAlignment="center"
          modifiers={[
            size(68, 68),
            clip(Shapes.Material.SoftBurst),
            background(palette.accentSoft),
          ]}
        >
          <Icon
            source={MATERIAL_ICONS[androidIcon]}
            size={30}
            tint={palette.accent}
          />
        </Box>
        <Text
          color={palette.ink}
          style={{
            fontSize: 19,
            fontWeight: "600",
            textAlign: "center",
          }}
          modifiers={[padding(0, 16, 0, 6)]}
        >
          {title}
        </Text>
        <Text
          color={palette.inkMuted}
          style={{
            fontSize: 14,
            textAlign: "center",
          }}
        >
          {description}
        </Text>
        {actionLabel && onAction && (
          <Box modifiers={[padding(0, 16, 0, 0)]}>
            <FilledTonalButton onClick={onAction}>
              <Text>{actionLabel}</Text>
            </FilledTonalButton>
          </Box>
        )}
      </Column>
    </Host>
  );
}
