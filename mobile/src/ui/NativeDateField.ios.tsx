import { DatePicker, Host, VStack } from "@expo/ui/swift-ui";
import { datePickerStyle, tint } from "@expo/ui/swift-ui/modifiers";

import { formatDateToPlain, parsePlainDate } from "../lib/dates";
import { useHorologiaTheme } from "../lib/theme";

export interface NativeDateFieldProps {
  label: string;
  value: string;
  minDate?: string;
  onChange: (plainDate: string) => void;
}

export function NativeDateField({
  label,
  value,
  minDate,
  onChange,
}: NativeDateFieldProps) {
  const palette = useHorologiaTheme();
  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <DatePicker
        title={label}
        selection={parsePlainDate(value)}
        range={minDate ? { start: parsePlainDate(minDate) } : undefined}
        displayedComponents={["date"]}
        onDateChange={(date) => onChange(formatDateToPlain(date))}
        modifiers={[datePickerStyle("compact"), tint(palette.accent)]}
      />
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
  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <VStack spacing={10}>
        <DatePicker
          title="Starts"
          selection={parsePlainDate(startDate)}
          displayedComponents={["date"]}
          onDateChange={(date) => {
            const nextStart = formatDateToPlain(date);
            onChange({
              startDate: nextStart,
              endDate: endDate < nextStart ? nextStart : endDate,
            });
          }}
          modifiers={[datePickerStyle("compact"), tint(palette.accent)]}
        />
        <DatePicker
          title="Ends"
          selection={parsePlainDate(endDate)}
          range={{ start: parsePlainDate(startDate) }}
          displayedComponents={["date"]}
          onDateChange={(date) => {
            onChange({ startDate, endDate: formatDateToPlain(date) });
          }}
          modifiers={[datePickerStyle("compact"), tint(palette.accent)]}
        />
      </VStack>
    </Host>
  );
}
