import { X } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import type { ReactNode } from "react";

import { cn } from "./cn";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export function DialogContent({
  title,
  description,
  children,
  size = "md",
  className,
  headerExtra,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
  headerExtra?: ReactNode;
}) {
  const sizeClass =
    size === "sm"
      ? "max-w-md"
      : size === "lg"
        ? "max-w-2xl"
        : size === "xl"
          ? "max-w-5xl"
          : "max-w-lg";

  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="animate-overlay-in fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />
      <RadixDialog.Content
        className={cn(
          "animate-sheet-in fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-1.5rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border-strong bg-canvas shadow-[var(--shadow-lg)] focus:outline-none",
          sizeClass,
          className,
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border bg-surface/80 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <RadixDialog.Title className="font-display text-xl font-medium tracking-tight text-ink">
              {title}
            </RadixDialog.Title>
            {description && (
              <RadixDialog.Description className="mt-0.5 text-sm text-ink-muted">
                {description}
              </RadixDialog.Description>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerExtra}
            <RadixDialog.Close
              aria-label="Close dialog"
              className="rounded-lg p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
            >
              <X className="h-4.5 w-4.5" />
            </RadixDialog.Close>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {children}
        </div>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
