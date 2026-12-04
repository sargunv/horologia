import { Host, Picker, Text } from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";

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
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Picker<T>
        selection={value}
        onSelectionChange={onChange}
        modifiers={[pickerStyle("segmented")]}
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
