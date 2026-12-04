import {
  Badge,
  Box,
  Card,
  Column,
  DropdownMenu,
  DropdownMenuItem,
  FilledTonalButton,
  Host,
  Icon,
  IconButton,
  LazyColumn,
  ListItem,
  LoadingIndicator,
  PullToRefreshBox,
  Row,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Spacer,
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
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import { useState } from "react";

import { formatPlainDate } from "../lib/dates";
import { useHorologiaTheme } from "../lib/theme";
import { MATERIAL_ICONS } from "./icons";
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
  refreshing,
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
  emptyAndroidIcon = "checkCircle",
  emptyActionLabel,
  onEmptyAction,
}: TaskListProps<T>) {
  const palette = useHorologiaTheme();
  const [menuTaskId, setMenuTaskId] = useState<string | null>(null);

  const toneColor = (tone: SectionTone): string => {
    if (tone === "overdue") return palette.overdue;
    if (tone === "today") return palette.today;
    return palette.inkMuted;
  };

  const hasItems = sections.some((s) => s.items.length > 0);

  return (
    <Host style={{ flex: 1 }}>
      <PullToRefreshBox
        isRefreshing={refreshing}
        onRefresh={() => void onRefresh()}
        modifiers={[fillMaxSize(), background(palette.canvas)]}
      >
        <LazyColumn
          contentPadding={{ start: 16, end: 16, top: 8, bottom: 96 }}
          verticalArrangement={{ spacedBy: 14 }}
          modifiers={[fillMaxSize()]}
        >
          {filter && (
            <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
              {filter.options.map((opt) => (
                <SegmentedButton
                  key={opt.value}
                  selected={filter.value === opt.value}
                  onClick={() => filter.onChange(opt.value)}
                >
                  <SegmentedButton.Label>
                    <Text maxLines={1}>{opt.label}</Text>
                  </SegmentedButton.Label>
                </SegmentedButton>
              ))}
            </SingleChoiceSegmentedButtonRow>
          )}

          {activeAway && (
            <Card
              colors={{
                containerColor: palette.todaySoft,
                contentColor: palette.todaySoftInk,
              }}
              modifiers={[
                fillMaxWidth(),
                ...(onPressAway ? [clickable(onPressAway)] : []),
              ]}
            >
              <Row
                verticalAlignment="center"
                horizontalArrangement={{ spacedBy: 10 }}
                modifiers={[fillMaxWidth(), padding(14, 12, 14, 12)]}
              >
                <Icon
                  source={MATERIAL_ICONS.flight}
                  size={20}
                  tint={palette.todaySoftInk}
                />
                <Column modifiers={[weight(1)]}>
                  <Text
                    color={palette.todaySoftInk}
                    style={{ fontSize: 14, fontWeight: "600" }}
                  >
                    {`Away: ${activeAway.label}`}
                  </Text>
                  <Text color={palette.inkMuted} style={{ fontSize: 12 }}>
                    {`${formatPlainDate(activeAway.startDate)} – ${formatPlainDate(activeAway.endDate)}`}
                  </Text>
                </Column>
              </Row>
            </Card>
          )}

          {loading ? (
            <Box
              contentAlignment="center"
              modifiers={[fillMaxWidth(), padding(0, 48, 0, 48)]}
            >
              <LoadingIndicator modifiers={[size(44, 44)]} />
            </Box>
          ) : errorMessage ? (
            <Column
              horizontalAlignment="center"
              verticalArrangement={{ spacedBy: 10 }}
              modifiers={[fillMaxWidth(), padding(24, 36, 24, 36)]}
            >
              <Text
                color={palette.overdue}
                style={{ fontSize: 17, fontWeight: "600", textAlign: "center" }}
              >
                Could not reach Horologia
              </Text>
              <Text
                color={palette.inkMuted}
                style={{ fontSize: 14, textAlign: "center" }}
              >
                {errorMessage}
              </Text>
              <FilledTonalButton onClick={() => void onRefresh()}>
                <Text>Try again</Text>
              </FilledTonalButton>
            </Column>
          ) : !hasItems ? (
            <Column
              horizontalAlignment="center"
              verticalArrangement={{ spacedBy: 10 }}
              modifiers={[fillMaxWidth(), padding(24, 52, 24, 36)]}
            >
              <Box
                contentAlignment="center"
                modifiers={[
                  size(68, 68),
                  clip(Shapes.Material.SoftBurst),
                  background(palette.accentSoft),
                ]}
              >
                <Icon
                  source={MATERIAL_ICONS[emptyAndroidIcon]}
                  size={30}
                  tint={palette.accentSoftInk}
                />
              </Box>
              <Text
                color={palette.ink}
                style={{ fontSize: 19, fontWeight: "600", textAlign: "center" }}
              >
                {emptyTitle}
              </Text>
              <Text
                color={palette.inkMuted}
                style={{ fontSize: 14, textAlign: "center" }}
              >
                {emptyDescription}
              </Text>
              {emptyActionLabel && onEmptyAction && (
                <FilledTonalButton onClick={onEmptyAction}>
                  <Text>{emptyActionLabel}</Text>
                </FilledTonalButton>
              )}
            </Column>
          ) : (
            sections
              .filter((s) => s.items.length > 0)
              .map((section) => (
                <Column
                  key={section.key}
                  verticalArrangement={{ spacedBy: 2 }}
                  modifiers={[fillMaxWidth()]}
                >
                  <Row
                    verticalAlignment="center"
                    modifiers={[fillMaxWidth(), padding(4, 2, 4, 6)]}
                  >
                    <Text
                      color={toneColor(section.tone)}
                      style={{ fontSize: 14, fontWeight: "600" }}
                    >
                      {section.title}
                    </Text>
                    <Spacer modifiers={[weight(1)]} />
                    <Text
                      color={palette.inkMuted}
                      style={{ fontSize: 13, fontWeight: "500" }}
                    >
                      {String(section.items.length)}
                    </Text>
                  </Row>

                  {section.items.map((item, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === section.items.length - 1;
                    const topR = isFirst ? 20 : 4;
                    const bottomR = isLast ? 20 : 4;
                    const subtitle = buildTaskSubtitle(item, areaMap, userMap);
                    const bucket = item.projection.bucket;
                    const isCompleting = completingId === item.id;
                    const reasonColor =
                      bucket === "overdue"
                        ? palette.overdue
                        : bucket === "due_today"
                          ? palette.today
                          : palette.inkMuted;
                    const hideRedundantReason =
                      ((section.key === "today" || section.title === "Today") &&
                        item.projection.reason.toLowerCase() === "today") ||
                      item.projection.reason.toLowerCase() ===
                        section.title.toLowerCase();
                    const circleTint = isCompleting
                      ? palette.accent
                      : bucket === "overdue"
                        ? palette.overdue
                        : bucket === "due_today"
                          ? palette.today
                          : palette.borderStrong;

                    return (
                      <ListItem
                        key={item.id}
                        colors={{
                          containerColor: palette.surface,
                          contentColor: palette.ink,
                          supportingContentColor: palette.inkMuted,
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
                          clickable(() => onPressTask(item)),
                        ]}
                      >
                        <ListItem.LeadingContent>
                          <IconButton onClick={() => onCompleteTask(item)}>
                            <Icon
                              source={
                                isCompleting
                                  ? MATERIAL_ICONS.checkCircle
                                  : MATERIAL_ICONS.radioUnchecked
                              }
                              size={24}
                              tint={circleTint}
                              contentDescription={`Complete ${item.title}`}
                            />
                          </IconButton>
                        </ListItem.LeadingContent>

                        <ListItem.HeadlineContent>
                          <Text
                            color={item.paused ? palette.inkMuted : palette.ink}
                            maxLines={1}
                            overflow="ellipsis"
                            style={{ fontSize: 15, fontWeight: "500" }}
                          >
                            {item.title}
                          </Text>
                        </ListItem.HeadlineContent>

                        {subtitle && (
                          <ListItem.SupportingContent>
                            <Text
                              color={palette.inkMuted}
                              maxLines={1}
                              overflow="ellipsis"
                              style={{ fontSize: 13 }}
                            >
                              {subtitle}
                            </Text>
                          </ListItem.SupportingContent>
                        )}

                        <ListItem.TrailingContent>
                          <Row
                            verticalAlignment="center"
                            horizontalArrangement={{ spacedBy: 4 }}
                          >
                            {!hideRedundantReason && (
                              <Text
                                color={reasonColor}
                                maxLines={1}
                                style={{
                                  fontSize: 12,
                                  fontWeight:
                                    bucket === "overdue" ||
                                    bucket === "due_today"
                                      ? "600"
                                      : "400",
                                }}
                              >
                                {item.projection.reason}
                              </Text>
                            )}
                            {item.projection.openOccurrenceCount > 1 && (
                              <Badge
                                containerColor={palette.overdueSoft}
                                contentColor={palette.overdueSoftInk}
                              >
                                <Text
                                  color={palette.overdueSoftInk}
                                  style={{ fontSize: 11, fontWeight: "600" }}
                                >
                                  {`×${item.projection.openOccurrenceCount}`}
                                </Text>
                              </Badge>
                            )}
                            <DropdownMenu
                              expanded={menuTaskId === item.id}
                              onDismissRequest={() => setMenuTaskId(null)}
                            >
                              <DropdownMenu.Trigger>
                                <IconButton
                                  onClick={() => setMenuTaskId(item.id)}
                                >
                                  <Icon
                                    source={MATERIAL_ICONS.moreVert}
                                    size={18}
                                    tint={palette.inkMuted}
                                    contentDescription={`More actions for ${item.title}`}
                                  />
                                </IconButton>
                              </DropdownMenu.Trigger>
                              <DropdownMenu.Items>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setMenuTaskId(null);
                                    onSnoozeTomorrow(item);
                                  }}
                                >
                                  <DropdownMenuItem.LeadingIcon>
                                    <Icon
                                      source={MATERIAL_ICONS.schedule}
                                      size={18}
                                    />
                                  </DropdownMenuItem.LeadingIcon>
                                  <DropdownMenuItem.Text>
                                    <Text>Snooze until tomorrow</Text>
                                  </DropdownMenuItem.Text>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setMenuTaskId(null);
                                    onSnoozeNextWeek(item);
                                  }}
                                >
                                  <DropdownMenuItem.LeadingIcon>
                                    <Icon
                                      source={MATERIAL_ICONS.calendarToday}
                                      size={18}
                                    />
                                  </DropdownMenuItem.LeadingIcon>
                                  <DropdownMenuItem.Text>
                                    <Text>Snooze 1 week</Text>
                                  </DropdownMenuItem.Text>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setMenuTaskId(null);
                                    onSkipTask(item);
                                  }}
                                >
                                  <DropdownMenuItem.LeadingIcon>
                                    <Icon
                                      source={MATERIAL_ICONS.skipNext}
                                      size={18}
                                    />
                                  </DropdownMenuItem.LeadingIcon>
                                  <DropdownMenuItem.Text>
                                    <Text>Skip</Text>
                                  </DropdownMenuItem.Text>
                                </DropdownMenuItem>
                              </DropdownMenu.Items>
                            </DropdownMenu>
                          </Row>
                        </ListItem.TrailingContent>
                      </ListItem>
                    );
                  })}
                </Column>
              ))
          )}
        </LazyColumn>
      </PullToRefreshBox>
    </Host>
  );
}
