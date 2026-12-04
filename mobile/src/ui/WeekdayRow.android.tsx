import {
  FilledIconToggleButton,
  Host,
  Row,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxWidth,
  padding,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";

import type { Weekday } from "../lib/api";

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
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Row
        horizontalArrangement={{ spacedBy: 4 }}
        modifiers={[fillMaxWidth(), padding(0, 2, 0, 2)]}
      >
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
