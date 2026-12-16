import type { ComponentProps } from "react";

import { cn } from "./cn";

export type AvatarSize = "xs" | "sm" | "md" | "lg";

const sizeClasses: Record<AvatarSize, string> = {
  xs: "h-4 w-4 text-[8px]",
  sm: "h-5 w-5 text-[9px]",
  md: "h-6 w-6 text-[10px]",
  lg: "h-7 w-7 text-[11px]",
};

/** Up to two initials: first and last word of the name. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (!first) return "?";
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  const head = (word: string) => Array.from(word)[0] ?? "";
  return (head(first) + (last ? head(last) : "")).toUpperCase();
}

export interface AvatarProps extends ComponentProps<"span"> {
  user: { displayName: string; accentColor: string };
  size?: AvatarSize;
}

/** A household member's initials on their accent color. */
export function Avatar({
  user,
  size = "md",
  className,
  style,
  ...props
}: AvatarProps) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none tracking-tight text-white",
        sizeClasses[size],
        className,
      )}
      style={{ backgroundColor: user.accentColor, ...style }}
      {...props}
    >
      {initials(user.displayName)}
    </span>
  );
}
