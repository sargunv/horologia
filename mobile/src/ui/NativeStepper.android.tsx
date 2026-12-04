import {
  FilledTonalIconButton,
  Host,
  Icon,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  size,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";

import { useHorologiaTheme } from "../lib/theme";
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
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Row
        verticalAlignment="center"
        horizontalArrangement={{ spacedBy: 8 }}
        modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}
      >
        <Text color={palette.ink} style={{ fontSize: 15, fontWeight: "500" }}>
          {label}
        </Text>
        <Spacer modifiers={[weight(1)]} />
        <FilledTonalIconButton
          enabled={value > min}
          onClick={() => onChange(Math.max(min, value - 1))}
          modifiers={[size(40, 40)]}
        >
          <Icon
            source={MATERIAL_ICONS.remove}
            size={18}
            contentDescription="Decrease"
          />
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
          modifiers={[size(40, 40)]}
        >
          <Icon
            source={MATERIAL_ICONS.add}
            size={18}
            contentDescription="Increase"
          />
        </FilledTonalIconButton>
      </Row>
    </Host>
  );
}
