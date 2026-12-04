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
 * Uses only Glance-supported modifiers (cornerRadius, padding, size, width/height, background).
 */
function HorologiaDueWidgetLayout(
  props: DueWidgetProps,
  env: WidgetEnvironment<undefined>,
) {
  "widget";
  const dark = env.colorScheme === "dark";
  const bg = dark ? "#171513" : "#faf8f4";
  const headerSurface = dark ? "#231f1b" : "#f2eee6";
  const ink = dark ? "#f2ece4" : "#23201c";
  const muted = dark ? "#b6aa9c" : "#5e564d";
  const terracotta = dark ? "#df745b" : "#b84a32";
  const ochre = dark ? "#dda54f" : "#a86f1c";
  const sage = dark ? "#73ad88" : "#4c7c60";

  const items = Array.isArray(props.items) ? props.items : [];
  const visible = items.slice(0, 4);
  const overdueCount = props.overdueCount ?? 0;
  const dueTodayCount = props.dueTodayCount ?? 0;
  const totalDue = overdueCount + dueTodayCount;
  const badgeColor =
    overdueCount > 0 ? terracotta : totalDue > 0 ? ochre : sage;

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
            color={sage}
            maxLines={1}
            style={{ fontSize: 13, fontWeight: "500" }}
          >
            Nothing due right now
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
                    background(item.overdue ? terracotta : ochre),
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
                    color={item.overdue ? terracotta : muted}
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
