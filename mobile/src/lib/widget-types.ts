import type { WidgetSummary } from "./api";

export interface DueWidgetItem {
  id: string;
  title: string;
  reason: string;
  overdue: boolean;
}

export interface DueWidgetProps {
  overdueCount: number;
  dueTodayCount: number;
  items: DueWidgetItem[];
  updatedLabel: string;
}

export const INITIAL_WIDGET_PROPS: DueWidgetProps = {
  overdueCount: 0,
  dueTodayCount: 0,
  items: [],
  updatedLabel: "Open Horologia to sync",
};

export function toDueWidgetProps(summary: WidgetSummary): DueWidgetProps {
  const dt = new Date(summary.generatedAt);
  const updatedLabel = Number.isFinite(dt.getTime())
    ? `Updated ${dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : "Synced";
  return {
    overdueCount: summary.overdueCount,
    dueTodayCount: summary.dueTodayCount,
    items: summary.items.slice(0, 6).map((item) => ({
      id: item.id,
      title: item.title,
      reason: item.reason,
      overdue: item.bucket === "overdue",
    })),
    updatedLabel,
  };
}
