import { Host, HStack, Picker, Spacer, Text } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  pickerStyle,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { useHorologiaTheme } from "../lib/theme";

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
      <HStack alignment="center" spacing={12}>
        <Text
          modifiers={[
            font({ textStyle: "body" }),
            foregroundStyle({ type: "hierarchical", style: "secondary" }),
          ]}
        >
          {label}
        </Text>
        <Spacer />
        <Picker<T>
          label={label}
          selection={value}
          onSelectionChange={onChange}
          modifiers={[pickerStyle("menu"), tint(palette.accent)]}
        >
          {options.map((opt) => (
            <Text key={opt.value} modifiers={[tag(opt.value)]}>
              {opt.label}
            </Text>
          ))}
        </Picker>
      </HStack>
    </Host>
  );
}
