import {
  Box,
  Column,
  Host,
  Icon,
  LazyColumn,
  ListItem,
  LoadingIndicator,
  PullToRefreshBox,
  Row,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  clickable,
  clip,
  fillMaxSize,
  fillMaxWidth,
  padding,
  Shapes,
  size,
} from "@expo/ui/jetpack-compose/modifiers";

import type { AreaSummary } from "../lib/api";
import { composeColorOverrides, useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";

export interface AreasListProps {
  areas: AreaSummary[];
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onSelectArea: (area: AreaSummary) => void;
}

export function AreasList({
  areas,
  loading,
  refreshing,
  onRefresh,
  onSelectArea,
}: AreasListProps) {
  const palette = useHorologiaTheme();

  return (
    <Host
      style={{ flex: 1 }}
      colorScheme={palette.scheme}
      seedColor={palette.accent}
      colorOverrides={composeColorOverrides(palette)}
    >
      <PullToRefreshBox
        isRefreshing={refreshing}
        onRefresh={() => void onRefresh()}
        modifiers={[fillMaxSize(), background(palette.canvas)]}
      >
        <LazyColumn
          contentPadding={{ start: 16, end: 16, top: 8, bottom: 96 }}
          verticalArrangement={{ spacedBy: 2 }}
          modifiers={[fillMaxSize()]}
        >
          {loading ? (
            <Box
              contentAlignment="center"
              modifiers={[fillMaxWidth(), padding(0, 48, 0, 48)]}
            >
              <LoadingIndicator
                color={palette.accent}
                modifiers={[size(44, 44)]}
              />
            </Box>
          ) : areas.length === 0 ? (
            <Column
              horizontalAlignment="center"
              verticalArrangement={{ spacedBy: 8 }}
              modifiers={[fillMaxWidth(), padding(24, 52, 24, 36)]}
            >
              <Text
                color={palette.ink}
                style={{ fontSize: 18, fontWeight: "600", textAlign: "center" }}
              >
                No areas yet
              </Text>
              <Text
                color={palette.inkMuted}
                style={{ fontSize: 14, textAlign: "center" }}
              >
                Group tasks by room or domain like Kitchen, Patio, or Car.
              </Text>
            </Column>
          ) : (
            areas.map((area, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === areas.length - 1;
              const topR = isFirst ? 18 : 4;
              const bottomR = isLast ? 18 : 4;
              const dotColor =
                area.overdueCount > 0
                  ? palette.terracotta
                  : area.dueCount > 0
                    ? palette.ochre
                    : palette.sage;
              const statusLabel =
                area.overdueCount > 0
                  ? `${area.overdueCount} overdue`
                  : area.dueCount > 0
                    ? `${area.dueCount} due`
                    : "Fresh";
              const countLine =
                area.anytimeCount > 0
                  ? `${area.taskCount} ${area.taskCount === 1 ? "task" : "tasks"}, ${area.anytimeCount} anytime`
                  : `${area.taskCount} ${area.taskCount === 1 ? "task" : "tasks"}`;

              return (
                <ListItem
                  key={area.id}
                  colors={{
                    containerColor: palette.surface,
                    contentColor: palette.ink,
                    supportingContentColor: palette.inkFaint,
                  }}
                  modifiers={[
                    fillMaxWidth(),
                    clip(
                      Shapes.RoundedCorner({
                        topStart: topR,
                        topEnd: topR,
                        bottomStart: bottomR,
                        bottomEnd: bottomR,
                      }),
                    ),
                    clickable(() => onSelectArea(area)),
                  ]}
                >
                  <ListItem.LeadingContent>
                    <Box
                      modifiers={[
                        size(11, 11),
                        clip(Shapes.Circle),
                        background(dotColor),
                      ]}
                    />
                  </ListItem.LeadingContent>
                  <ListItem.HeadlineContent>
                    <Text
                      color={palette.ink}
                      maxLines={1}
                      style={{ fontSize: 16, fontWeight: "600" }}
                    >
                      {area.name}
                    </Text>
                  </ListItem.HeadlineContent>
                  <ListItem.SupportingContent>
                    <Text color={palette.inkFaint} style={{ fontSize: 13 }}>
                      {countLine}
                    </Text>
                  </ListItem.SupportingContent>
                  <ListItem.TrailingContent>
                    <Row
                      verticalAlignment="center"
                      horizontalArrangement={{ spacedBy: 4 }}
                    >
                      <Text
                        color={dotColor}
                        style={{
                          fontSize: 13,
                          fontWeight:
                            area.overdueCount > 0 || area.dueCount > 0
                              ? "600"
                              : "500",
                        }}
                      >
                        {statusLabel}
                      </Text>
                      <Icon
                        source={MATERIAL_ICONS.chevronRight}
                        size={18}
                        tint={palette.inkFaint}
                      />
                    </Row>
                  </ListItem.TrailingContent>
                </ListItem>
              );
            })
          )}
        </LazyColumn>
      </PullToRefreshBox>
    </Host>
  );
}
