import {
  FilledIconToggleButton,
  Host,
  Row,
  Text,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth, weight } from "@expo/ui/jetpack-compose/modifiers";

import type { Weekday } from "../lib/api";
import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";

const DAYS: ReadonlyArray<{ key: Weekday; short: string }> = [
  { key: "mon", short: "M" },
  { key: "tue", short: "T" },
  { key: "wed", short: "W" },
  { key: "thu", short: "T" },
  { key: "fri", short: "F" },
  { key: "sat", short: "S" },
  { key: "sun", short: "S" },
];

/**
 * Compact 7-day toggle row using Material 3 ToggleButtons (avoids the 18dp checkmark
 * crowding inside a 7-segment MultiChoiceSegmentedButtonRow).
 */
export function WeekdayRow({
  selected,
  onChange,
}: {
  selected: Weekday[];
  onChange: (next: Weekday[]) => void;
}) {
  const palette = useHorologiaTheme();
  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <Row horizontalArrangement={{ spacedBy: 4 }} modifiers={[fillMaxWidth()]}>
        {DAYS.map(({ key, short }) => {
          const isOn = selected.includes(key);
          return (
            <FilledIconToggleButton
              key={key}
              checked={isOn}
              onCheckedChange={(checked) => {
                if (checked) {
                  onChange(
                    selected.includes(key) ? selected : [...selected, key],
                  );
                } else {
                  const filtered = selected.filter((d) => d !== key);
                  onChange(filtered.length > 0 ? filtered : [key]);
                }
              }}
              colors={{
                containerColor: palette.subtle,
                contentColor: palette.inkMuted,
                checkedContainerColor: palette.accent,
                checkedContentColor: palette.accentInk,
              }}
              modifiers={[weight(1)]}
            >
              <Text maxLines={1} style={{ fontSize: 13, fontWeight: "600" }}>
                {short}
              </Text>
            </FilledIconToggleButton>
          );
        })}
      </Row>
    </Host>
  );
}
