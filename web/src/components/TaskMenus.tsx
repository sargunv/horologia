import {
  BellOff,
  CalendarClock,
  CalendarDays,
  CalendarX,
  Clock,
  FastForward,
  Pause,
  Play,
  Ban,
} from "lucide-react";
import { useState } from "react";

import type { TaskWithProjection } from "../lib/api";
import {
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

/** Snooze presets plus "Pick a date…", as menu items. */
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
    </>
  );
}

/**
 * The row and inspector overflow actions, adapted to the task's archetype:
 * Skip only on recurring tasks, Do today / Remove date on one-offs, Won't
 * do for one-offs instead of Skip.
 */
export function TaskActionItems({
  task,
  actions,
  onPickSnoozeDate,
  includeSnooze = true,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  onPickSnoozeDate: () => void;
  includeSnooze?: boolean;
}) {
  const today = todayPlainDate();
  const isOnce = task.schedule.kind === "once";
  const onceDue = task.schedule.kind === "once" ? task.schedule.due : null;
  const snoozed = task.projection.bucket === "snoozed";

  return (
    <>
      {!isOnce && (
        <DropdownMenuItem onSelect={() => void actions.skip(task)}>
          <span className="flex items-center gap-2">
            <FastForward className="h-3.5 w-3.5 text-ink-faint" />
            Skip this time
          </span>
        </DropdownMenuItem>
      )}
      {isOnce && onceDue !== today && (
        <DropdownMenuItem
          onSelect={() =>
            void actions.update(
              task,
              { schedule: { kind: "once", due: today } },
              {
                toast: `Moved to today: ${task.title}`,
                undoPatch: { schedule: task.schedule },
              },
            )
          }
        >
          <span className="flex items-center gap-2">
            <CalendarDays className="h-3.5 w-3.5 text-ink-faint" />
            Do today
          </span>
        </DropdownMenuItem>
      )}
      {isOnce && onceDue && (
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
          <span className="flex items-center gap-2">
            <CalendarX className="h-3.5 w-3.5 text-ink-faint" />
            Remove date
          </span>
        </DropdownMenuItem>
      )}
      {snoozed && (
        <DropdownMenuItem onSelect={() => void actions.unsnooze(task)}>
          <span className="flex items-center gap-2">
            <BellOff className="h-3.5 w-3.5 text-ink-faint" />
            Unsnooze
          </span>
        </DropdownMenuItem>
      )}
      {includeSnooze && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <span className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-ink-faint" />
              Snooze
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
            <SnoozeItems
              task={task}
              actions={actions}
              onPickDate={onPickSnoozeDate}
            />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={() =>
          void actions.update(
            task,
            { paused: !task.paused },
            {
              toast: task.paused
                ? `Resumed: ${task.title}`
                : `Paused: ${task.title}`,
              undoPatch: { paused: task.paused },
            },
          )
        }
      >
        <span className="flex items-center gap-2">
          {task.paused ? (
            <Play className="h-3.5 w-3.5 text-ink-faint" />
          ) : (
            <Pause className="h-3.5 w-3.5 text-ink-faint" />
          )}
          {task.paused ? "Resume" : "Pause"}
        </span>
      </DropdownMenuItem>
      {isOnce && (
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
          <span className="flex items-center gap-2">
            <Ban className="h-3.5 w-3.5 text-ink-faint" />
            Won't do
          </span>
        </DropdownMenuItem>
      )}
    </>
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
  const [date, setDate] = useState(todayPlainDate());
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
