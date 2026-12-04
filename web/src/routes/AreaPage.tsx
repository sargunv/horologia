import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, MoreHorizontal, Palette, Pencil, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { AreaDialog, AreaGlyph } from "../components/AreaDialog";
import { PageHeader } from "../components/PageHeader";
import { QuickAdd, type QuickAddHandle } from "../components/QuickAdd";
import {
  EmptyState,
  ListSkeleton,
  TaskSection,
  useTaskRows,
} from "../components/TaskList";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapVoid,
  type AreaSummary,
  type TaskWithProjection,
} from "../lib/api";
import { formatRelativeTime } from "../lib/dates";
import { isQuietBucket } from "../lib/dueness";
import { useAllTasksWithArchived, useAreas } from "../lib/queries";
import { byCreated, byDueDate, byUrgency } from "../lib/sort";
import { useToast } from "../lib/toast";
import { useTaskActions } from "../lib/useTaskActions";
import { useVisibleTasks } from "../lib/useVisibleTasks";
import { useInspector } from "../lib/view";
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

export function AreaPage({ areaId }: { areaId: string }) {
  const quickAdd = useRef<QuickAddHandle | null>(null);
  const areasQuery = useAreas();
  const area = areasQuery.data?.find((a) => a.id === areaId);
  const inArea = useMemo(
    () => (task: TaskWithProjection) => task.areaId === areaId,
    [areaId],
  );
  const { query, tasks, search, setSearch } = useVisibleTasks(inArea);
  const renderRows = useTaskRows({ showArea: false });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const groups = useMemo(() => {
    const due: TaskWithProjection[] = [];
    const anytime: TaskWithProjection[] = [];
    const routine: TaskWithProjection[] = [];
    const quiet: TaskWithProjection[] = [];
    for (const task of tasks) {
      const { bucket } = task.projection;
      if (
        bucket === "overdue" ||
        bucket === "due_today" ||
        bucket === "upcoming"
      ) {
        due.push(task);
      } else if (bucket === "anytime") {
        anytime.push(task);
      } else if (bucket === "scheduled" || bucket === "fresh") {
        routine.push(task);
      } else if (isQuietBucket(bucket)) {
        quiet.push(task);
      }
    }
    return {
      due: due.sort(byUrgency),
      anytime: anytime.sort(byCreated),
      routine: routine.sort(byDueDate),
      quiet: quiet.sort(byDueDate),
    };
  }, [tasks]);

  if (!area) {
    return (
      <div className="flex min-h-full flex-col">
        <PageHeader title="Area" personFilter={false} />
        {areasQuery.isLoading ? (
          <ListSkeleton />
        ) : (
          <EmptyState title="Area not found">
            It may have been deleted.
          </EmptyState>
        )}
      </div>
    );
  }

  const empty =
    groups.due.length +
      groups.anytime.length +
      groups.routine.length +
      groups.quiet.length ===
    0;

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        leading={<AreaGlyph area={area} className="h-4 w-4" />}
        title={area.name}
        search={search}
        onSearchChange={setSearch}
        onNewTask={() => quickAdd.current?.focus()}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Area options">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <span className="flex items-center gap-2">
                  <Pencil className="h-3.5 w-3.5 text-ink-faint" />
                  Rename
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setEditing(true)}>
                <span className="flex items-center gap-2">
                  <Palette className="h-3.5 w-3.5 text-ink-faint" />
                  Edit icon & colour
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                tone="danger"
                onSelect={() => setDeleting(true)}
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete area
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <QuickAdd
        ref={quickAdd}
        key={areaId}
        defaultDue={null}
        areaId={areaId}
        showAreaPicker={false}
      />

      {query.isLoading ? (
        <ListSkeleton />
      ) : query.error ? (
        <EmptyState title="Could not load tasks">
          {getErrorMessage(query.error)}
        </EmptyState>
      ) : (
        <>
          {empty && (
            <EmptyState title={search ? "No matches" : "Nothing here yet"}>
              {search
                ? "Try a different search."
                : "Add a task above, or press n."}
            </EmptyState>
          )}
          {groups.due.length > 0 && (
            <TaskSection
              title="Due"
              count={groups.due.length}
              tone={area.overdueCount > 0 ? "terracotta" : "ochre"}
            >
              {renderRows(groups.due)}
            </TaskSection>
          )}
          {groups.anytime.length > 0 && (
            <TaskSection title="Anytime" count={groups.anytime.length}>
              {renderRows(groups.anytime)}
            </TaskSection>
          )}
          {groups.routine.length > 0 && (
            <TaskSection title="Routine" count={groups.routine.length}>
              {renderRows(groups.routine)}
            </TaskSection>
          )}
          {groups.quiet.length > 0 && (
            <TaskSection
              title="Paused & quiet"
              count={groups.quiet.length}
              collapsible
              defaultOpen={false}
            >
              {renderRows(groups.quiet)}
            </TaskSection>
          )}
          <TaskSection title="Done" collapsible defaultOpen={false}>
            <DoneLog areaId={areaId} />
          </TaskSection>
        </>
      )}

      <AreaDialog open={editing} onOpenChange={setEditing} area={area} />
      <DeleteAreaDialog
        area={area}
        open={deleting}
        onOpenChange={setDeleting}
      />
    </div>
  );
}

/** Completed and archived tasks in this area, newest first. */
function DoneLog({ areaId }: { areaId: string }) {
  const query = useAllTasksWithArchived();
  const inspector = useInspector();
  const actions = useTaskActions();
  const done = useMemo(
    () =>
      (query.data ?? [])
        .filter(
          (t) =>
            t.areaId === areaId &&
            (t.archivedAt !== null || t.projection.bucket === "completed"),
        )
        .sort((a, b) =>
          (
            b.projection.lastCompletedAt ??
            b.archivedAt ??
            b.updatedAt
          ).localeCompare(
            a.projection.lastCompletedAt ?? a.archivedAt ?? a.updatedAt,
          ),
        )
        .slice(0, 30),
    [query.data, areaId],
  );

  if (query.isLoading) return <ListSkeleton rows={2} />;
  if (done.length === 0) {
    return (
      <p className="px-4 py-3 text-[13px] text-ink-faint">
        Nothing finished here yet.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {done.map((task) => {
        const when =
          task.projection.lastCompletedAt ?? task.archivedAt ?? task.updatedAt;
        const canReopen =
          task.archivedAt === null && task.projection.bucket === "completed";
        const pending = actions.isPending(task.id);
        return (
          <li
            key={task.id}
            className={cn(
              "flex h-11 items-center gap-3 px-4 transition-colors hover:bg-subtle/70 md:h-10",
              pending && "opacity-60",
            )}
          >
            {canReopen ? (
              <button
                type="button"
                role="checkbox"
                aria-checked={!pending}
                aria-label={`Mark ${task.title} not done`}
                disabled={pending}
                onClick={() => void actions.reopen(task)}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-sage/40 bg-sage-soft text-sage transition-colors hover:border-border-strong hover:bg-surface hover:text-ink-faint"
              >
                <Check className="h-3 w-3" strokeWidth={3} />
              </button>
            ) : (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sage-soft text-sage">
                <Check className="h-3 w-3" strokeWidth={3} />
              </span>
            )}
            <button
              type="button"
              onClick={() => inspector.open(task.id)}
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-left focus:outline-none focus-visible:underline"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-ink-muted line-through decoration-ink-faint/50">
                {task.title}
              </span>
              <span className="shrink-0 text-xs text-ink-faint">
                {formatRelativeTime(when)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function DeleteAreaDialog({
  area,
  open,
  onOpenChange,
}: {
  area: AreaSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const remove = useMutation({
    mutationFn: async () =>
      unwrapVoid(
        await api.DELETE("/areas/{id}", { params: { path: { id: area.id } } }),
      ),
    onSuccess: async () => {
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      ]);
      pushToast({ title: `Deleted area ${area.name}` }, 3000);
      void navigate({ to: "/areas" });
    },
    onError: (err) => {
      pushToast({
        title: "Could not delete area",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="sm"
        title={`Delete ${area.name}?`}
        description="Its tasks stay, but lose their area."
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete area
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
