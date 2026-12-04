import type { HTMLAttributes } from "react";

import { cn } from "./cn";

export type BadgeTone =
  | "neutral"
  | "accent"
  | "sage"
  | "ochre"
  | "terracotta"
  | "stone";

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-subtle text-ink-muted border-border",
  accent: "bg-accent-soft text-accent border-accent/20",
  sage: "bg-sage-soft text-sage border-sage/20",
  ochre: "bg-ochre-soft text-ochre border-ochre/25",
  terracotta: "bg-terracotta-soft text-terracotta border-terracotta/25",
  stone: "bg-stone-soft text-stone border-border",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = "neutral", className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium leading-tight",
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}
