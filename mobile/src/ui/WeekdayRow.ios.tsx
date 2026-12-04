import { Button, Host, HStack, Spacer, Text } from "@expo/ui/swift-ui";
import {
  buttonBorderShape,
  buttonStyle,
  font,
  frame,
} from "@expo/ui/swift-ui/modifiers";
import { Fragment } from "react";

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
      <HStack alignment="center" spacing={0}>
        {DAYS.map(({ key, short }, idx) => {
          const isOn = selected.includes(key);
          return (
            <Fragment key={key}>
              {idx > 0 && <Spacer />}
              <Button
                onPress={() => {
                  if (isOn) {
                    const filtered = selected.filter((d) => d !== key);
                    onChange(filtered.length > 0 ? filtered : [key]);
                  } else {
                    onChange([...selected, key]);
                  }
                }}
                modifiers={[
                  buttonStyle(isOn ? "borderedProminent" : "bordered"),
                  buttonBorderShape("circle"),
                ]}
              >
                <Text
                  modifiers={[
                    font({ size: 14, weight: isOn ? "semibold" : "medium" }),
                    frame({ width: 22, height: 22, alignment: "center" }),
                  ]}
                >
                  {short}
                </Text>
              </Button>
            </Fragment>
          );
        })}
      </HStack>
    </Host>
  );
}
