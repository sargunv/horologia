import {
  Ban,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarX,
  Check,
  Clock,
  FastForward,
  Play,
  RotateCcw,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import type { TaskWithProjection } from "../lib/api";
import {
  addDaysPlainDate,
  buildSnoozePresets,
  formatPlainDate,
  plainDateToSnoozeIso,
  todayPlainDate,
} from "../lib/dates";
import type { TaskActions } from "../lib/useTaskActions";
import { Button } from "../ui/Button";
import { Dialog, DialogContent } from "../ui/Dialog";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../ui/DropdownMenu";
import { Field, Input } from "../ui/Input";

/**
 * Which lifecycle actions make sense for a task right now. Rows, the
 * inspector and the mobile apps all offer the same set:
 *
 * - Done, optionally backdated ("Done yesterday", "Done on…")
 * - Snooze until a time, or until resumed (the `paused` flag), or Resume
 *   once it is snoozed or paused
 * - Skip for recurring tasks; Do today for one-offs not due today
 * - Remove date and Won't do for one-offs, which manage the task rather
 *   than act on today's occurrence
 */
export function taskActionState(task: TaskWithProjection) {
  const archived = task.archivedAt !== null;
  const completed = task.projection.bucket === "completed";
  const active = !archived && !completed;
  const isOnce = task.schedule.kind === "once";
  const onceDue = task.schedule.kind === "once" ? task.schedule.due : null;
  const resting = task.paused || task.projection.bucket === "snoozed";
  return {
    archived,
    completed,
    active,
    canSkip: active && !isOnce,
    canDoToday: active && isOnce && onceDue !== todayPlainDate(),
    canSnooze: active && !resting && (!isOnce || onceDue !== null),
    canResume: active && resting,
    canRemoveDate: active && isOnce && onceDue !== null,
    canWontDo: active && isOnce,
  };
}

function ItemLabel({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-2">
      <Icon className="h-3.5 w-3.5 text-ink-faint" />
      {children}
    </span>
  );
}

/** Snooze presets, "Pick a date…", and "Until I resume" (pause). */
export function SnoozeItems({
  task,
  actions,
  onPickDate,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  onPickDate: () => void;
}) {
  const presets = buildSnoozePresets();
  return (
    <>
      <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
      {presets.map((preset) => (
        <DropdownMenuItem
          key={preset.key}
          onSelect={() => void actions.snooze(task, preset.until, preset.label)}
        >
          {preset.label}
          <span className="font-mono text-[11px] text-ink-faint">
            {preset.detail}
          </span>
        </DropdownMenuItem>
      ))}
      <DropdownMenuItem onSelect={onPickDate}>Pick a date…</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => void actions.pause(task)}>
        Indefinitely
        <span className="text-[11px] text-ink-faint">Until resumed</span>
      </DropdownMenuItem>
    </>
  );
}

/** "Yesterday" and "Pick a date…" for logging a completion after the fact. */
export function DoneEarlierItems({
  task,
  actions,
  onPickDate,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  onPickDate: () => void;
}) {
  const yesterday = addDaysPlainDate(todayPlainDate(), -1);
  return (
    <>
      <DropdownMenuLabel>Done earlier</DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => void actions.complete(task, yesterday)}>
        Yesterday
        <span className="font-mono text-[11px] text-ink-faint">
          {formatPlainDate(yesterday)}
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onPickDate}>Pick a date…</DropdownMenuItem>
    </>
  );
}

/**
 * The ⋯ menu on a task row. Rows have no action bar, so this carries every
 * lifecycle action except plain Done, which is the row's checkbox.
 */
export function TaskRowMenuItems({
  task,
  actions,
  onPickSnoozeDate,
  onPickDoneDate,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  onPickSnoozeDate: () => void;
  onPickDoneDate: () => void;
}) {
  const s = taskActionState(task);
  if (s.completed && !s.archived) {
    return (
      <DropdownMenuItem onSelect={() => void actions.reopen(task)}>
        <ItemLabel icon={RotateCcw}>Mark not done</ItemLabel>
      </DropdownMenuItem>
    );
  }
  if (!s.active) return null;
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <ItemLabel icon={CalendarCheck}>Done earlier</ItemLabel>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DoneEarlierItems
            task={task}
            actions={actions}
            onPickDate={onPickDoneDate}
          />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {s.canSkip && (
        <DropdownMenuItem onSelect={() => void actions.skip(task)}>
          <ItemLabel icon={FastForward}>Skip this time</ItemLabel>
        </DropdownMenuItem>
      )}
      {s.canDoToday && <DoTodayItem task={task} actions={actions} />}
      {s.canSnooze && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ItemLabel icon={Clock}>Snooze</ItemLabel>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <SnoozeItems
              task={task}
              actions={actions}
              onPickDate={onPickSnoozeDate}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {s.canResume && (
        <DropdownMenuItem onSelect={() => void actions.resume(task)}>
          <ItemLabel icon={Play}>Resume</ItemLabel>
        </DropdownMenuItem>
      )}
      {(s.canRemoveDate || s.canWontDo) && <DropdownMenuSeparator />}
      <TaskManageItems task={task} actions={actions} />
    </>
  );
}

function DoTodayItem({
  task,
  actions,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
}) {
  return (
    <DropdownMenuItem
      onSelect={() =>
        void actions.update(
          task,
          { schedule: { kind: "once", due: todayPlainDate() } },
          {
            toast: `Moved to today: ${task.title}`,
            undoPatch: { schedule: task.schedule },
          },
        )
      }
    >
      <ItemLabel icon={CalendarDays}>Do today</ItemLabel>
    </DropdownMenuItem>
  );
}

/**
 * Actions that change the task itself rather than today's occurrence:
 * Remove date and Won't do for one-offs. The inspector puts these, plus
 * Delete, in its ⋯ menu; its action bar has the rest.
 */
export function TaskManageItems({
  task,
  actions,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
}) {
  const s = taskActionState(task);
  return (
    <>
      {s.canRemoveDate && (
        <DropdownMenuItem
          onSelect={() =>
            void actions.update(
              task,
              { schedule: { kind: "once", due: null } },
              {
                toast: `Moved to Anytime: ${task.title}`,
                undoPatch: { schedule: task.schedule },
              },
            )
          }
        >
          <ItemLabel icon={CalendarX}>Remove date</ItemLabel>
        </DropdownMenuItem>
      )}
      {s.canWontDo && (
        <DropdownMenuItem
          onSelect={() =>
            void actions.update(
              task,
              { archived: true },
              {
                toast: `Won't do: ${task.title}`,
                undoPatch: { archived: false },
              },
            )
          }
        >
          <ItemLabel icon={Ban}>Won't do</ItemLabel>
        </DropdownMenuItem>
      )}
    </>
  );
}

export function DeleteTaskItem({ onSelect }: { onSelect: () => void }) {
  return (
    <DropdownMenuItem tone="danger" onSelect={onSelect}>
      <span className="flex items-center gap-2">
        <Trash2 className="h-3.5 w-3.5" />
        Delete task
      </span>
    </DropdownMenuItem>
  );
}

/** Snooze until 9:00 on a picked date. */
export function SnoozeDateDialog({
  task,
  actions,
  open,
  onOpenChange,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [date, setDate] = useState(() => addDaysPlainDate(todayPlainDate(), 1));
  const submit = () => {
    if (!date) return;
    void actions.snooze(
      task,
      plainDateToSnoozeIso(date),
      formatPlainDate(date),
    );
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        title="Snooze until"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={submit}>
              <CalendarClock className="h-3.5 w-3.5" />
              Snooze
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={`Hide “${task.title}” until 9:00 on`}
            htmlFor={`snooze-${task.id}`}
          >
            <Input
              id={`snooze-${task.id}`}
              type="date"
              min={todayPlainDate()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Log a completion on a past date (or today). */
export function DoneDateDialog({
  task,
  actions,
  open,
  onOpenChange,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const today = todayPlainDate();
  const [date, setDate] = useState(() => addDaysPlainDate(today, -1));
  const valid = date !== "" && date <= today;
  const submit = () => {
    if (!valid) return;
    void actions.complete(task, date);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        title="When was it done?"
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" disabled={!valid} onClick={submit}>
              <Check className="h-3.5 w-3.5" />
              Mark done
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={`“${task.title}” was done on`}
            htmlFor={`done-${task.id}`}
          >
            <Input
              id={`done-${task.id}`}
              type="date"
              max={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </Field>
          {task.schedule.kind === "after_completion" && (
            <p className="mt-2 text-xs text-ink-faint">
              The next one is counted from this date.
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
