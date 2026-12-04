import { Box, Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  size,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { WidgetSummary } from "./api";
import {
  type DueWidgetProps,
  INITIAL_WIDGET_PROPS,
  toDueWidgetProps,
} from "./widget-types";

export type { DueWidgetItem, DueWidgetProps } from "./widget-types";

/**
 * Android AppWidget translated to Jetpack Glance by expo-widgets.
 * Uses standard Material 3 baseline light/dark surface and semantic tones.
 */
function HorologiaDueWidgetLayout(
  props: DueWidgetProps,
  env: WidgetEnvironment<undefined>,
) {
  "widget";
  const dark = env.colorScheme === "dark";
  const bg = dark ? "#141218" : "#FEF7FF";
  const headerSurface = dark ? "#211F26" : "#F3EDF7";
  const ink = dark ? "#E6E0E9" : "#1D1B20";
  const muted = dark ? "#CAC4D0" : "#49454F";
  const overdueColor = dark ? "#F2B8B5" : "#B3261E";
  const todayColor = dark ? "#EFB8C8" : "#7D5260";
  const freshColor = dark ? "#CCC2DC" : "#625B71";

  const items = Array.isArray(props.items) ? props.items : [];
  const visible = items.slice(0, 4);
  const overdueCount = props.overdueCount ?? 0;
  const dueTodayCount = props.dueTodayCount ?? 0;
  const totalDue = overdueCount + dueTodayCount;
  const badgeColor =
    overdueCount > 0 ? overdueColor : totalDue > 0 ? todayColor : freshColor;

  return (
    <Column
      modifiers={[
        fillMaxSize(),
        cornerRadius(24),
        background(bg),
        paddingAll(12),
      ]}
    >
      <Row
        verticalAlignment="center"
        modifiers={[
          fillMaxWidth(),
          cornerRadius(12),
          background(headerSurface),
          padding(10, 7, 10, 7),
        ]}
      >
        <Text
          color={ink}
          maxLines={1}
          style={{ fontSize: 14, fontWeight: "600" }}
        >
          Horologia
        </Text>
        <Spacer modifiers={[width(10)]} />
        <Text
          color={badgeColor}
          maxLines={1}
          style={{ fontSize: 12, fontWeight: "600" }}
        >
          {totalDue === 0 ? "All caught up" : `${totalDue} due`}
        </Text>
      </Row>

      <Spacer modifiers={[height(8)]} />

      {visible.length === 0 ? (
        <Column modifiers={[padding(4, 2, 4, 0)]}>
          <Text
            color={freshColor}
            maxLines={1}
            style={{ fontSize: 13, fontWeight: "500" }}
          >
            No tasks due
          </Text>
          <Spacer modifiers={[height(2)]} />
          <Text color={muted} maxLines={1} style={{ fontSize: 11 }}>
            {props.updatedLabel || "Open Horologia to sync"}
          </Text>
        </Column>
      ) : (
        <Column modifiers={[fillMaxWidth(), padding(4, 0, 4, 0)]}>
          {visible.map((item, idx) => (
            <Column key={item.id} modifiers={[fillMaxWidth()]}>
              {idx > 0 && <Spacer modifiers={[height(6)]} />}
              <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
                <Box
                  modifiers={[
                    size(7, 7),
                    cornerRadius(4),
                    background(item.overdue ? overdueColor : todayColor),
                  ]}
                />
                <Spacer modifiers={[width(8)]} />
                <Column modifiers={[fillMaxWidth()]}>
                  <Text
                    color={ink}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{ fontSize: 13, fontWeight: "500" }}
                  >
                    {item.title}
                  </Text>
                  <Text
                    color={item.overdue ? overdueColor : muted}
                    maxLines={1}
                    style={{
                      fontSize: 11,
                      fontWeight: item.overdue ? "600" : "400",
                    }}
                  >
                    {item.reason}
                  </Text>
                </Column>
              </Row>
            </Column>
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

export function syncDueWidget(summary: WidgetSummary): void {
  try {
    HorologiaDueWidget.updateSnapshot(toDueWidgetProps(summary));
  } catch {
    // Ignore in runtimes where native widget bridge is unavailable.
  }
}
