import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import { AreaIcon } from "../components/AreaIcon";
import { TaskEditorDialog } from "../components/TaskEditorDialog";
import { TaskRow } from "../components/TaskRow";
import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  type TaskWithProjection,
} from "../lib/api";
import { formatTodayHeading } from "../lib/dates";
import { isQuietBucket } from "../lib/dueness";
import { useToast } from "../lib/toast";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

export function FocusPage({ initialAreaId }: { initialAreaId?: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [personFilter, setPersonFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState("");
  const [quietOpen, setQuietOpen] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const [editorState, setEditorState] = useState<{
    open: boolean;
    task: TaskWithProjection | null;
  }>({ open: false, task: null });

  const selectedAreaId = initialAreaId ?? "all";

  const authQuery = useQuery({
    queryKey: queryKeys.authStatus,
    queryFn: async () => unwrapData(await api.GET("/auth/status")),
    staleTime: 60_000,
  });

  const tasksQuery = useQuery({
    queryKey: queryKeys.tasks({ includePaused: true }),
    queryFn: async () =>
      unwrapData(
        await api.GET("/tasks", {
          params: { query: { includePaused: true, includeArchived: false } },
        }),
      ),
  });

  const areasQuery = useQuery({
    queryKey: queryKeys.areas,
    queryFn: async () => unwrapData(await api.GET("/areas")),
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.users,
    queryFn: async () => unwrapData(await api.GET("/users")),
  });

  const currentUser = authQuery.data?.user ?? null;
  const tasks = tasksQuery.data ?? [];
  const areas = areasQuery.data ?? [];
  const users = usersQuery.data ?? [];

  const areaMap = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const markPending = (id: string, active: boolean) => {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const invalidateAfterTaskChange = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
  };

  const undoMutation = useMutation({
    mutationFn: async ({
      taskId,
      eventId,
    }: {
      taskId: string;
      eventId: string;
    }) => {
      const res = await api.POST("/tasks/{id}/undo", {
        params: { path: { id: taskId } },
        body: { eventId },
      });
      return unwrapData(res);
    },
    onSuccess: async (restored) => {
      await invalidateAfterTaskChange();
      pushToast({ title: `Undid action on “${restored.title}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not undo",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const completeMutation = useMutation({
    mutationFn: async (task: TaskWithProjection) => {
      markPending(task.id, true);
      try {
        const res = await api.POST("/tasks/{id}/complete", {
          params: { path: { id: task.id } },
          body: {},
        });
        return unwrapData(res);
      } finally {
        markPending(task.id, false);
      }
    },
    onSuccess: async (result) => {
      await invalidateAfterTaskChange();
      const ruleNote =
        result.triggeredRules.length > 0
          ? `${result.triggeredRules.length} rule${result.triggeredRules.length === 1 ? "" : "s"} ran.`
          : result.task.projection.reason;
      pushToast({
        title: `Completed “${result.task.title}”`,
        description: ruleNote,
        action: {
          label: "Undo",
          onClick: () => {
            undoMutation.mutate({
              taskId: result.task.id,
              eventId: result.event.id,
            });
          },
        },
      });
    },
    onError: (err) => {
      pushToast({
        title: "Could not complete task",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const skipMutation = useMutation({
    mutationFn: async (task: TaskWithProjection) => {
      markPending(task.id, true);
      try {
        const res = await api.POST("/tasks/{id}/skip", {
          params: { path: { id: task.id } },
          body: {},
        });
        return unwrapData(res);
      } finally {
        markPending(task.id, false);
      }
    },
    onSuccess: async (result) => {
      await invalidateAfterTaskChange();
      pushToast({
        title: `Skipped “${result.task.title}”`,
        description: result.task.projection.reason,
        action: {
          label: "Undo",
          onClick: () => {
            undoMutation.mutate({
              taskId: result.task.id,
              eventId: result.event.id,
            });
          },
        },
      });
    },
    onError: (err) => {
      pushToast({
        title: "Could not skip task",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const snoozeMutation = useMutation({
    mutationFn: async ({
      task,
      until,
      label,
    }: {
      task: TaskWithProjection;
      until: string;
      label: string;
    }) => {
      markPending(task.id, true);
      try {
        const res = await api.POST("/tasks/{id}/snooze", {
          params: { path: { id: task.id } },
          body: { until },
        });
        return { data: unwrapData(res), label };
      } finally {
        markPending(task.id, false);
      }
    },
    onSuccess: async ({ data, label }) => {
      await invalidateAfterTaskChange();
      pushToast({
        title: `Snoozed “${data.task.title}”`,
        description: `Until ${label}`,
        action: {
          label: "Undo",
          onClick: () => {
            undoMutation.mutate({
              taskId: data.task.id,
              eventId: data.event.id,
            });
          },
        },
      });
    },
    onError: (err) => {
      pushToast({
        title: "Could not snooze task",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const unsnoozeMutation = useMutation({
    mutationFn: async (task: TaskWithProjection) => {
      markPending(task.id, true);
      try {
        const res = await api.POST("/tasks/{id}/unsnooze", {
          params: { path: { id: task.id } },
        });
        return unwrapData(res);
      } finally {
        markPending(task.id, false);
      }
    },
    onSuccess: async (updated) => {
      await invalidateAfterTaskChange();
      pushToast({ title: `Unsnoozed “${updated.title}”` });
    },
    onError: (err) => {
      pushToast({
        title: "Could not unsnooze task",
        description: getErrorMessage(err),
        tone: "error",
      });
    },
  });

  const setAreaFilter = (areaId: string) => {
    void navigate({
      to: "/",
      search: { area: areaId === "all" ? undefined : areaId },
      replace: true,
    });
  };

  // Person pills: Everyone, Mine, Partner / other household members
  const otherUsers = useMemo(
    () => users.filter((u) => u.id !== currentUser?.id),
    [users, currentUser?.id],
  );

  const filteredTasks = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return tasks.filter((task) => {
      if (selectedAreaId !== "all" && task.areaId !== selectedAreaId) {
        return false;
      }
      if (personFilter === "mine" && currentUser) {
        if (task.projection.effectiveAssigneeId !== currentUser.id) {
          return false;
        }
      } else if (personFilter !== "all") {
        if (task.projection.effectiveAssigneeId !== personFilter) {
          return false;
        }
      }
      if (query) {
        const areaName = task.areaId
          ? (areaMap.get(task.areaId)?.name ?? "")
          : "";
        const haystack =
          `${task.title} ${task.notes} ${areaName} ${task.projection.reason}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [tasks, selectedAreaId, personFilter, currentUser, searchText, areaMap]);

  const groups = useMemo(() => {
    const overdue: TaskWithProjection[] = [];
    const dueToday: TaskWithProjection[] = [];
    const upcoming: TaskWithProjection[] = [];
    const quiet: TaskWithProjection[] = [];

    for (const task of filteredTasks) {
      const b = task.projection.bucket;
      if (b === "overdue") overdue.push(task);
      else if (b === "due_today") dueToday.push(task);
      else if (b === "upcoming") upcoming.push(task);
      else if (isQuietBucket(b)) quiet.push(task);
    }

    const byDuenessDesc = (a: TaskWithProjection, b: TaskWithProjection) =>
      b.projection.dueness - a.projection.dueness;

    overdue.sort(byDuenessDesc);
    dueToday.sort(byDuenessDesc);
    upcoming.sort(byDuenessDesc);
    quiet.sort(byDuenessDesc);

    return { overdue, dueToday, upcoming, quiet };
  }, [filteredTasks]);

  const activeCount = groups.overdue.length + groups.dueToday.length;

  const renderTaskList = (list: ReadonlyArray<TaskWithProjection>) => (
    <div className="flex flex-col gap-2">
      {list.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          area={task.areaId ? areaMap.get(task.areaId) : undefined}
          assignee={
            task.projection.effectiveAssigneeId
              ? userMap.get(task.projection.effectiveAssigneeId)
              : undefined
          }
          isPendingAction={pendingIds.has(task.id)}
          onComplete={(t) => completeMutation.mutate(t)}
          onSkip={(t) => skipMutation.mutate(t)}
          onSnooze={(t, until, label) =>
            snoozeMutation.mutate({ task: t, until, label })
          }
          onUnsnooze={(t) => unsnoozeMutation.mutate(t)}
          onSelect={(t) => setEditorState({ open: true, task: t })}
        />
      ))}
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-8 sm:py-9">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-ink-faint">{formatTodayHeading()}</p>
          <h1 className="mt-1 font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
            Focus
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            {tasksQuery.isLoading
              ? "Checking your household rhythm…"
              : activeCount === 0
                ? "Everything urgent is taken care of."
                : `${groups.overdue.length > 0 ? `${groups.overdue.length} needing attention` : ""}${
                    groups.overdue.length > 0 && groups.dueToday.length > 0
                      ? ", "
                      : ""
                  }${groups.dueToday.length > 0 ? `${groups.dueToday.length} due today` : ""}.`}
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={() => setEditorState({ open: true, task: null })}
        >
          <Plus className="h-4 w-4" />
          New task
        </Button>
      </div>

      {/* Fast filter bar */}
      <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-border bg-surface/80 p-3.5 shadow-[var(--shadow-sm)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Person filter pills */}
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter by person"
          >
            <FilterPill
              active={personFilter === "all"}
              onClick={() => setPersonFilter("all")}
            >
              Everyone
            </FilterPill>
            {currentUser && (
              <FilterPill
                active={personFilter === "mine"}
                onClick={() => setPersonFilter("mine")}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: currentUser.accentColor }}
                />
                Mine
              </FilterPill>
            )}
            {otherUsers.map((member) => (
              <FilterPill
                key={member.id}
                active={personFilter === member.id}
                onClick={() => setPersonFilter(member.id)}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: member.accentColor }}
                />
                {otherUsers.length === 1
                  ? `${member.displayName}`
                  : member.displayName}
              </FilterPill>
            ))}
          </div>

          {/* Search input */}
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter tasks…"
              aria-label="Filter tasks"
              className="h-8.5 w-full rounded-xl border border-border bg-canvas pr-8 pl-8.5 text-xs text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-faint hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Area filter pills */}
        {areas.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2.5"
            role="group"
            aria-label="Filter by area"
          >
            <FilterPill
              active={selectedAreaId === "all"}
              onClick={() => setAreaFilter("all")}
            >
              All areas
            </FilterPill>
            {areas.map((area) => (
              <FilterPill
                key={area.id}
                active={selectedAreaId === area.id}
                onClick={() => setAreaFilter(area.id)}
              >
                <AreaIcon
                  name={area.icon}
                  className="h-3 w-3"
                  style={{
                    color:
                      selectedAreaId === area.id ? "currentColor" : area.color,
                  }}
                />
                {area.name}
              </FilterPill>
            ))}
          </div>
        )}
      </div>

      {/* Main grouped sections */}
      {tasksQuery.isLoading ? (
        <div className="mt-6 flex flex-col gap-2.5">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-18 animate-pulse rounded-2xl border border-border bg-surface/60"
            />
          ))}
        </div>
      ) : tasksQuery.error ? (
        <div className="mt-6 rounded-2xl border border-terracotta/30 bg-terracotta-soft p-5 text-sm text-terracotta">
          Could not load tasks: {getErrorMessage(tasksQuery.error)}
        </div>
      ) : tasks.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-12 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-accent" />
          <h2 className="mt-3 font-display text-xl font-medium text-ink">
            Start your household rhythm
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-muted">
            Add your first recurring chore, seasonal reminder, or bill—Horologia
            will keep track of dueness and rotation for you.
          </p>
          <Button
            variant="primary"
            className="mt-5"
            onClick={() => setEditorState({ open: true, task: null })}
          >
            <Plus className="h-4 w-4" />
            Add your first task
          </Button>
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-border bg-surface px-6 py-10 text-center">
          <p className="text-sm font-medium text-ink">
            No tasks match these filters
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            Try switching back to Everyone or clearing your search.
          </p>
          <Button
            variant="soft"
            size="sm"
            className="mt-4"
            onClick={() => {
              setPersonFilter("all");
              setAreaFilter("all");
              setSearchText("");
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div className="mt-7 flex flex-col gap-8">
          {groups.overdue.length > 0 && (
            <section aria-labelledby="section-overdue">
              <SectionHeading
                id="section-overdue"
                title="Needs attention"
                count={groups.overdue.length}
                tone="terracotta"
              />
              {renderTaskList(groups.overdue)}
            </section>
          )}

          {groups.dueToday.length > 0 && (
            <section aria-labelledby="section-due-today">
              <SectionHeading
                id="section-due-today"
                title="Due today"
                count={groups.dueToday.length}
                tone="ochre"
              />
              {renderTaskList(groups.dueToday)}
            </section>
          )}

          {groups.upcoming.length > 0 && (
            <section aria-labelledby="section-upcoming">
              <SectionHeading
                id="section-upcoming"
                title="Coming up"
                count={groups.upcoming.length}
                tone="sage"
              />
              {renderTaskList(groups.upcoming)}
            </section>
          )}

          {groups.overdue.length === 0 &&
            groups.dueToday.length === 0 &&
            groups.upcoming.length === 0 && (
              <div className="flex items-center gap-3.5 rounded-2xl border border-sage/30 bg-sage-soft/70 px-5 py-4">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-sage" />
                <div>
                  <p className="text-sm font-semibold text-ink">
                    All caught up
                  </p>
                  <p className="text-xs text-ink-muted">
                    Nothing is overdue or coming up soon. Quiet items are tucked
                    below.
                  </p>
                </div>
              </div>
            )}

          {groups.quiet.length > 0 && (
            <section
              aria-labelledby="section-quiet"
              className="border-t border-border pt-5"
            >
              <button
                type="button"
                onClick={() => setQuietOpen((o) => !o)}
                className="flex w-full items-center justify-between rounded-xl px-1 py-1.5 text-left transition-colors hover:text-ink"
              >
                <div className="flex items-center gap-2">
                  {quietOpen ? (
                    <ChevronDown className="h-4 w-4 text-ink-faint" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-ink-faint" />
                  )}
                  <h2
                    id="section-quiet"
                    className="font-display text-lg font-medium text-ink-muted"
                  >
                    All caught up & quiet
                  </h2>
                  <Badge tone="stone" className="font-mono tabular-nums">
                    {groups.quiet.length}
                  </Badge>
                </div>
                <span className="text-xs text-ink-faint">
                  {quietOpen ? "Hide" : "Show"}
                </span>
              </button>

              {quietOpen && (
                <div className="mt-3">{renderTaskList(groups.quiet)}</div>
              )}
            </section>
          )}
        </div>
      )}

      <TaskEditorDialog
        open={editorState.open}
        onOpenChange={(open) => setEditorState((s) => ({ ...s, open }))}
        task={editorState.task}
        defaultAreaId={selectedAreaId === "all" ? null : selectedAreaId}
        areas={areas}
        users={users}
      />
    </div>
  );
}

function SectionHeading({
  id,
  title,
  count,
  tone,
}: {
  id: string;
  title: string;
  count: number;
  tone: "terracotta" | "ochre" | "sage";
}) {
  const dotClass =
    tone === "terracotta"
      ? "bg-terracotta"
      : tone === "ochre"
        ? "bg-ochre"
        : "bg-sage";

  return (
    <div className="mb-3 flex items-center gap-2.5">
      <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
      <h2
        id={id}
        className="font-display text-xl font-medium tracking-tight text-ink"
      >
        {title}
      </h2>
      <Badge tone={tone} className="font-mono tabular-nums">
        {count}
      </Badge>
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
        active
          ? "border-accent bg-accent text-accent-ink"
          : "border-border bg-canvas text-ink-muted hover:border-border-strong hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}
