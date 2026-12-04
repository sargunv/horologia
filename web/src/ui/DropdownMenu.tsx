import { DropdownMenu as RadixDropdown } from "radix-ui";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "./cn";

export const DropdownMenu = RadixDropdown.Root;
export const DropdownMenuTrigger = RadixDropdown.Trigger;
export const DropdownMenuSub = RadixDropdown.Sub;

const CONTENT_CLASS =
  "z-50 min-w-44 overflow-hidden rounded-md border border-border-strong bg-surface p-1 shadow-[var(--shadow-pop)]";

export function DropdownMenuContent({
  className,
  align = "end",
  sideOffset = 4,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.Content>) {
  return (
    <RadixDropdown.Portal>
      <RadixDropdown.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(CONTENT_CLASS, className)}
        {...props}
      />
    </RadixDropdown.Portal>
  );
}

const ITEM_CLASS =
  "flex cursor-pointer items-center justify-between gap-3 rounded-[4px] px-2 py-1.5 text-[13px] outline-none select-none transition-colors data-[disabled]:pointer-events-none data-[disabled]:opacity-40";

export function DropdownMenuItem({
  className,
  tone = "default",
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.Item> & {
  tone?: "default" | "danger";
}) {
  return (
    <RadixDropdown.Item
      className={cn(
        ITEM_CLASS,
        tone === "danger"
          ? "text-terracotta data-[highlighted]:bg-terracotta-soft"
          : "text-ink data-[highlighted]:bg-subtle",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSubTrigger({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.SubTrigger>) {
  return (
    <RadixDropdown.SubTrigger
      className={cn(
        ITEM_CLASS,
        "text-ink data-[highlighted]:bg-subtle data-[state=open]:bg-subtle",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSubContent({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.SubContent>) {
  return (
    <RadixDropdown.Portal>
      <RadixDropdown.SubContent
        sideOffset={4}
        className={cn(CONTENT_CLASS, className)}
        {...props}
      />
    </RadixDropdown.Portal>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.Label>) {
  return (
    <RadixDropdown.Label
      className={cn(
        "px-2 pt-1.5 pb-1 text-[11px] font-medium text-ink-faint",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdown.Separator>) {
  return (
    <RadixDropdown.Separator
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}
