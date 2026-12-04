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
  neutral: "bg-subtle text-ink-muted",
  accent: "bg-accent-soft text-accent",
  sage: "bg-sage-soft text-sage",
  ochre: "bg-ochre-soft text-ochre",
  terracotta: "bg-terracotta-soft text-terracotta",
  stone: "bg-stone-soft text-stone",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ tone = "neutral", className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[11px] font-medium leading-none",
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}
