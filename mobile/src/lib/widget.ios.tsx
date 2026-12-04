import {
  Divider,
  HStack,
  Image,
  Link,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  monospacedDigit,
  padding,
  widgetAccentedRenderingMode,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { WidgetSummary } from "./api";
import {
  type DueWidgetProps,
  INITIAL_WIDGET_PROPS,
  toDueWidgetProps,
} from "./widget-types";

export type { DueWidgetItem, DueWidgetProps } from "./widget-types";

function HorologiaDueWidgetLayout(
  props: DueWidgetProps,
  env: WidgetEnvironment<undefined>,
) {
  "widget";
  const dark = env.colorScheme === "dark";
  const accented = env.widgetRenderingMode === "accented";
  const bg = dark ? "#1C1C1E" : "#FFFFFF";
  const accentColor = dark ? "#0A84FF" : "#007AFF";
  const overdueColor = dark ? "#FF453A" : "#FF3B30";
  const todayColor = dark ? "#FF9F0A" : "#FF9500";
  const freshColor = dark ? "#30D158" : "#34C759";

  const items = Array.isArray(props.items) ? props.items : [];
  const overdueCount = props.overdueCount ?? 0;
  const dueTodayCount = props.dueTodayCount ?? 0;
  const totalDue = overdueCount + dueTodayCount;
  const badgeColor =
    overdueCount > 0 ? overdueColor : totalDue > 0 ? todayColor : freshColor;

  // Lock Screen inline family
  if (env.widgetFamily === "accessoryInline") {
    const first = items[0];
    return (
      <HStack
        alignment="center"
        spacing={4}
        modifiers={[
          widgetURL("horologia://"),
          containerBackground("transparent", "widget"),
        ]}
      >
        <Image systemName="clock.badge.checkmark" size={12} />
        <Text modifiers={[lineLimit(1)]}>
          {totalDue === 0
            ? "Horologia: All caught up"
            : first
              ? `${totalDue} due: ${first.title}`
              : `${totalDue} due`}
        </Text>
      </HStack>
    );
  }

  // Lock Screen rectangular family
  if (env.widgetFamily === "accessoryRectangular") {
    const visible = items.slice(0, 2);
    return (
      <VStack
        alignment="leading"
        spacing={2}
        modifiers={[
          frame({
            maxWidth: Infinity,
            maxHeight: Infinity,
            alignment: "topLeading",
          }),
          widgetURL("horologia://"),
          containerBackground("transparent", "widget"),
        ]}
      >
        <HStack alignment="center" spacing={4}>
          <Text modifiers={[font({ size: 12, weight: "semibold" })]}>
            Horologia
          </Text>
          <Spacer />
          <Text
            modifiers={[
              font({ size: 11, weight: "semibold" }),
              monospacedDigit(),
            ]}
          >
            {totalDue === 0 ? "Caught up" : `${totalDue} due`}
          </Text>
        </HStack>
        {visible.length === 0 ? (
          <Text modifiers={[font({ size: 12 }), lineLimit(1)]}>
            No tasks due
          </Text>
        ) : (
          visible.map((item) => (
            <Text key={item.id} modifiers={[font({ size: 12 }), lineLimit(1)]}>
              {item.title}
            </Text>
          ))
        )}
      </VStack>
    );
  }

  // Compact small Home Screen layout
  if (env.widgetFamily === "systemSmall") {
    const visible = items.slice(0, 2);
    return (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[
          frame({
            maxWidth: Infinity,
            maxHeight: Infinity,
            alignment: "topLeading",
          }),
          padding({ all: 2 }),
          widgetURL("horologia://"),
          containerBackground(accented ? "transparent" : bg, "widget"),
        ]}
      >
        <HStack alignment="center" spacing={5}>
          <Image
            systemName="clock.badge.checkmark"
            size={13}
            color={accentColor}
            modifiers={[widgetAccentedRenderingMode("accented")]}
          />
          <Text
            modifiers={[
              font({ size: 13, weight: "semibold" }),
              foregroundStyle({ type: "hierarchical", style: "primary" }),
              lineLimit(1),
            ]}
          >
            Horologia
          </Text>
        </HStack>

        <Text
          modifiers={[
            font({ size: 22, weight: "bold" }),
            foregroundStyle(badgeColor),
            monospacedDigit(),
            lineLimit(1),
          ]}
        >
          {totalDue === 0 ? "Caught up" : `${totalDue} due`}
        </Text>

        {visible.length === 0 ? (
          <Text
            modifiers={[
              font({ size: 12 }),
              foregroundStyle({ type: "hierarchical", style: "secondary" }),
              lineLimit(2),
            ]}
          >
            No tasks due
          </Text>
        ) : (
          <VStack alignment="leading" spacing={4}>
            {visible.map((item) => (
              <HStack key={item.id} alignment="center" spacing={5}>
                <Image
                  systemName={
                    item.overdue ? "exclamationmark.circle.fill" : "circle"
                  }
                  size={11}
                  color={item.overdue ? overdueColor : todayColor}
                  modifiers={[widgetAccentedRenderingMode("accented")]}
                />
                <Text
                  modifiers={[
                    font({ size: 12, weight: "medium" }),
                    foregroundStyle({ type: "hierarchical", style: "primary" }),
                    lineLimit(1),
                  ]}
                >
                  {item.title}
                </Text>
              </HStack>
            ))}
          </VStack>
        )}

        <Spacer />
      </VStack>
    );
  }

  // Medium & Large Home Screen layouts with per-row deep links
  const maxItems = env.widgetFamily === "systemLarge" ? 7 : 4;
  const visible = items.slice(0, maxItems);
  const overflowCount = Math.max(0, totalDue - visible.length);

  return (
    <VStack
      alignment="leading"
      spacing={6}
      modifiers={[
        frame({
          maxWidth: Infinity,
          maxHeight: Infinity,
          alignment: "topLeading",
        }),
        padding({ all: 2 }),
        widgetURL("horologia://"),
        containerBackground(accented ? "transparent" : bg, "widget"),
      ]}
    >
      <HStack alignment="center" spacing={6}>
        <Image
          systemName="clock.badge.checkmark"
          size={14}
          color={accentColor}
          modifiers={[widgetAccentedRenderingMode("accented")]}
        />
        <Text
          modifiers={[
            font({ size: 14, weight: "semibold" }),
            foregroundStyle({ type: "hierarchical", style: "primary" }),
            lineLimit(1),
          ]}
        >
          Horologia
        </Text>
        <Spacer />
        <Text
          modifiers={[
            font({ size: 12, weight: "semibold" }),
            foregroundStyle(badgeColor),
            monospacedDigit(),
            lineLimit(1),
          ]}
        >
          {totalDue === 0 ? "All caught up" : `${totalDue} due`}
        </Text>
      </HStack>

      <Divider />

      {visible.length === 0 ? (
        <VStack alignment="leading" spacing={3}>
          <Text
            modifiers={[
              font({ size: 14, weight: "medium" }),
              foregroundStyle(freshColor),
            ]}
          >
            No tasks due
          </Text>
          <Text
            modifiers={[
              font({ size: 12 }),
              foregroundStyle({ type: "hierarchical", style: "secondary" }),
              lineLimit(1),
            ]}
          >
            {props.updatedLabel || "Open Horologia to sync"}
          </Text>
        </VStack>
      ) : (
        <VStack alignment="leading" spacing={6}>
          {visible.map((item) => (
            <Link key={item.id} destination={`horologia://task/${item.id}`}>
              <HStack alignment="center" spacing={7}>
                <Image
                  systemName={
                    item.overdue ? "exclamationmark.circle.fill" : "circle"
                  }
                  size={12}
                  color={item.overdue ? overdueColor : todayColor}
                  modifiers={[widgetAccentedRenderingMode("accented")]}
                />
                <Text
                  modifiers={[
                    font({ size: 13, weight: "medium" }),
                    foregroundStyle({ type: "hierarchical", style: "primary" }),
                    lineLimit(1),
                  ]}
                >
                  {item.title}
                </Text>
                <Spacer />
                <Text
                  modifiers={[
                    font({
                      size: 11,
                      weight: item.overdue ? "semibold" : "regular",
                    }),
                    foregroundStyle(
                      item.overdue
                        ? overdueColor
                        : { type: "hierarchical", style: "secondary" },
                    ),
                    monospacedDigit(),
                    lineLimit(1),
                  ]}
                >
                  {item.reason}
                </Text>
              </HStack>
            </Link>
          ))}
          {overflowCount > 0 && (
            <Text
              modifiers={[
                font({ size: 11, weight: "medium" }),
                foregroundStyle({ type: "hierarchical", style: "secondary" }),
                monospacedDigit(),
              ]}
            >
              {`+${overflowCount} more due`}
            </Text>
          )}
        </VStack>
      )}

      <Spacer />
    </VStack>
  );
}

export const HorologiaDueWidget = createWidget<DueWidgetProps>(
  "HorologiaDueWidget",
  HorologiaDueWidgetLayout,
  INITIAL_WIDGET_PROPS,
);

function nextLocalMidnight(): Date {
  const d = new Date();
  d.setHours(24, 0, 5, 0);
  return d;
}

export function syncDueWidget(summary: WidgetSummary): void {
  const props = toDueWidgetProps(summary);
  try {
    HorologiaDueWidget.updateTimeline([
      { date: new Date(), props },
      { date: nextLocalMidnight(), props },
    ]);
  } catch {
    try {
      HorologiaDueWidget.updateSnapshot(props);
    } catch {
      // Ignore in runtimes where native widget bridge is unavailable.
    }
  }
}
