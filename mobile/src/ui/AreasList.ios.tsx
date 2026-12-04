import {
  Button,
  ContentUnavailableView,
  Host,
  HStack,
  Image,
  List,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowBackground,
  listStyle,
  monospacedDigit,
  refreshable,
  shapes,
} from "@expo/ui/swift-ui/modifiers";

import type { AreaSummary } from "../lib/api";
import { useHorologiaTheme } from "../lib/theme";

const PRIMARY_STYLE = { type: "hierarchical", style: "primary" } as const;
const SECONDARY_STYLE = { type: "hierarchical", style: "secondary" } as const;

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
  onRefresh,
  onSelectArea,
}: AreasListProps) {
  const palette = useHorologiaTheme();

  return (
    <Host style={{ flex: 1 }}>
      <List modifiers={[listStyle("insetGrouped"), refreshable(onRefresh)]}>
        {loading ? (
          <Section>
            <HStack alignment="center" modifiers={[listRowBackground("clear")]}>
              <Spacer />
              <ProgressView />
              <Spacer />
            </HStack>
          </Section>
        ) : areas.length === 0 ? (
          <Section>
            <ContentUnavailableView
              title="No areas yet"
              systemImage="square.grid.2x2"
              description="Group tasks by room or domain like Kitchen, Patio, or Car."
              modifiers={[listRowBackground("clear")]}
            />
          </Section>
        ) : (
          <Section>
            {areas.map((area) => {
              const dotColor =
                area.overdueCount > 0
                  ? palette.overdue
                  : area.dueCount > 0
                    ? palette.today
                    : palette.fresh;
              const statusColor =
                area.overdueCount > 0
                  ? palette.overdue
                  : area.dueCount > 0
                    ? palette.today
                    : palette.freshSoftInk;
              const statusLabel =
                area.overdueCount > 0
                  ? `${area.overdueCount} overdue`
                  : area.dueCount > 0
                    ? `${area.dueCount} due`
                    : "All caught up";
              const countLine =
                area.anytimeCount > 0
                  ? `${area.taskCount} ${area.taskCount === 1 ? "task" : "tasks"}, ${area.anytimeCount} anytime`
                  : `${area.taskCount} ${area.taskCount === 1 ? "task" : "tasks"}`;

              return (
                <Button
                  key={area.id}
                  onPress={() => onSelectArea(area)}
                  modifiers={[buttonStyle("plain")]}
                >
                  <HStack
                    alignment="center"
                    spacing={12}
                    modifiers={[
                      frame({ maxWidth: Infinity, alignment: "leading" }),
                      contentShape(shapes.rectangle()),
                    ]}
                  >
                    <Image
                      systemName="circle.fill"
                      size={10}
                      color={dotColor}
                    />
                    <VStack alignment="leading" spacing={2}>
                      <Text
                        modifiers={[
                          font({ textStyle: "body", weight: "semibold" }),
                          foregroundStyle(PRIMARY_STYLE),
                          lineLimit(1),
                        ]}
                      >
                        {area.name}
                      </Text>
                      <Text
                        modifiers={[
                          font({ textStyle: "footnote" }),
                          foregroundStyle(SECONDARY_STYLE),
                          monospacedDigit(),
                        ]}
                      >
                        {countLine}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Text
                      modifiers={[
                        font({
                          textStyle: "footnote",
                          weight:
                            area.overdueCount > 0 || area.dueCount > 0
                              ? "semibold"
                              : "regular",
                        }),
                        foregroundStyle(statusColor),
                        monospacedDigit(),
                      ]}
                    >
                      {statusLabel}
                    </Text>
                    <Image
                      systemName="chevron.right"
                      size={12}
                      modifiers={[foregroundStyle(SECONDARY_STYLE)]}
                    />
                  </HStack>
                </Button>
              );
            })}
          </Section>
        )}
      </List>
    </Host>
  );
}
