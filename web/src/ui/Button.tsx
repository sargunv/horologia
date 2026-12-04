import { forwardRef, type ButtonHTMLAttributes } from "react";

import { cn } from "./cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "soft";
export type ButtonSize = "xs" | "sm" | "md" | "icon" | "icon-sm";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-ink hover:bg-accent-hover border border-transparent",
  secondary: "bg-surface text-ink border border-border-strong hover:bg-subtle",
  soft: "bg-subtle text-ink border border-transparent hover:bg-hover",
  ghost:
    "bg-transparent text-ink-muted border border-transparent hover:bg-hover hover:text-ink",
  danger:
    "bg-transparent text-terracotta border border-terracotta/30 hover:bg-terracotta-soft",
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: "h-6 px-2 text-xs rounded-md gap-1",
  sm: "h-7 px-2.5 text-[13px] rounded-md gap-1.5",
  md: "h-8 px-3 text-sm rounded-md gap-1.5",
  icon: "h-8 w-8 p-0 rounded-md",
  "icon-sm": "h-7 w-7 p-0 rounded-md",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "md",
      className,
      type = "button",
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-colors duration-100 disabled:pointer-events-none disabled:opacity-45",
          variantClasses[variant],
          sizeClasses[size],
          className,
        )}
        {...props}
      />
    );
  },
);

/** A short keyboard hint, e.g. `⌘S`, shown inside toolbar buttons. */
export function Kbd({ children }: { children: string }) {
  return (
    <kbd className="hidden rounded border border-border px-1 font-mono text-[10px] leading-4 text-ink-faint lg:inline">
      {children}
    </kbd>
  );
}
