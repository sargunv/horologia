import {
  BellOff,
  Calendar,
  Check,
  Clock,
  FastForward,
  MoreHorizontal,
  Pause,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";

import type { AreaSummary, TaskWithProjection, User } from "../lib/api";
import {
  buildSnoozePresets,
  plainDateToSnoozeIso,
  todayPlainDate,
} from "../lib/dates";
import { bucketLabel, getDuenessTone } from "../lib/dueness";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Dialog, DialogContent } from "../ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { DuenessSpine } from "../ui/DuenessMeter";
import { Field, Input } from "../ui/Input";
import { Tooltip } from "../ui/Tooltip";
import { AreaIcon } from "./AreaIcon";

export function TaskRow({
  task,
  area,
  assignee,
  isPendingAction,
  onComplete,
  onSkip,
  onSnooze,
  onUnsnooze,
  onSelect,
}: {
  task: TaskWithProjection;
  area: AreaSummary | undefined;
  assignee: User | undefined;
  isPendingAction: boolean;
  onComplete: (task: TaskWithProjection) => void;
  onSkip: (task: TaskWithProjection) => void;
  onSnooze: (task: TaskWithProjection, untilIso: string, label: string) => void;
  onUnsnooze: (task: TaskWithProjection) => void;
  onSelect: (task: TaskWithProjection) => void;
}) {
  const [pickDateOpen, setPickDateOpen] = useState(false);
  const [customDate, setCustomDate] = useState(todayPlainDate());
  const { projection } = task;
  const tone = getDuenessTone(projection.dueness, projection.bucket);
  const presets = buildSnoozePresets();

  const duenessBadge = `${Math.round(projection.dueness * 100)}%`;

  return (
    <>
      <div
        className={`group flex items-center gap-3.5 rounded-2xl border border-border bg-surface px-3.5 py-3 shadow-[var(--shadow-sm)] transition-colors hover:border-border-strong sm:px-4 ${
          isPendingAction ? "opacity-55" : ""
        }`}
      >
        <Tooltip
          content={`${bucketLabel(projection.bucket)} — dueness ${duenessBadge}`}
        >
          <div className="py-0.5">
            <DuenessSpine
              dueness={projection.dueness}
              bucket={projection.bucket}
            />
          </div>
        </Tooltip>

        {/* Main clickable body */}
        <button
          type="button"
          onClick={() => onSelect(task)}
          className="flex min-w-0 flex-1 flex-col gap-1 text-left focus:outline-none"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[15px] font-medium leading-snug text-ink group-hover:text-accent">
              {task.title}
            </span>
            {projection.openOccurrenceCount > 1 && (
              <Badge tone="terracotta" className="font-mono tabular-nums">
                {projection.openOccurrenceCount} owed
              </Badge>
            )}
            {task.paused && (
              <Badge tone="stone">
                <Pause className="h-3 w-3" />
                Paused
              </Badge>
            )}
            {projection.bucket === "snoozed" && (
              <Badge tone="stone">
                <BellOff className="h-3 w-3" />
                Snoozed
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span
              className={
                tone === "overdue"
                  ? "font-medium text-terracotta"
                  : tone === "approaching"
                    ? "font-medium text-ochre"
                    : "text-ink-muted"
              }
            >
              {projection.reason}
            </span>

            {area && (
              <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                <AreaIcon
                  name={area.icon}
                  className="h-3 w-3"
                  style={{ color: area.color }}
                />
                {area.name}
              </span>
            )}

            {assignee && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: assignee.accentColor }}
                />
                {assignee.displayName}
              </span>
            )}
          </div>
        </button>

        {/* Quick actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant={
              tone === "overdue" || tone === "approaching"
                ? "primary"
                : "secondary"
            }
            size="sm"
            disabled={isPendingAction}
            onClick={() => onComplete(task)}
            aria-label={`Mark ${task.title} done`}
            className="h-8.5 rounded-xl px-3"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Done</span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                disabled={isPendingAction}
                aria-label={`More actions for ${task.title}`}
                className="h-8.5 w-8.5 rounded-xl"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onSkip(task)}>
                <span className="flex items-center gap-2">
                  <FastForward className="h-3.5 w-3.5 text-ink-faint" />
                  Skip this occurrence
                </span>
              </DropdownMenuItem>

              {projection.bucket === "snoozed" && (
                <DropdownMenuItem onSelect={() => onUnsnooze(task)}>
                  <span className="flex items-center gap-2">
                    <RotateCcw className="h-3.5 w-3.5 text-accent" />
                    Unsnooze now
                  </span>
                </DropdownMenuItem>
              )}

              <DropdownMenuSeparator />
              <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
              {presets.map((preset) => (
                <DropdownMenuItem
                  key={preset.key}
                  onSelect={() => onSnooze(task, preset.until, preset.label)}
                >
                  <span className="flex items-center gap-2">
                    <Clock className="h-3.5 w-3.5 text-ink-faint" />
                    {preset.label}
                  </span>
                  <span className="font-mono text-[11px] text-ink-faint">
                    {preset.detail}
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => setPickDateOpen(true)}>
                <span className="flex items-center gap-2">
                  <Calendar className="h-3.5 w-3.5 text-ink-faint" />
                  Pick a date…
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Dialog open={pickDateOpen} onOpenChange={setPickDateOpen}>
        <DialogContent
          size="sm"
          title="Snooze until date"
          description={`Hide “${task.title}” until 9:00 AM on the date you pick.`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customDate) return;
              onSnooze(task, plainDateToSnoozeIso(customDate), customDate);
              setPickDateOpen(false);
            }}
            className="flex flex-col gap-4"
          >
            <Field label="Wake date" htmlFor={`snooze-date-${task.id}`}>
              <Input
                id={`snooze-date-${task.id}`}
                type="date"
                min={todayPlainDate()}
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                required
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPickDateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Snooze task
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
