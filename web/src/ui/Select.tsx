import { Check, ChevronDown } from "lucide-react";
import { Select as RadixSelect } from "radix-ui";

import { cn } from "./cn";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder = "Choose…",
  id,
  className,
  disabled,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: ReadonlyArray<SelectOption>;
  placeholder?: string;
  id?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <RadixSelect.Root
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
    >
      <RadixSelect.Trigger
        id={id}
        className={cn(
          "inline-flex h-9.5 w-full items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface px-3 text-left text-sm text-ink transition-colors hover:border-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-50",
          className,
        )}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon asChild>
          <ChevronDown className="h-4 w-4 shrink-0 text-ink-faint" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-border-strong bg-surface p-1 shadow-[var(--shadow-md)]"
        >
          <RadixSelect.Viewport className="flex flex-col gap-0.5">
            {options.map((opt) => (
              <RadixSelect.Item
                key={opt.value}
                value={opt.value}
                className="relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-lg py-1.5 pr-8 pl-2.5 text-sm text-ink outline-none data-[highlighted]:bg-subtle"
              >
                <div className="min-w-0">
                  <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
                  {opt.description && (
                    <p className="text-xs text-ink-faint">{opt.description}</p>
                  )}
                </div>
                <RadixSelect.ItemIndicator className="absolute right-2.5 inline-flex items-center text-accent">
                  <Check className="h-4 w-4" />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
