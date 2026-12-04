import {
  FilterChip,
  FlowRow,
  Host,
  Icon,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";

import { MATERIAL_ICONS } from "./icons";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Material 3 selector: uses SingleChoiceSegmentedButtonRow for 2-way switches
 * and a wrapping FlowRow of FilterChips for 3+ choices so labels never clip or overflow.
 */
export function SegmentedFilter<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      {options.length <= 2 ? (
        <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
          {options.map((opt) => (
            <SegmentedButton
              key={opt.value}
              selected={value === opt.value}
              onClick={() => onChange(opt.value)}
            >
              <SegmentedButton.Label>
                <Text maxLines={1}>{opt.label}</Text>
              </SegmentedButton.Label>
            </SegmentedButton>
          ))}
        </SingleChoiceSegmentedButtonRow>
      ) : (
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
                  <Text maxLines={1}>{opt.label}</Text>
                </FilterChip.Label>
              </FilterChip>
            );
          })}
        </FlowRow>
      )}
    </Host>
  );
}
