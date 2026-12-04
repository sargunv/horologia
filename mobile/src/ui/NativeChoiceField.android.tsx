import {
  Column,
  FilterChip,
  FlowRow,
  Host,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";

import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

export function NativeChoiceField<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<ChoiceOption<T>>;
  value: T;
  onChange: (next: T) => void;
}) {
  const palette = useHorologiaTheme();
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <Column
        verticalArrangement={{ spacedBy: 6 }}
        modifiers={[fillMaxWidth()]}
      >
        <Text
          color={palette.inkMuted}
          style={{ fontSize: 13, fontWeight: "500" }}
        >
          {label}
        </Text>
        <FlowRow
          horizontalArrangement={{ spacedBy: 8 }}
          verticalArrangement={{ spacedBy: 4 }}
          modifiers={[fillMaxWidth()]}
        >
          {options.map((opt) => (
            <FilterChip
              key={opt.value}
              selected={value === opt.value}
              onClick={() => onChange(opt.value)}
            >
              <FilterChip.Label>
                <Text>{opt.label}</Text>
              </FilterChip.Label>
            </FilterChip>
          ))}
        </FlowRow>
      </Column>
    </Host>
  );
}
