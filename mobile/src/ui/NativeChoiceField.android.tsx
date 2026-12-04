import {
  Column,
  FilterChip,
  FlowRow,
  Host,
  Icon,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";

import { useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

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
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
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
          {options.map((opt) => {
            const isSelected = value === opt.value;
            return (
              <FilterChip
                key={opt.value}
                selected={isSelected}
                onClick={() => onChange(opt.value)}
              >
                {isSelected && (
                  <FilterChip.LeadingIcon>
                    <Icon source={MATERIAL_ICONS.check} size={16} />
                  </FilterChip.LeadingIcon>
                )}
                <FilterChip.Label>
                  <Text>{opt.label}</Text>
                </FilterChip.Label>
              </FilterChip>
            );
          })}
        </FlowRow>
      </Column>
    </Host>
  );
}
