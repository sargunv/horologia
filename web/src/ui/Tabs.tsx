import { Tabs as RadixTabs } from "radix-ui";
import type { ComponentPropsWithoutRef } from "react";

import { cn } from "./cn";

export const Tabs = RadixTabs.Root;

/** Hairline underline tabs. */
export function TabsList({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixTabs.List>) {
  return (
    <RadixTabs.List
      className={cn(
        "flex h-10 shrink-0 items-stretch gap-4 border-b border-border px-4",
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixTabs.Trigger>) {
  return (
    <RadixTabs.Trigger
      className={cn(
        "-mb-px inline-flex items-center gap-1.5 border-b-2 border-transparent text-[13px] font-medium text-ink-muted transition-colors hover:text-ink disabled:opacity-40 data-[state=active]:border-ink data-[state=active]:text-ink",
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixTabs.Content>) {
  return (
    <RadixTabs.Content
      className={cn("focus:outline-none", className)}
      {...props}
    />
  );
}
