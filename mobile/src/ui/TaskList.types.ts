import type { AwayPeriod, TaskWithProjection } from "../lib/api";
import type { MaterialIconKey, SFSymbolName } from "./icons";
import type { SegmentedOption } from "./SegmentedFilter";

export type SectionTone = "overdue" | "today" | "muted";

export interface TaskListSection {
  key: string;
  title: string;
  tone: SectionTone;
  items: TaskWithProjection[];
}

export interface TaskListFilterConfig<T extends string = string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
}

export interface TaskListProps<T extends string = string> {
  sections: TaskListSection[];
  areaMap?: ReadonlyMap<string, string>;
  userMap?: ReadonlyMap<string, string>;
  loading?: boolean;
  errorMessage?: string | null;
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onPressTask: (item: TaskWithProjection) => void;
  onCompleteTask: (item: TaskWithProjection) => void;
  onSkipTask: (item: TaskWithProjection) => void;
  onSnoozeTomorrow: (item: TaskWithProjection) => void;
  onSnoozeNextWeek: (item: TaskWithProjection) => void;
  completingId?: string | null;
  filter?: TaskListFilterConfig<T>;
  activeAway?: AwayPeriod | null;
  onPressAway?: () => void;
  emptyTitle: string;
  emptyDescription: string;
  emptySystemImage: SFSymbolName;
  emptyAndroidIcon?: MaterialIconKey;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
}

export function buildTaskSubtitle(
  item: TaskWithProjection,
  areaMap?: ReadonlyMap<string, string>,
  userMap?: ReadonlyMap<string, string>,
): string | null {
  const parts: string[] = [];
  if (item.areaId && areaMap) {
    const areaName = areaMap.get(item.areaId);
    if (areaName) parts.push(areaName);
  }
  if (item.projection.effectiveAssigneeId && userMap) {
    const assignee = userMap.get(item.projection.effectiveAssigneeId);
    if (assignee) parts.push(assignee);
  }
  if (item.paused) parts.push("Paused");
  return parts.length > 0 ? parts.join(", ") : null;
}
