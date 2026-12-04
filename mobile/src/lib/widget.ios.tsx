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
  const bg = dark ? "#171513" : "#faf8f4";
  const ink = dark ? "#f2ece4" : "#23201c";
  const muted = dark ? "#b6aa9c" : "#5e564d";
  const accent = dark ? "#6ea88c" : "#2d5a47";
  const terracotta = dark ? "#df745b" : "#b84a32";
  const ochre = dark ? "#dda54f" : "#a86f1c";
  const sage = dark ? "#73ad88" : "#4c7c60";

  const items = Array.isArray(props.items) ? props.items : [];
  const overdueCount = props.overdueCount ?? 0;
  const dueTodayCount = props.dueTodayCount ?? 0;
  const totalDue = overdueCount + dueTodayCount;
  const badgeColor =
    overdueCount > 0 ? terracotta : totalDue > 0 ? ochre : sage;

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
          <Text
            modifiers={[
              font({ size: 12, weight: "semibold", design: "serif" }),
            ]}
          >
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
            Nothing due right now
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

  // Compact small Home Screen layout (glanceable count + titles, no crushed trailing column)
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
            color={accent}
            modifiers={[widgetAccentedRenderingMode("accented")]}
          />
          <Text
            modifiers={[
              font({ size: 13, weight: "semibold", design: "serif" }),
              foregroundStyle(ink),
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
              foregroundStyle(muted),
              lineLimit(2),
            ]}
          >
            Nothing due right now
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
                  color={item.overdue ? terracotta : ochre}
                  modifiers={[widgetAccentedRenderingMode("accented")]}
                />
                <Text
                  modifiers={[
                    font({ size: 12, weight: "medium" }),
                    foregroundStyle(ink),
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
  const maxItems = env.widgetFamily === "systemLarge" ? 6 : 3;
  const visible = items.slice(0, maxItems);

  return (
    <VStack
      alignment="leading"
      spacing={8}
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
          color={accent}
          modifiers={[widgetAccentedRenderingMode("accented")]}
        />
        <Text
          modifiers={[
            font({ size: 14, weight: "semibold", design: "serif" }),
            foregroundStyle(ink),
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
              foregroundStyle(sage),
            ]}
          >
            Nothing due right now
          </Text>
          <Text
            modifiers={[
              font({ size: 12 }),
              foregroundStyle(muted),
              lineLimit(1),
            ]}
          >
            {props.updatedLabel || "Open Horologia to sync"}
          </Text>
        </VStack>
      ) : (
        <VStack alignment="leading" spacing={7}>
          {visible.map((item) => (
            <Link key={item.id} destination={`horologia://task/${item.id}`}>
              <HStack alignment="center" spacing={7}>
                <Image
                  systemName={
                    item.overdue ? "exclamationmark.circle.fill" : "circle"
                  }
                  size={12}
                  color={item.overdue ? terracotta : ochre}
                  modifiers={[widgetAccentedRenderingMode("accented")]}
                />
                <Text
                  modifiers={[
                    font({ size: 13, weight: "medium" }),
                    foregroundStyle(ink),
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
                    foregroundStyle(item.overdue ? terracotta : muted),
                    monospacedDigit(),
                    lineLimit(1),
                  ]}
                >
                  {item.reason}
                </Text>
              </HStack>
            </Link>
          ))}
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

export function syncDueWidget(summary: WidgetSummary): void {
  try {
    HorologiaDueWidget.updateSnapshot(toDueWidgetProps(summary));
  } catch {
    // Ignore in runtimes where native widget bridge is unavailable.
  }
}
