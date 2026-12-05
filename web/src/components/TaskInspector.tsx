import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Clock,
  FastForward,
  MoreHorizontal,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  CalendarDays,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  api,
  getErrorMessage,
  unwrapData,
  type Ownership,
  type TaskEvent,
  type TaskWithProjection,
  type User,
} from "../lib/api";
import {
  formatRelativeTime,
  formatTimestamp,
  todayPlainDate,
} from "../lib/dates";
import { bucketLabel } from "../lib/dueness";
import { useAreas, useTaskEvents, useTasks, useUsers } from "../lib/queries";
import { useTaskActions, type TaskActions } from "../lib/useTaskActions";
import { Badge, type BadgeTone } from "../ui/Badge";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { Dialog, DialogContent } from "../ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/DropdownMenu";
import { Segmented } from "../ui/Segmented";
import { Select } from "../ui/Select";
import { ScheduleEditor, describeSchedule } from "./ScheduleEditor";
import {
  DeleteTaskItem,
  DoneDateDialog,
  DoneEarlierItems,
  SnoozeDateDialog,
  SnoozeItems,
  TaskManageItems,
  taskActionState,
} from "./TaskMenus";

function bucketTone(task: TaskWithProjection): BadgeTone {
  switch (task.projection.bucket) {
    case "overdue":
      return "terracotta";
    case "due_today":
      return "ochre";
    case "upcoming":
      return "accent";
    case "completed":
      return "sage";
    case "anytime":
    case "scheduled":
    case "fresh":
      return "neutral";
    default:
      return "stone";
  }
}

/** The task: from the live list when possible, else fetched (e.g. archived). */
function useInspectedTask(taskId: string) {
  const live = useTasks().data?.find((t) => t.id === taskId);
  const detail = useQuery({
    queryKey: ["tasks", "detail", taskId],
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks/{id}", { params: { path: { id: taskId } } }),
      ),
    enabled: live === undefined,
    retry: false,
  });
  return {
    task: live ?? detail.data,
    loading: detail.isLoading,
    error: detail.error,
  };
}

/**
 * Read-first task details with edit in place: title and notes save as you
 * go, area and owner save on change, and the schedule has its own editor.
 * Renders as the desktop split pane or inside the tablet/phone drawer.
 */
export function TaskInspector({
  taskId,
  editSchedule,
  onClose,
}: {
  taskId: string;
  editSchedule: boolean;
  onClose: () => void;
}) {
  const { task, loading, error } = useInspectedTask(taskId);
  const actions = useTaskActions();

  if (!task) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="text-[13px] text-ink-faint">
            {loading ? "Loading…" : "Task not found"}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        {error !== null && !loading && (
          <p className="px-4 py-3 text-[13px] text-ink-muted">
            {getErrorMessage(error)}
          </p>
        )}
      </div>
    );
  }

  return (
    <InspectorBody
      key={task.id}
      task={task}
      actions={actions}
      editSchedule={editSchedule}
      onClose={onClose}
    />
  );
}

function InspectorBody({
  task,
  actions,
  editSchedule,
  onClose,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
  editSchedule: boolean;
  onClose: () => void;
}) {
  const areas = useAreas().data ?? [];
  const allUsers = useUsers().data ?? [];
  const assignedIds = new Set<string>(
    task.ownership.kind === "fixed"
      ? [task.ownership.userId]
      : task.ownership.kind === "rotating"
        ? task.ownership.userIds
        : [],
  );
  const assignableUsers = allUsers.filter(
    (u) => !u.disabled || assignedIds.has(u.id),
  );
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [doneDateOpen, setDoneDateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(editSchedule);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const state = taskActionState(task);
  const { archived, completed } = state;
  const recurring = task.schedule.kind !== "once";
  const hasManageItems = state.canRemoveDate || state.canWontDo;

  useEffect(() => {
    if (editSchedule) setScheduleOpen(true);
  }, [editSchedule]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <Badge tone={bucketTone(task)}>
          {archived ? "Archived" : bucketLabel(task.projection.bucket)}
        </Badge>
        {recurring && (
          <Repeat aria-label="Repeats" className="h-3.5 w-3.5 text-ink-faint" />
        )}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More actions">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {hasManageItems && (
              <>
                <TaskManageItems task={task} actions={actions} />
                <DropdownMenuSeparator />
              </>
            )}
            {archived && (
              <>
                <DropdownMenuItem
                  onSelect={() =>
                    void actions.update(
                      task,
                      { archived: false },
                      { toast: `Restored: ${task.title}` },
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <RotateCcw className="h-3.5 w-3.5 text-ink-faint" />
                    Restore
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DeleteTaskItem onSelect={() => setConfirmDelete(true)} />
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close details"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3 px-4 pt-4 pb-3">
          <TitleField task={task} actions={actions} />
          <p className="text-[13px] text-ink-muted">{task.projection.reason}</p>

          {!archived && completed && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={actions.isPending(task.id)}
                onClick={() => void actions.reopen(task)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Mark not done
              </Button>
            </div>
          )}

          {state.active && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex">
                <Button
                  variant="primary"
                  size="sm"
                  className="rounded-r-none"
                  disabled={actions.isPending(task.id)}
                  onClick={() => void actions.complete(task)}
                >
                  <Check className="h-3.5 w-3.5" />
                  Done
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="primary"
                      size="sm"
                      aria-label="Done earlier"
                      disabled={actions.isPending(task.id)}
                      className="rounded-l-none border-l-accent-ink/25 px-1.5"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DoneEarlierItems
                      task={task}
                      actions={actions}
                      onPickDate={() => setDoneDateOpen(true)}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {state.canSnooze && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="secondary" size="sm">
                      <Clock className="h-3.5 w-3.5" />
                      Snooze
                      <ChevronDown className="h-3 w-3 text-ink-faint" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <SnoozeItems
                      task={task}
                      actions={actions}
                      onPickDate={() => setSnoozeOpen(true)}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {state.canResume && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={actions.isPending(task.id)}
                  onClick={() => void actions.resume(task)}
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </Button>
              )}
              {state.canSkip && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={actions.isPending(task.id)}
                  onClick={() => void actions.skip(task)}
                >
                  <FastForward className="h-3.5 w-3.5" />
                  Skip
                </Button>
              )}
              {state.canDoToday && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={actions.isPending(task.id)}
                  onClick={() =>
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
                  <CalendarDays className="h-3.5 w-3.5" />
                  Do today
                </Button>
              )}
            </div>
          )}
        </div>

        <dl className="grid grid-cols-[72px_1fr] items-center gap-x-3 gap-y-2 border-t border-border px-4 py-3 text-[13px]">
          <dt className="text-ink-faint">Area</dt>
          <dd>
            <Select
              size="sm"
              ariaLabel="Area"
              value={task.areaId ?? "__none__"}
              onValueChange={(v) => {
                const areaId = v === "__none__" ? null : v;
                if (areaId !== task.areaId) {
                  void actions.update(task, { areaId }, { quiet: true });
                }
              }}
              options={[
                { value: "__none__", label: "No area" },
                ...areas.map((a) => ({ value: a.id, label: a.name })),
              ]}
              className="max-w-56"
            />
          </dd>
          {assignableUsers.length > 0 && (
            <>
              <dt className="self-start pt-1 text-ink-faint">Owner</dt>
              <dd>
                <OwnerField
                  task={task}
                  users={assignableUsers}
                  actions={actions}
                />
              </dd>
            </>
          )}
        </dl>

        <section className="border-t border-border px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-muted">Schedule</h3>
            {!scheduleOpen && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setScheduleOpen(true)}
              >
                <Pencil className="h-3 w-3" />
                Edit schedule
              </Button>
            )}
          </div>
          {scheduleOpen ? (
            <ScheduleEditor
              task={task}
              suggestRepeat={editSchedule}
              saving={savingSchedule}
              onCancel={() => setScheduleOpen(false)}
              onSave={(schedule, modifiers) => {
                setSavingSchedule(true);
                void actions
                  .update(
                    task,
                    { schedule, modifiers },
                    { toast: "Schedule saved", quiet: true },
                  )
                  .then((saved) => {
                    setSavingSchedule(false);
                    if (saved) setScheduleOpen(false);
                  });
              }}
            />
          ) : (
            <p className="flex items-center gap-2 text-sm text-ink">
              {recurring && <Repeat className="h-3.5 w-3.5 text-ink-faint" />}
              {describeSchedule(task.schedule)}
            </p>
          )}
        </section>

        <section className="border-t border-border px-4 py-3">
          <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Notes</h3>
          <NotesField task={task} actions={actions} />
        </section>

        <section className="border-t border-border px-4 py-3">
          <h3 className="mb-1.5 text-xs font-semibold text-ink-muted">
            Activity
          </h3>
          <ActivitySnippet
            taskId={task.id}
            users={allUsers}
            actions={actions}
          />
        </section>
      </div>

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
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          size="sm"
          title="Delete task?"
          description={`“${task.title}” and its history will be removed. This can't be undone.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  void actions.remove(task).then((ok) => {
                    setConfirmDelete(false);
                    if (ok) onClose();
                  });
                }}
              >
                Delete
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}

function TitleField({
  task,
  actions,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
}) {
  const [value, setValue] = useState(task.title);
  useEffect(() => setValue(task.title), [task.title]);
  const commit = () => {
    const clean = value.trim();
    if (!clean) {
      setValue(task.title);
      return;
    }
    if (clean !== task.title) {
      void actions.update(task, { title: clean }, { quiet: true });
    }
  };
  return (
    <input
      value={value}
      aria-label="Title"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setValue(task.title);
          e.currentTarget.blur();
        }
      }}
      className="-mx-1.5 rounded-md bg-transparent px-1.5 py-0.5 text-lg font-semibold text-ink hover:bg-subtle/70 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/15"
    />
  );
}

/** Plain-text notes that autosave after a pause, on blur, and on unmount. */
function NotesField({
  task,
  actions,
}: {
  task: TaskWithProjection;
  actions: TaskActions;
}) {
  const [value, setValue] = useState(task.notes);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const valueRef = useRef(task.notes);
  const lastSaved = useRef(task.notes);
  const mountedRef = useRef(true);
  const taskRef = useRef(task);
  const actionsRef = useRef(actions);

  useEffect(() => {
    taskRef.current = task;
    actionsRef.current = actions;
  });

  useEffect(() => {
    if (
      task.notes !== lastSaved.current &&
      valueRef.current === lastSaved.current
    ) {
      valueRef.current = task.notes;
      lastSaved.current = task.notes;
      setValue(task.notes);
    }
  }, [task.notes]);

  const flush = () => {
    const draft = valueRef.current;
    if (draft === lastSaved.current) return;
    if (mountedRef.current) setStatus("saving");
    void actionsRef.current
      .update(taskRef.current, { notes: draft }, { quiet: true })
      .then((saved) => {
        if (saved) {
          lastSaved.current = draft;
          if (mountedRef.current && valueRef.current === draft) {
            setStatus("saved");
          }
        } else if (mountedRef.current) {
          setStatus("idle");
        }
      });
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      flush();
    };
  }, []);

  useEffect(() => {
    if (value === lastSaved.current) return;
    const timer = window.setTimeout(flush, 700);
    return () => window.clearTimeout(timer);
  }, [value]);

  return (
    <div className="relative">
      <textarea
        value={value}
        aria-label="Notes"
        onChange={(e) => {
          valueRef.current = e.target.value;
          setValue(e.target.value);
          setStatus("idle");
        }}
        onBlur={flush}
        placeholder="Add notes…"
        rows={Math.min(10, Math.max(3, value.split("\n").length + 1))}
        className="-mx-1.5 w-[calc(100%+0.75rem)] resize-none rounded-md bg-transparent px-1.5 py-1 text-sm leading-relaxed text-ink placeholder:text-ink-faint hover:bg-subtle/70 focus:bg-surface focus:ring-2 focus:ring-accent/15 focus:outline-none"
      />
      {status !== "idle" && (
        <span className="absolute right-0 -bottom-4 text-[11px] text-ink-faint">
          {status === "saving" ? "Saving…" : "Saved"}
        </span>
      )}
    </div>
  );
}

type OwnerMode = "unassigned" | "rotating" | string;

/** Anyone | <person> | Take turns, with an ordered chip toggle for rotation. */
function OwnerField({
  task,
  users,
  actions,
}: {
  task: TaskWithProjection;
  users: ReadonlyArray<User>;
  actions: TaskActions;
}) {
  const own = task.ownership;
  const mode: OwnerMode =
    own.kind === "fixed"
      ? own.userId
      : own.kind === "rotating"
        ? "rotating"
        : "unassigned";
  const save = (ownership: Ownership) =>
    void actions.update(task, { ownership }, { quiet: true });

  const rotation = own.kind === "rotating" ? own.userIds : [];
  const nextUp =
    own.kind === "rotating" && own.userIds.length > 0
      ? users.find(
          (u) => u.id === own.userIds[own.nextIndex % own.userIds.length],
        )
      : undefined;

  const options = [
    { value: "unassigned", label: "Anyone" },
    ...users.map((u) => ({
      value: u.id,
      label: (
        <>
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: u.accentColor }}
          />
          {u.displayName}
        </>
      ),
    })),
    ...(users.length > 1 ? [{ value: "rotating", label: "Take turns" }] : []),
  ];

  return (
    <div className="flex flex-col gap-2">
      <Segmented<OwnerMode>
        size="xs"
        ariaLabel="Owner"
        value={mode}
        className="max-w-full self-start overflow-x-auto"
        onChange={(next) => {
          if (next === mode) return;
          if (next === "unassigned") save({ kind: "unassigned" });
          else if (next === "rotating")
            save({
              kind: "rotating",
              userIds: users.map((u) => u.id),
              nextIndex: 0,
            });
          else save({ kind: "fixed", userId: next });
        }}
        options={options}
      />
      {own.kind === "rotating" && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1">
            {users.map((u) => {
              const idx = rotation.indexOf(u.id);
              const included = idx >= 0;
              return (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={included}
                  onClick={() => {
                    const userIds = included
                      ? rotation.filter((id) => id !== u.id)
                      : [...rotation, u.id];
                    if (userIds.length === 0) return;
                    save({
                      kind: "rotating",
                      userIds,
                      nextIndex: own.nextIndex % userIds.length,
                    });
                  }}
                  className={cn(
                    "inline-flex h-6 items-center gap-1.5 rounded-md border px-1.5 text-[11px] font-medium transition-colors",
                    included
                      ? "border-accent/40 bg-accent-soft text-ink"
                      : "border-dashed border-border text-ink-faint hover:text-ink",
                  )}
                >
                  {included && (
                    <span className="font-mono text-ink-faint tabular-nums">
                      {idx + 1}
                    </span>
                  )}
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: u.accentColor }}
                  />
                  {u.displayName}
                </button>
              );
            })}
          </div>
          {nextUp && (
            <p className="text-xs text-ink-faint">
              Next up:{" "}
              <span className="text-ink-muted">{nextUp.displayName}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function eventVerb(event: TaskEvent): string {
  switch (event.kind) {
    case "completed":
      return "Done";
    case "skipped":
      return "Skipped";
    case "snoozed":
      return "Snoozed";
    case "unsnoozed":
      return "Unsnoozed";
    case "rule_triggered":
      return "Rule ran";
    case "created":
      return "Created";
  }
}

function ActivitySnippet({
  taskId,
  users,
  actions,
}: {
  taskId: string;
  users: ReadonlyArray<User>;
  actions: TaskActions;
}) {
  const events = useTaskEvents(taskId, 6);
  const list = events.data ?? [];
  if (events.isLoading) {
    return <div className="h-8 animate-pulse rounded bg-subtle" />;
  }
  if (list.length === 0) {
    return <p className="text-[13px] text-ink-faint">No activity yet.</p>;
  }
  return (
    <ol className="flex flex-col gap-1">
      {list.map((ev) => {
        const actor = users.find((u) => u.id === ev.actorUserId);
        const undoable =
          !ev.undoneAt &&
          (ev.kind === "completed" ||
            ev.kind === "skipped" ||
            ev.kind === "snoozed");
        return (
          <li
            key={ev.id}
            className={cn(
              "flex items-center gap-2 text-[13px]",
              ev.undoneAt && "text-ink-faint line-through",
            )}
          >
            <span className="text-ink">{eventVerb(ev)}</span>
            {actor && (
              <span className="text-ink-muted">by {actor.displayName}</span>
            )}
            <span
              className="ml-auto shrink-0 text-xs text-ink-faint"
              title={formatTimestamp(ev.occurredAt)}
            >
              {formatRelativeTime(ev.occurredAt)}
            </span>
            {undoable && (
              <button
                type="button"
                onClick={() => void actions.undo(ev.taskId, ev.id)}
                className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-accent transition-colors hover:bg-accent-soft"
              >
                Undo
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}
