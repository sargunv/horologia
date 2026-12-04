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
  background,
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
  scrollContentBackground,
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

  const toneColor = (tone: SectionTone): string => {
    if (tone === "overdue") return palette.terracotta;
    if (tone === "today") return palette.ochre;
    return palette.inkMuted;
  };

  const hasItems = sections.some((s) => s.items.length > 0);

  return (
    <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
      <List
        modifiers={[
          listStyle("insetGrouped"),
          scrollContentBackground("hidden"),
          background(palette.canvas),
          refreshable(onRefresh),
          tint(palette.accent),
        ]}
      >
        {filter && (
          <Section>
            <Picker<T>
              selection={filter.value}
              onSelectionChange={filter.onChange}
              modifiers={[
                pickerStyle("segmented"),
                tint(palette.accent),
                listRowBackground(palette.canvas),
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
            <Button
              onPress={onPressAway}
              modifiers={[
                buttonStyle("plain"),
                listRowBackground(palette.ochreSoft),
              ]}
            >
              <HStack
                alignment="center"
                spacing={10}
                modifiers={[contentShape(shapes.rectangle())]}
              >
                <Image systemName="airplane" size={16} color={palette.ochre} />
                <VStack alignment="leading" spacing={2}>
                  <Text
                    modifiers={[
                      font({ textStyle: "subheadline", weight: "semibold" }),
                      foregroundStyle(palette.ochre),
                    ]}
                  >
                    {`Away: ${activeAway.label}`}
                  </Text>
                  <Text
                    modifiers={[
                      font({ textStyle: "caption" }),
                      foregroundStyle(palette.inkMuted),
                    ]}
                  >
                    {`${formatPlainDate(activeAway.startDate)} – ${formatPlainDate(activeAway.endDate)}`}
                  </Text>
                </VStack>
                <Spacer />
                <Image
                  systemName="chevron.right"
                  size={12}
                  color={palette.ochre}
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
              modifiers={[listRowBackground(palette.canvas)]}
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
              modifiers={[listRowBackground(palette.canvas)]}
              actions={
                <Button
                  label="Try again"
                  onPress={() => void onRefresh()}
                  modifiers={[buttonStyle("bordered"), tint(palette.accent)]}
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
              modifiers={[listRowBackground(palette.canvas)]}
              actions={
                emptyActionLabel && onEmptyAction ? (
                  <Button
                    label={emptyActionLabel}
                    onPress={onEmptyAction}
                    modifiers={[
                      buttonStyle("borderedProminent"),
                      tint(palette.accent),
                    ]}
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
                        foregroundStyle(toneColor(section.tone)),
                      ]}
                    >
                      {section.title}
                    </Text>
                    <Spacer />
                    <Text
                      modifiers={[
                        font({ textStyle: "caption", weight: "medium" }),
                        foregroundStyle(palette.inkFaint),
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
                  const reasonColor =
                    bucket === "overdue"
                      ? palette.terracotta
                      : bucket === "due_today"
                        ? palette.ochre
                        : bucket === "fresh"
                          ? palette.sage
                          : palette.inkMuted;
                  const circleColor =
                    bucket === "overdue"
                      ? palette.terracotta
                      : bucket === "due_today"
                        ? palette.ochre
                        : palette.borderStrong;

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
                          color={isCompleting ? palette.accent : circleColor}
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
                                  item.paused ? palette.inkFaint : palette.ink,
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
                                  foregroundStyle(palette.inkFaint),
                                  lineLimit(1),
                                ]}
                              >
                                {subtitle}
                              </Text>
                            )}
                          </VStack>
                          <Spacer />
                          <Text
                            modifiers={[
                              font({
                                textStyle: "footnote",
                                weight:
                                  bucket === "overdue" || bucket === "due_today"
                                    ? "semibold"
                                    : "regular",
                              }),
                              foregroundStyle(reasonColor),
                              monospacedDigit(),
                              lineLimit(1),
                            ]}
                          >
                            {item.projection.reason}
                          </Text>
                        </HStack>
                      </Button>
                    </HStack>
                  );

                  return (
                    <SwipeActions
                      key={item.id}
                      modifiers={[
                        listRowBackground(palette.surface),
                        ...(item.projection.openOccurrenceCount > 1
                          ? [badge(`×${item.projection.openOccurrenceCount}`)]
                          : []),
                      ]}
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
                          modifiers={[tint(palette.sage)]}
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
                          modifiers={[tint(palette.stone)]}
                        />
                        <Button
                          label="Tomorrow"
                          systemImage="clock"
                          onPress={() => onSnoozeTomorrow(item)}
                          modifiers={[tint(palette.ochre)]}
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
