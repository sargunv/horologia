import { Host, Stepper } from "@expo/ui/swift-ui";
import { tint } from "@expo/ui/swift-ui/modifiers";

import { useHorologiaTheme } from "../lib/theme";

export interface NativeStepperProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  onChange: (next: number) => void;
}

export function NativeStepper({
  label,
  value,
  min = 1,
  max = 365,
  onChange,
}: NativeStepperProps) {
  const palette = useHorologiaTheme();
  return (
    <Host matchContents={{ vertical: true }} colorScheme={palette.scheme}>
      <Stepper
        label={label}
        value={value}
        min={min}
        max={max}
        onValueChange={onChange}
        modifiers={[tint(palette.accent)]}
      />
    </Host>
  );
}
