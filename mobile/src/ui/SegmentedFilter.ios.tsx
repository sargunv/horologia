import { Host, Picker, Text } from "@expo/ui/swift-ui";
import { pickerStyle, tag, tint } from "@expo/ui/swift-ui/modifiers";

import { useHorologiaTheme } from "../lib/theme";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedFilter<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
}) {
  const palette = useHorologiaTheme();
  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <Picker<T>
        selection={value}
        onSelectionChange={onChange}
        modifiers={[pickerStyle("segmented"), tint(palette.accent)]}
      >
        {options.map((opt) => (
          <Text key={opt.value} modifiers={[tag(opt.value)]}>
            {opt.label}
          </Text>
        ))}
      </Picker>
    </Host>
  );
}
