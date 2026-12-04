import { Host, HStack, Toggle } from "@expo/ui/swift-ui";
import {
  buttonBorderShape,
  tint,
  toggleStyle,
} from "@expo/ui/swift-ui/modifiers";

import type { Weekday } from "../lib/api";
import { useHorologiaTheme } from "../lib/theme";

const DAYS: ReadonlyArray<{ key: Weekday; short: string }> = [
  { key: "mon", short: "M" },
  { key: "tue", short: "T" },
  { key: "wed", short: "W" },
  { key: "thu", short: "T" },
  { key: "fri", short: "F" },
  { key: "sat", short: "S" },
  { key: "sun", short: "S" },
];

export function WeekdayRow({
  selected,
  onChange,
}: {
  selected: Weekday[];
  onChange: (next: Weekday[]) => void;
}) {
  const palette = useHorologiaTheme();
  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <HStack alignment="center" spacing={6}>
        {DAYS.map(({ key, short }) => {
          const isOn = selected.includes(key);
          return (
            <Toggle
              key={key}
              label={short}
              isOn={isOn}
              onIsOnChange={(nextOn) => {
                if (nextOn) {
                  onChange(
                    selected.includes(key) ? selected : [...selected, key],
                  );
                } else {
                  const filtered = selected.filter((d) => d !== key);
                  onChange(filtered.length > 0 ? filtered : [key]);
                }
              }}
              modifiers={[
                toggleStyle("button"),
                buttonBorderShape("circle"),
                tint(palette.accent),
              ]}
            />
          );
        })}
      </HStack>
    </Host>
  );
}
