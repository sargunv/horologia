import type { ReactNode } from "react";

import { cn } from "./cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

/**
 * A compact segmented control: hairline frame, the active segment raised
 * onto the surface colour.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  size = "sm",
  fullWidth = false,
  className,
}: {
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  ariaLabel: string;
  size?: "xs" | "sm";
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md border border-border bg-subtle p-0.5",
        fullWidth && "flex w-full",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-[4px] font-medium whitespace-nowrap transition-colors",
              fullWidth && "flex-1",
              size === "xs" ? "h-5 px-1.5 text-[11px]" : "h-6 px-2 text-xs",
              active
                ? "bg-surface text-ink shadow-[0_0_0_1px_var(--border)]"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
