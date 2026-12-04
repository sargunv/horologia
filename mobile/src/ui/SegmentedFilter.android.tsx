import {
  FilterChip,
  FlowRow,
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Material 3 selector: uses SingleChoiceSegmentedButtonRow for 2-way switches
 * and compact FilterChips in a FlowRow for 3+ choices so all labels fit cleanly
 * without truncating or wrapping a lone chip onto a second row.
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
          horizontalArrangement={{ spacedBy: 6 }}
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
                <Text maxLines={1}>{opt.label}</Text>
              </FilterChip.Label>
            </FilterChip>
          ))}
        </FlowRow>
      )}
    </Host>
  );
}
