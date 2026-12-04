import {
  DatePickerDialog,
  DateRangePickerDialog,
  Host,
  Icon,
  ListItem,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  clip,
  fillMaxWidth,
  Shapes,
} from "@expo/ui/jetpack-compose/modifiers";
import { useState } from "react";

import { formatPlainDate, formatUtcDateToPlain } from "../lib/dates";
import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

export interface NativeDateFieldProps {
  label: string;
  value: string;
  minDate?: string;
  onChange: (plainDate: string) => void;
}

export function NativeDateField({
  label,
  value,
  onChange,
}: NativeDateFieldProps) {
  const palette = useHorologiaTheme();
  const [open, setOpen] = useState(false);

  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <ListItem
        colors={{ containerColor: palette.subtle }}
        modifiers={[
          fillMaxWidth(),
          clip(Shapes.RoundedCorner(12)),
          clickable(() => setOpen(true)),
        ]}
      >
        <ListItem.LeadingContent>
          <Icon
            source={MATERIAL_ICONS.calendarToday}
            size={20}
            tint={palette.accent}
          />
        </ListItem.LeadingContent>
        <ListItem.HeadlineContent>
          <Text color={palette.ink}>{label}</Text>
        </ListItem.HeadlineContent>
        <ListItem.TrailingContent>
          <Text color={palette.accent} style={{ fontWeight: "600" }}>
            {formatPlainDate(value)}
          </Text>
        </ListItem.TrailingContent>
      </ListItem>

      {open && (
        <DatePickerDialog
          initialDate={`${value}T00:00:00.000Z`}
          onDateSelected={(date) => {
            onChange(formatUtcDateToPlain(date));
            setOpen(false);
          }}
          onDismissRequest={() => setOpen(false)}
        />
      )}
    </Host>
  );
}

export interface NativeDateRangeFieldProps {
  startDate: string;
  endDate: string;
  onChange: (range: { startDate: string; endDate: string }) => void;
}

export function NativeDateRangeField({
  startDate,
  endDate,
  onChange,
}: NativeDateRangeFieldProps) {
  const palette = useHorologiaTheme();
  const [open, setOpen] = useState(false);

  return (
    <Host
      matchContents={{ vertical: true }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <ListItem
        colors={{ containerColor: palette.subtle }}
        modifiers={[
          fillMaxWidth(),
          clip(Shapes.RoundedCorner(12)),
          clickable(() => setOpen(true)),
        ]}
      >
        <ListItem.LeadingContent>
          <Icon
            source={MATERIAL_ICONS.calendarToday}
            size={20}
            tint={palette.accent}
          />
        </ListItem.LeadingContent>
        <ListItem.HeadlineContent>
          <Text color={palette.ink}>Dates</Text>
        </ListItem.HeadlineContent>
        <ListItem.SupportingContent>
          <Text color={palette.inkMuted}>
            {formatPlainDate(startDate)} – {formatPlainDate(endDate)}
          </Text>
        </ListItem.SupportingContent>
        <ListItem.TrailingContent>
          <Text color={palette.accent} style={{ fontWeight: "600" }}>
            Change
          </Text>
        </ListItem.TrailingContent>
      </ListItem>

      {open && (
        <DateRangePickerDialog
          initialStartDate={`${startDate}T00:00:00.000Z`}
          initialEndDate={`${endDate}T00:00:00.000Z`}
          onDateRangeSelected={(range) => {
            if (range.start && range.end) {
              onChange({
                startDate: formatUtcDateToPlain(range.start),
                endDate: formatUtcDateToPlain(range.end),
              });
            }
            setOpen(false);
          }}
          onDismissRequest={() => setOpen(false)}
        />
      )}
    </Host>
  );
}
