import {
  Button,
  ContentUnavailableView,
  ContextMenu,
  Host,
  HStack,
  Image,
  List,
  Picker,
  ProgressView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  badge,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listRowBackground,
  listRowInsets,
  listStyle,
  monospacedDigit,
  pickerStyle,
  refreshable,
  shapes,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { formatPlainDate } from "../lib/dates";
import { useHorologiaTheme } from "../lib/theme";
import {
  buildTaskSubtitle,
  type SectionTone,
  type TaskListProps,
} from "./TaskList.types";

export type { TaskListProps, TaskListSection } from "./TaskList.types";

const PRIMARY_STYLE = { type: "hierarchical", style: "primary" } as const;
const SECONDARY_STYLE = { type: "hierarchical", style: "secondary" } as const;

export function TaskList<T extends string = string>({
  sections,
  areaMap,
  userMap,
  loading = false,
  errorMessage = null,
  onRefresh,
  onPressTask,
  onCompleteTask,
  onSkipTask,
  onSnoozeTomorrow,
  onSnoozeNextWeek,
  completingId = null,
  filter,
  activeAway = null,
  onPressAway,
  emptyTitle,
  emptyDescription,
  emptySystemImage,
  emptyActionLabel,
  onEmptyAction,
}: TaskListProps<T>) {
  const palette = useHorologiaTheme();

  const toneStyle = (tone: SectionTone) => {
    if (tone === "overdue") return palette.overdue;
    if (tone === "today") return palette.today;
    return palette.inkMuted;
  };

  const hasItems = sections.some((s) => s.items.length > 0);

  return (
    <Host style={{ flex: 1 }}>
      <List modifiers={[listStyle("insetGrouped"), refreshable(onRefresh)]}>
        {filter && (
          <Section>
            <Picker<T>
              selection={filter.value}
              onSelectionChange={filter.onChange}
              modifiers={[
                pickerStyle("segmented"),
                listRowBackground("clear"),
                listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 }),
              ]}
            >
              {filter.options.map((opt) => (
                <Text key={opt.value} modifiers={[tag(opt.value)]}>
                  {opt.label}
                </Text>
              ))}
            </Picker>
          </Section>
        )}

        {activeAway && (
          <Section>
            <Button onPress={onPressAway} modifiers={[buttonStyle("plain")]}>
              <HStack
                alignment="center"
                spacing={10}
                modifiers={[contentShape(shapes.rectangle())]}
              >
                <Image systemName="airplane" size={16} color={palette.today} />
                <VStack alignment="leading" spacing={2}>
                  <Text
                    modifiers={[
                      font({ textStyle: "subheadline", weight: "semibold" }),
                      foregroundStyle(palette.today),
                    ]}
                  >
                    {`Away: ${activeAway.label}`}
                  </Text>
                  <Text
                    modifiers={[
                      font({ textStyle: "caption" }),
                      foregroundStyle(SECONDARY_STYLE),
                    ]}
                  >
                    {`${formatPlainDate(activeAway.startDate)} – ${formatPlainDate(activeAway.endDate)}`}
                  </Text>
                </VStack>
                <Spacer />
                <Image
                  systemName="chevron.right"
                  size={12}
                  modifiers={[foregroundStyle(SECONDARY_STYLE)]}
                />
              </HStack>
            </Button>
          </Section>
        )}

        {loading ? (
          <Section>
            <HStack
              alignment="center"
              spacing={10}
              modifiers={[listRowBackground("clear")]}
            >
              <Spacer />
              <ProgressView />
              <Spacer />
            </HStack>
          </Section>
        ) : errorMessage ? (
          <Section>
            <ContentUnavailableView
              title="Could not reach Horologia"
              systemImage="wifi.exclamationmark"
              description={errorMessage}
              modifiers={[listRowBackground("clear")]}
              actions={
                <Button
                  label="Try again"
                  onPress={() => void onRefresh()}
                  modifiers={[buttonStyle("bordered")]}
                />
              }
            />
          </Section>
        ) : !hasItems ? (
          <Section>
            <ContentUnavailableView
              title={emptyTitle}
              systemImage={emptySystemImage}
              description={emptyDescription}
              modifiers={[listRowBackground("clear")]}
              actions={
                emptyActionLabel && onEmptyAction ? (
                  <Button
                    label={emptyActionLabel}
                    onPress={onEmptyAction}
                    modifiers={[buttonStyle("borderedProminent")]}
                  />
                ) : undefined
              }
            />
          </Section>
        ) : (
          sections
            .filter((s) => s.items.length > 0)
            .map((section) => (
              <Section
                key={section.key}
                header={
                  <HStack alignment="center" spacing={6}>
                    <Text
                      modifiers={[
                        font({ textStyle: "subheadline", weight: "semibold" }),
                        foregroundStyle(toneStyle(section.tone)),
                      ]}
                    >
                      {section.title}
                    </Text>
                    <Spacer />
                    <Text
                      modifiers={[
                        font({ textStyle: "caption", weight: "medium" }),
                        foregroundStyle(palette.inkMuted),
                        monospacedDigit(),
                      ]}
                    >
                      {String(section.items.length)}
                    </Text>
                  </HStack>
                }
              >
                {section.items.map((item) => {
                  const isCompleting = completingId === item.id;
                  const subtitle = buildTaskSubtitle(item, areaMap, userMap);
                  const bucket = item.projection.bucket;
                  const reasonStyle =
                    bucket === "overdue"
                      ? palette.overdue
                      : bucket === "due_today"
                        ? palette.today
                        : SECONDARY_STYLE;
                  const hideRedundantReason =
                    ((section.key === "today" || section.title === "Today") &&
                      item.projection.reason.toLowerCase() === "today") ||
                    item.projection.reason.toLowerCase() ===
                      section.title.toLowerCase();
                  const circleColor = isCompleting
                    ? palette.fresh
                    : bucket === "overdue"
                      ? palette.overdue
                      : bucket === "due_today"
                        ? palette.today
                        : palette.mutedTone;

                  const rowContent = (
                    <HStack alignment="center" spacing={8}>
                      <Button
                        onPress={() => onCompleteTask(item)}
                        modifiers={[
                          buttonStyle("plain"),
                          frame({ width: 36, height: 36, alignment: "center" }),
                          contentShape(shapes.rectangle()),
                        ]}
                      >
                        <Image
                          systemName={
                            isCompleting ? "checkmark.circle.fill" : "circle"
                          }
                          size={22}
                          color={circleColor}
                        />
                      </Button>

                      <Button
                        onPress={() => onPressTask(item)}
                        modifiers={[buttonStyle("plain")]}
                      >
                        <HStack
                          alignment="center"
                          spacing={8}
                          modifiers={[
                            frame({ maxWidth: Infinity, alignment: "leading" }),
                            contentShape(shapes.rectangle()),
                          ]}
                        >
                          <VStack alignment="leading" spacing={2}>
                            <Text
                              modifiers={[
                                font({ textStyle: "body", weight: "medium" }),
                                foregroundStyle(
                                  item.paused ? SECONDARY_STYLE : PRIMARY_STYLE,
                                ),
                                lineLimit(1),
                              ]}
                            >
                              {item.title}
                            </Text>
                            {subtitle && (
                              <Text
                                modifiers={[
                                  font({ textStyle: "footnote" }),
                                  foregroundStyle(SECONDARY_STYLE),
                                  lineLimit(1),
                                ]}
                              >
                                {subtitle}
                              </Text>
                            )}
                          </VStack>
                          <Spacer />
                          {!hideRedundantReason && (
                            <Text
                              modifiers={[
                                font({
                                  textStyle: "footnote",
                                  weight:
                                    bucket === "overdue" ||
                                    bucket === "due_today"
                                      ? "semibold"
                                      : "regular",
                                }),
                                foregroundStyle(reasonStyle),
                                monospacedDigit(),
                                lineLimit(1),
                              ]}
                            >
                              {item.projection.reason}
                            </Text>
                          )}
                        </HStack>
                      </Button>
                    </HStack>
                  );

                  return (
                    <SwipeActions
                      key={item.id}
                      modifiers={
                        item.projection.openOccurrenceCount > 1
                          ? [badge(`×${item.projection.openOccurrenceCount}`)]
                          : undefined
                      }
                    >
                      <ContextMenu>
                        <ContextMenu.Trigger>{rowContent}</ContextMenu.Trigger>
                        <ContextMenu.Items>
                          <Button
                            label="Mark done"
                            systemImage="checkmark.circle"
                            onPress={() => onCompleteTask(item)}
                          />
                          <Button
                            label="Snooze until tomorrow"
                            systemImage="sunrise"
                            onPress={() => onSnoozeTomorrow(item)}
                          />
                          <Button
                            label="Snooze 1 week"
                            systemImage="calendar.badge.clock"
                            onPress={() => onSnoozeNextWeek(item)}
                          />
                          <Button
                            label="Skip"
                            systemImage="forward.end"
                            onPress={() => onSkipTask(item)}
                          />
                        </ContextMenu.Items>
                      </ContextMenu>

                      <SwipeActions.Actions edge="leading" allowsFullSwipe>
                        <Button
                          label="Done"
                          systemImage="checkmark.circle.fill"
                          onPress={() => onCompleteTask(item)}
                          modifiers={[tint(palette.fresh)]}
                        />
                      </SwipeActions.Actions>

                      <SwipeActions.Actions
                        edge="trailing"
                        allowsFullSwipe={false}
                      >
                        <Button
                          label="Skip"
                          systemImage="forward.end"
                          onPress={() => onSkipTask(item)}
                          modifiers={[tint(palette.mutedTone)]}
                        />
                        <Button
                          label="Tomorrow"
                          systemImage="clock"
                          onPress={() => onSnoozeTomorrow(item)}
                          modifiers={[tint(palette.today)]}
                        />
                      </SwipeActions.Actions>
                    </SwipeActions>
                  );
                })}
              </Section>
            ))
        )}
      </List>
    </Host>
  );
}
