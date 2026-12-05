import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import {
  api,
  getErrorMessage,
  queryKeys,
  unwrapData,
  unwrapVoid,
  type TaskActionResponse,
  type TaskCreate,
  type TaskUpdate,
  type TaskWithProjection,
} from "./api";
import {
  completedAtForPlainDate,
  formatPlainDate,
  dayPhrase,
  todayPlainDate,
} from "./dates";
import { useToast } from "./toast";

export interface TaskActions {
  /** Marks done now, or on `doneOn` (a past `YYYY-MM-DD`) when it was done earlier. */
  complete: (task: TaskWithProjection, doneOn?: string) => Promise<void>;
  reopen: (task: TaskWithProjection) => Promise<void>;
  skip: (task: TaskWithProjection) => Promise<void>;
  snooze: (
    task: TaskWithProjection,
    untilIso: string,
    label: string,
  ) => Promise<void>;
  /** Snooze with no end date (the task's `paused` flag). */
  pause: (task: TaskWithProjection) => Promise<void>;
  /** Ends a snooze or a pause, whichever applies. */
  resume: (task: TaskWithProjection) => Promise<void>;
  undo: (taskId: string, eventId: string) => Promise<void>;
  update: (
    task: TaskWithProjection,
    patch: TaskUpdate,
    options?: { toast?: string; undoPatch?: TaskUpdate; quiet?: boolean },
  ) => Promise<TaskWithProjection | null>;
  remove: (task: TaskWithProjection) => Promise<boolean>;
  create: (body: TaskCreate) => Promise<TaskWithProjection | null>;
  isPending: (taskId: string) => boolean;
}

/**
 * Every task mutation in one place, so rows, the inspector and quick-add
 * behave the same: optimistic pending state, cache invalidation, and an
 * Undo toast wherever the server records an undoable event.
 */
export function useTaskActions(): TaskActions {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());

  const mark = useCallback((id: string, active: boolean) => {
    setPending((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const invalidate = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tasks"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.areas }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
  }, [queryClient]);

  const fail = useCallback(
    (title: string, err: unknown) => {
      pushToast({ title, description: getErrorMessage(err), tone: "error" });
    },
    [pushToast],
  );

  const undo = useCallback(
    async (taskId: string, eventId: string) => {
      try {
        const restored = unwrapData(
          await api.POST("/tasks/{id}/undo", {
            params: { path: { id: taskId } },
            body: { eventId },
          }),
        );
        await invalidate();
        pushToast({ title: `Restored “${restored.title}”` }, 3000);
      } catch (err) {
        fail("Could not undo", err);
      }
    },
    [fail, invalidate, pushToast],
  );

  const withUndo = useCallback(
    (title: string, description: string | undefined, r: TaskActionResponse) => {
      pushToast({
        title,
        description,
        action: {
          label: "Undo",
          onClick: () => undo(r.task.id, r.event.id),
        },
      });
    },
    [pushToast, undo],
  );

  const run = useCallback(
    async <T>(
      id: string,
      failTitle: string,
      fn: () => Promise<T>,
    ): Promise<T | null> => {
      mark(id, true);
      try {
        const result = await fn();
        await invalidate();
        return result;
      } catch (err) {
        fail(failTitle, err);
        return null;
      } finally {
        mark(id, false);
      }
    },
    [fail, invalidate, mark],
  );

  const complete = useCallback(
    async (task: TaskWithProjection, doneOn?: string) => {
      const backdated = doneOn !== undefined && doneOn !== todayPlainDate();
      const result = await run(task.id, "Could not complete task", async () =>
        unwrapData(
          await api.POST("/tasks/{id}/complete", {
            params: { path: { id: task.id } },
            body: backdated
              ? { completedAt: completedAtForPlainDate(doneOn) }
              : {},
          }),
        ),
      );
      if (!result) return;
      const next = result.task.projection.nextDueDate;
      const ruleCount = result.triggeredRules.length;
      const parts: string[] = [];
      if (task.schedule.kind !== "once" && next) {
        parts.push(`Next: ${formatPlainDate(next.slice(0, 10))}`);
      }
      if (ruleCount > 0) {
        parts.push(`${ruleCount} rule${ruleCount === 1 ? "" : "s"} ran`);
      }
      withUndo(
        backdated
          ? `Done ${dayPhrase(doneOn)}: ${task.title}`
          : `Done: ${task.title}`,
        parts.length > 0 ? parts.join(" · ") : undefined,
        result,
      );
    },
    [run, withUndo],
  );

  const reopen = useCallback(
    async (task: TaskWithProjection) => {
      const reopened = await run(
        task.id,
        "Could not mark task not done",
        async () => {
          const events = unwrapData(
            await api.GET("/events", {
              params: { query: { taskId: task.id, limit: 50 } },
            }),
          );
          const toUndo = events.filter(
            (ev) =>
              !ev.undoneAt &&
              (ev.kind === "completed" || ev.kind === "skipped"),
          );
          if (toUndo.length === 0) return null;
          let latest: TaskWithProjection | null = null;
          for (const ev of toUndo) {
            latest = unwrapData(
              await api.POST("/tasks/{id}/undo", {
                params: { path: { id: task.id } },
                body: { eventId: ev.id },
              }),
            );
          }
          return latest;
        },
      );
      if (reopened) {
        pushToast({ title: `Marked not done: ${reopened.title}` }, 3000);
      }
    },
    [pushToast, run],
  );

  const skip = useCallback(
    async (task: TaskWithProjection) => {
      const result = await run(task.id, "Could not skip task", async () =>
        unwrapData(
          await api.POST("/tasks/{id}/skip", {
            params: { path: { id: task.id } },
            body: {},
          }),
        ),
      );
      if (!result) return;
      const next = result.task.projection.nextDueDate;
      withUndo(
        `Skipped: ${task.title}`,
        next ? `Next: ${formatPlainDate(next.slice(0, 10))}` : undefined,
        result,
      );
    },
    [run, withUndo],
  );

  const snooze = useCallback(
    async (task: TaskWithProjection, untilIso: string, label: string) => {
      const result = await run(task.id, "Could not snooze task", async () =>
        unwrapData(
          await api.POST("/tasks/{id}/snooze", {
            params: { path: { id: task.id } },
            body: { until: untilIso },
          }),
        ),
      );
      if (!result) return;
      withUndo(`Snoozed: ${task.title}`, `Until ${label}`, result);
    },
    [run, withUndo],
  );

  const unsnooze = useCallback(
    async (task: TaskWithProjection) => {
      const result = await run(task.id, "Could not unsnooze task", async () =>
        unwrapData(
          await api.POST("/tasks/{id}/unsnooze", {
            params: { path: { id: task.id } },
          }),
        ),
      );
      if (result) pushToast({ title: `Unsnoozed: ${task.title}` }, 3000);
    },
    [pushToast, run],
  );

  const setPaused = useCallback(
    async (task: TaskWithProjection, paused: boolean) => {
      const saved = await run(task.id, "Could not save task", async () =>
        unwrapData(
          await api.PATCH("/tasks/{id}", {
            params: { path: { id: task.id } },
            body: { paused },
          }),
        ),
      );
      return saved !== null;
    },
    [run],
  );

  const pause = useCallback(
    async (task: TaskWithProjection) => {
      if (!(await setPaused(task, true))) return;
      pushToast({
        title: `Paused: ${task.title}`,
        description: "Snoozed until you resume it",
        action: {
          label: "Undo",
          onClick: async () => {
            await setPaused(task, false);
          },
        },
      });
    },
    [pushToast, setPaused],
  );

  const resume = useCallback(
    async (task: TaskWithProjection) => {
      const ok = await run(task.id, "Could not resume task", async () => {
        if (task.paused) {
          unwrapData(
            await api.PATCH("/tasks/{id}", {
              params: { path: { id: task.id } },
              body: { paused: false },
            }),
          );
        }
        if (task.snoozedUntil && new Date(task.snoozedUntil) > new Date()) {
          unwrapData(
            await api.POST("/tasks/{id}/unsnooze", {
              params: { path: { id: task.id } },
            }),
          );
        }
        return true;
      });
      if (ok) pushToast({ title: `Resumed: ${task.title}` }, 3000);
    },
    [pushToast, run],
  );

  const update = useCallback(
    async (
      task: TaskWithProjection,
      patch: TaskUpdate,
      options?: { toast?: string; undoPatch?: TaskUpdate; quiet?: boolean },
    ) => {
      const run_ = options?.quiet
        ? async () => {
            try {
              const saved = unwrapData(
                await api.PATCH("/tasks/{id}", {
                  params: { path: { id: task.id } },
                  body: patch,
                }),
              );
              await invalidate();
              return saved;
            } catch (err) {
              fail("Could not save task", err);
              return null;
            }
          }
        : () =>
            run(task.id, "Could not save task", async () =>
              unwrapData(
                await api.PATCH("/tasks/{id}", {
                  params: { path: { id: task.id } },
                  body: patch,
                }),
              ),
            );
      const saved = await run_();
      if (saved && options?.toast) {
        const undoPatch = options.undoPatch;
        pushToast({
          title: options.toast,
          action: undoPatch
            ? {
                label: "Undo",
                onClick: async () => {
                  try {
                    unwrapData(
                      await api.PATCH("/tasks/{id}", {
                        params: { path: { id: task.id } },
                        body: undoPatch,
                      }),
                    );
                    await invalidate();
                  } catch (err) {
                    fail("Could not undo", err);
                  }
                },
              }
            : undefined,
        });
      }
      return saved;
    },
    [fail, invalidate, pushToast, run],
  );

  const remove = useCallback(
    async (task: TaskWithProjection) => {
      const ok = await run(task.id, "Could not delete task", async () => {
        unwrapVoid(
          await api.DELETE("/tasks/{id}", {
            params: { path: { id: task.id } },
          }),
        );
        return true;
      });
      if (ok) pushToast({ title: `Deleted: ${task.title}` }, 3500);
      return ok === true;
    },
    [pushToast, run],
  );

  const create = useCallback(
    async (body: TaskCreate) => {
      try {
        const created = unwrapData(await api.POST("/tasks", { body }));
        await invalidate();
        return created;
      } catch (err) {
        fail("Could not add task", err);
        return null;
      }
    },
    [fail, invalidate],
  );

  const isPending = useCallback((id: string) => pending.has(id), [pending]);

  return useMemo(
    () => ({
      complete,
      reopen,
      skip,
      snooze,
      unsnooze,
      pause,
      resume,
      undo,
      update,
      remove,
      create,
      isPending,
    }),
    [
      complete,
      reopen,
      skip,
      snooze,
      unsnooze,
      pause,
      resume,
      undo,
      update,
      remove,
      create,
      isPending,
    ],
  );
}
