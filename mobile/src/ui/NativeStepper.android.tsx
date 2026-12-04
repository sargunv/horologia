import {
  FilledTonalIconButton,
  Host,
  Icon,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, weight } from "@expo/ui/jetpack-compose/modifiers";

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

export interface NativeStepperProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
}

export function NativeStepper({
  label,
  value,
  min = 1,
  max = 365,
  onChange,
}: NativeStepperProps) {
  const palette = useHorologiaTheme();
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <Row
        verticalAlignment="center"
        horizontalArrangement={{ spacedBy: 10 }}
        modifiers={[fillMaxWidth()]}
      >
        <Text color={palette.ink} style={{ fontSize: 15, fontWeight: "500" }}>
          {label}
        </Text>
        <Spacer modifiers={[weight(1)]} />
        <FilledTonalIconButton
          enabled={value > min}
          onClick={() => onChange(Math.max(min, value - 1))}
        >
          <Icon source={MATERIAL_ICONS.remove} size={18} />
        </FilledTonalIconButton>
        <Text
          color={palette.ink}
          style={{ fontSize: 16, fontWeight: "600", textAlign: "center" }}
        >
          {String(value)}
        </Text>
        <FilledTonalIconButton
          enabled={value < max}
          onClick={() => onChange(Math.min(max, value + 1))}
        >
          <Icon source={MATERIAL_ICONS.add} size={18} />
        </FilledTonalIconButton>
      </Row>
    </Host>
  );
}
