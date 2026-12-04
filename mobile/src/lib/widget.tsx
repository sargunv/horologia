import { Column, Row, Spacer, Text } from "@expo/ui";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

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

const INITIAL_WIDGET_PROPS: DueWidgetProps = {
  overdueCount: 0,
  dueTodayCount: 0,
  items: [],
  updatedLabel: "Open Horologia to sync",
};

function HorologiaDueWidgetLayout(
  props: DueWidgetProps,
  env: WidgetEnvironment<undefined>,
) {
  "widget";
  const dark = env.colorScheme === "dark";
  const bg = dark ? "#171513" : "#faf8f4";
  const ink = dark ? "#f2ece4" : "#23201c";
  const muted = dark ? "#b6aa9c" : "#5e564d";
  const terracotta = dark ? "#df745b" : "#b84a32";
  const ochre = dark ? "#dda54f" : "#a86f1c";
  const sage = dark ? "#73ad88" : "#4c7c60";

  const maxItems =
    env.widgetFamily === "systemLarge"
      ? 6
      : env.widgetFamily === "systemSmall"
        ? 2
        : 3;
  const visible = props.items.slice(0, maxItems);
  const totalDue = props.overdueCount + props.dueTodayCount;

  return (
    <Column
      spacing={6}
      style={{
        backgroundColor: bg,
        padding: 12,
      }}
    >
      <Row alignment="center" spacing={6}>
        <Text
          textStyle={{
            fontSize: 13,
            fontWeight: "600",
            color: ink,
          }}
        >
          Horologia
        </Text>
        <Spacer />
        <Text
          textStyle={{
            fontSize: 11,
            fontWeight: "600",
            color:
              props.overdueCount > 0 ? terracotta : totalDue > 0 ? ochre : sage,
          }}
        >
          {totalDue === 0 ? "All caught up" : `${totalDue} due`}
        </Text>
      </Row>

      {visible.length === 0 ? (
        <Column spacing={2}>
          <Text textStyle={{ fontSize: 13, color: sage, fontWeight: "500" }}>
            Nothing due right now
          </Text>
          <Text textStyle={{ fontSize: 11, color: muted }}>
            {props.updatedLabel}
          </Text>
        </Column>
      ) : (
        <Column spacing={4}>
          {visible.map((item) => (
            <Row key={item.id} alignment="center" spacing={6}>
              <Text
                numberOfLines={1}
                textStyle={{
                  fontSize: 13,
                  fontWeight: "500",
                  color: ink,
                }}
              >
                {item.title}
              </Text>
              <Spacer />
              <Text
                numberOfLines={1}
                textStyle={{
                  fontSize: 11,
                  color: item.overdue ? terracotta : muted,
                }}
              >
                {item.reason}
              </Text>
            </Row>
          ))}
        </Column>
      )}
    </Column>
  );
}

export const HorologiaDueWidget = createWidget<DueWidgetProps>(
  "HorologiaDueWidget",
  HorologiaDueWidgetLayout,
  INITIAL_WIDGET_PROPS,
);

/** Pushes the latest server-computed WidgetSummary to native iOS & Android Home Screen widgets. */
export function syncDueWidget(summary: WidgetSummary): void {
  try {
    const dt = new Date(summary.generatedAt);
    const updatedLabel = Number.isFinite(dt.getTime())
      ? `Updated ${dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : "Synced";
    HorologiaDueWidget.updateSnapshot({
      overdueCount: summary.overdueCount,
      dueTodayCount: summary.dueTodayCount,
      items: summary.items.slice(0, 6).map((item) => ({
        id: item.id,
        title: item.title,
        reason: item.reason,
        overdue: item.bucket === "overdue",
      })),
      updatedLabel,
    });
  } catch {
    // Ignore in runtimes where native widget bridge is unavailable.
  }
}
