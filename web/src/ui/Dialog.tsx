import { X } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { useEffect, useState, type ReactNode } from "react";

import { cn } from "./cn";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

const SIZE_CLASS = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-xl",
} as const;

/**
 * Tracks the visual viewport when a virtual keyboard shrinks it without
 * resizing the layout viewport (e.g. iOS Safari or older mobile browsers).
 */
function useVisualViewportBox(): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const keyboardOpen = window.innerHeight - vv.height > 80;
      setBox(keyboardOpen ? { top: vv.offsetTop, height: vv.height } : null);
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, []);
  return box;
}

/**
 * A centred modal. Centring comes from a flex wrapper rather than
 * translate utilities, and the panel animates only opacity and scale, so
 * nothing can fight over `transform` and flash the panel off-centre.
 * Respects both `interactive-widget=resizes-content` and `visualViewport`
 * so the header, scrollable body, and footer stay above soft keyboards.
 */
export function DialogContent({
  title,
  description,
  children,
  size = "md",
  className,
  footer,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
  size?: keyof typeof SIZE_CLASS;
  className?: string;
  footer?: ReactNode;
}) {
  const vv = useVisualViewportBox();
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="animate-overlay-in fixed inset-0 z-40 bg-black/30" />
      <div
        style={
          vv ? { top: vv.top, height: vv.height, bottom: "auto" } : undefined
        }
        className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      >
        <RadixDialog.Content
          className={cn(
            "animate-dialog-in pointer-events-auto flex max-h-[min(100%,720px)] w-full flex-col overflow-hidden rounded-lg border border-border-strong bg-surface shadow-[var(--shadow-pop)] focus:outline-none",
            SIZE_CLASS[size],
            className,
          )}
          {...(description === undefined
            ? { "aria-describedby": undefined }
            : {})}
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
            <RadixDialog.Title className="truncate text-[15px] font-semibold text-ink">
              {title}
            </RadixDialog.Title>
            <RadixDialog.Close
              aria-label="Close"
              className="-mr-1.5 rounded-md p-1.5 text-ink-faint transition-colors hover:bg-hover hover:text-ink"
            >
              <X className="h-4 w-4" />
            </RadixDialog.Close>
          </div>
          {(description !== undefined || children !== undefined) && (
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {description && (
                <RadixDialog.Description
                  className={
                    children
                      ? "mb-4 text-sm text-ink-muted"
                      : "text-sm text-ink-muted"
                  }
                >
                  {description}
                </RadixDialog.Description>
              )}
              {children}
            </div>
          )}
          {footer && (
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </div>
    </RadixDialog.Portal>
  );
}

/**
 * A sheet that slides in from the right on tablets and up from the bottom
 * on phones. Used for the task inspector below the split-pane breakpoint.
 */
export function DrawerContent({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="animate-overlay-in fixed inset-0 z-40 bg-black/30" />
      <RadixDialog.Content
        aria-describedby={undefined}
        className="animate-drawer-up-in md:animate-drawer-right-in fixed inset-x-0 bottom-0 z-50 flex h-[85dvh] flex-col overflow-hidden rounded-t-lg border-t border-border-strong bg-surface shadow-[var(--shadow-pop)] focus:outline-none md:inset-y-0 md:right-0 md:left-auto md:h-auto md:w-[420px] md:rounded-none md:border-t-0 md:border-l"
      >
        <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>
        {children}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
