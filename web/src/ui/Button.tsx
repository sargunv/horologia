import type { ButtonHTMLAttributes } from "react";

import { cn } from "./cn";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "danger"
  | "soft";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-ink hover:bg-accent-hover shadow-[var(--shadow-sm)] border border-transparent",
  secondary:
    "bg-surface text-ink border border-border-strong hover:bg-subtle shadow-[var(--shadow-sm)]",
  soft: "bg-subtle text-ink border border-transparent hover:bg-hover",
  ghost:
    "bg-transparent text-ink-muted border border-transparent hover:bg-hover hover:text-ink",
  danger:
    "bg-terracotta-soft text-terracotta border border-terracotta/25 hover:bg-terracotta hover:text-white",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs rounded-lg gap-1.5",
  md: "h-9.5 px-3.5 text-sm rounded-xl gap-2",
  lg: "h-11 px-5 text-sm rounded-xl gap-2",
  icon: "h-8.5 w-8.5 p-0 rounded-lg justify-center",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
}
