import type { WidgetSummary } from "./api";

export type { DueWidgetItem, DueWidgetProps } from "./widget-types";

/** Fallback no-op for non-iOS/Android targets; Metro resolves widget.ios.tsx / widget.android.tsx natively. */
export function syncDueWidget(_summary: WidgetSummary): void {
  // No-op outside native iOS/Android.
}
