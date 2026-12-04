import { Host, Stepper } from "@expo/ui/swift-ui";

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
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
      <Stepper
        label={label}
        value={value}
        min={min}
        max={max}
        onValueChange={onChange}
      />
    </Host>
  );
}
