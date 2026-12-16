import { AlignLeft, Check, MoreHorizontal, Pause, Repeat } from "lucide-react";
import { useState } from "react";

import type { AreaSummary, TaskWithProjection, User } from "../lib/api";
import {
  formatTimeInTimeZone,
  terseDueLabel,
  todayPlainDate,
} from "../lib/dates";
import {
  duenessToPercent,
  duenessTone,
  isQuietBucket,
  type DuenessTone,
} from "../lib/dueness";
import { useHousehold } from "../lib/queries";
import type { TaskActions } from "../lib/useTaskActions";
import { cn } from "../ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Tooltip } from "../ui/Tooltip";
import { AreaGlyph } from "./AreaDialog";
import {
  DoneDateDialog,
  SnoozeDateDialog,
  TaskRowMenuItems,
} from "./TaskMenus";

const TONE_BG: Record<DuenessTone, string> = {
  sage: "bg-sage",
  ochre: "bg-ochre",
  terracotta: "bg-terracotta",
  stone: "bg-stone",
};

/** A 24×4 dueness bar, only for after-completion chores. */
function FreshnessBar({ task }: { task: TaskWithProjection }) {
  const { dueness, bucket } = task.projection;
  if (dueness === null || task.schedule.kind !== "after_completion") {
    return null;
  }
  return (
    <span
      aria-label={`${Math.round(dueness * 100)}% of interval elapsed`}
      className="relative hidden h-1 w-6 shrink-0 overflow-hidden rounded-full bg-subtle sm:block"
    >
      <span
        className={cn(
          "absolute inset-y-0 left-0 rounded-full",
          TONE_BG[duenessTone(dueness, bucket)],
        )}
        style={{ width: `${duenessToPercent(dueness)}%` }}
      />
    </span>
  );
}

/** "3d late" in terracotta, "Today" in ochre, otherwise a quiet date or time. */
function DueText({ task }: { task: TaskWithProjection }) {
  const householdTz = useHousehold().data?.timezone;
  const { bucket, nextDueDate, nextDueAt, reason } = task.projection;
  if (bucket === "anytime" || bucket === "completed") return null;

  const today = todayPlainDate(householdTz);
  const isTimedToday =
    nextDueAt !== null &&
    nextDueDate !== null &&
    nextDueDate.slice(0, 10) === today &&
    (bucket === "upcoming" || bucket === "due_today");
  const useDate =
    nextDueDate !== null &&
    (bucket === "overdue" ||
      bucket === "due_today" ||
      bucket === "upcoming" ||
      bucket === "scheduled" ||
      bucket === "fresh");
  const label = isTimedToday
    ? formatTimeInTimeZone(nextDueAt, householdTz)
    : useDate
      ? terseDueLabel(nextDueDate.slice(0, 10), today)
      : reason;

  return (
    <Tooltip content={reason}>
      <span
        className={cn(
          // No tabular-nums: Plus Jakarta's tabular "1" is a wide slab that
          // reads as "l". Its narrow space needs help at text-xs.
          "max-w-36 shrink-0 truncate text-right text-xs [word-spacing:0.12em]",
          bucket === "overdue"
            ? "font-medium text-terracotta"
            : bucket === "due_today"
              ? "font-medium text-ochre"
              : "text-ink-faint",
        )}
      >
        {label}
      </span>
    </Tooltip>
  );
}

/**
 * A flat 40px (48px on phones) row inside a `divide-y` list. The leading
 * circle completes immediately with an Undo toast; the rest opens the
 * inspector; the ⋯ menu holds the other lifecycle actions.
 */
export function TaskRow({
  task,
  area,
  owner,
  actions,
  selected,
  onOpen,
}: {
  task: TaskWithProjection;
  /** Pass only in cross-area views. */
  area?: AreaSummary;
  /** Pass only when the person filter is Everyone. */
  owner?: User;
  actions: TaskActions;
  selected: boolean;
  onOpen: (task: TaskWithProjection) => void;
}) {
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [doneDateOpen, setDoneDateOpen] = useState(false);
  const pending = actions.isPending(task.id);
  const { bucket, openOccurrenceCount } = task.projection;
  const completed = bucket === "completed";
  const recurring = task.schedule.kind !== "once";
  const quiet = isQuietBucket(bucket);
  const notePreview = task.notes.trim().split("\n")[0] ?? "";

  return (
    <div
      className={cn(
        "group relative flex h-12 items-center gap-3 px-4 transition-colors md:h-10",
        selected ? "bg-accent-soft/60" : "hover:bg-subtle/70",
        pending && "opacity-60",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={completed || pending}
        aria-label={
          completed ? `Mark ${task.title} not done` : `Complete ${task.title}`
        }
        disabled={pending}
        onClick={() =>
          void (completed ? actions.reopen(task) : actions.complete(task))
        }
        className={cn(
          "group/check flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
          pending
            ? "border-accent bg-accent text-accent-ink"
            : completed
              ? "border-sage bg-sage-soft text-sage hover:border-border-strong hover:bg-surface hover:text-ink-faint"
              : bucket === "overdue"
                ? "border-terracotta/70 hover:bg-terracotta-soft"
                : bucket === "due_today"
                  ? "border-ochre/70 hover:bg-ochre-soft"
                  : "border-border-strong hover:border-accent hover:bg-accent-soft",
        )}
      >
        <Check
          strokeWidth={3}
          className={cn(
            "h-3 w-3 transition-opacity",
            pending || completed
              ? "opacity-100"
              : "text-accent opacity-0 group-hover/check:opacity-100",
          )}
        />
      </button>

      <button
        type="button"
        onClick={() => onOpen(task)}
        className="flex h-full min-w-0 flex-1 items-center gap-2 text-left focus:outline-none focus-visible:underline"
      >
        <span
          className={cn(
            "truncate text-sm",
            completed
              ? "text-ink-muted line-through decoration-ink-faint/50"
              : quiet
                ? "text-ink-muted"
                : "text-ink",
          )}
        >
          {task.title}
        </span>
        {recurring && openOccurrenceCount > 1 && (
          <span className="shrink-0 font-mono text-[11px] font-medium text-terracotta tabular-nums">
            ×{openOccurrenceCount}
          </span>
        )}
        {task.paused && (
          <Pause
            aria-label="Paused"
            className="h-3 w-3 shrink-0 text-ink-faint"
          />
        )}
        {!recurring && notePreview && (
          <span className="hidden min-w-0 items-center gap-1 text-xs text-ink-faint md:flex">
            <AlignLeft className="h-3 w-3 shrink-0" />
            <span className="truncate">{notePreview}</span>
          </span>
        )}
      </button>

      {area && (
        <span className="hidden max-w-32 shrink-0 items-center gap-1 text-[11px] text-ink-faint lg:flex">
          <AreaGlyph area={area} className="h-3 w-3" />
          <span className="truncate">{area.name}</span>
        </span>
      )}
      {area && <AreaGlyph area={area} className="h-3 w-3 lg:hidden" />}

      {owner && (
        <Tooltip content={owner.displayName}>
          <span
            aria-label={`Assigned to ${owner.displayName}`}
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: owner.accentColor }}
          />
        </Tooltip>
      )}

      {recurring && (
        <Repeat
          aria-label="Repeats"
          className="h-3 w-3 shrink-0 text-ink-faint"
        />
      )}
      <FreshnessBar task={task} />
      <DueText task={task} />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`More actions for ${task.title}`}
            className="-mr-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-faint transition-opacity hover:bg-hover hover:text-ink focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <TaskRowMenuItems
            task={task}
            actions={actions}
            onPickSnoozeDate={() => setSnoozeOpen(true)}
            onPickDoneDate={() => setDoneDateOpen(true)}
          />
          {!task.archivedAt && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={() => onOpen(task)}>
            Open details
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {snoozeOpen && (
        <SnoozeDateDialog
          task={task}
          actions={actions}
          open={snoozeOpen}
          onOpenChange={setSnoozeOpen}
        />
      )}
      {doneDateOpen && (
        <DoneDateDialog
          task={task}
          actions={actions}
          open={doneDateOpen}
          onOpenChange={setDoneDateOpen}
        />
      )}
    </div>
  );
}
