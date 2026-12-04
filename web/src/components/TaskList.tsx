import { useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import type { TaskWithProjection } from "../lib/api";
import { useAreas, useUsers } from "../lib/queries";
import { useTaskActions } from "../lib/useTaskActions";
import { useInspector, useView } from "../lib/view";
import { cn } from "../ui/cn";
import { TaskRow } from "./TaskRow";

/**
 * Wires rows to shared actions, the inspector and the person filter.
 * Returns a renderer for a flat `divide-y` list of rows.
 */
export function useTaskRows({ showArea }: { showArea: boolean }) {
  const actions = useTaskActions();
  const areas = useAreas().data;
  const users = useUsers().data;
  const { person } = useView();
  const selectedId = useSearch({ strict: false, select: (s) => s.task });
  const inspector = useInspector();

  const areaMap = useMemo(
    () => new Map((areas ?? []).map((a) => [a.id, a])),
    [areas],
  );
  const userMap = useMemo(
    () => new Map((users ?? []).map((u) => [u.id, u])),
    [users],
  );
  const onOpen = useCallback(
    (task: TaskWithProjection) => inspector.open(task.id),
    [inspector],
  );

  return useCallback(
    (tasks: ReadonlyArray<TaskWithProjection>) => (
      <div className="divide-y divide-border">
        {tasks.map((task) => {
          const assignee = task.projection.effectiveAssigneeId;
          return (
            <TaskRow
              key={task.id}
              task={task}
              area={
                showArea && task.areaId ? areaMap.get(task.areaId) : undefined
              }
              owner={
                person === "all" && assignee ? userMap.get(assignee) : undefined
              }
              actions={actions}
              selected={selectedId === task.id}
              onOpen={onOpen}
            />
          );
        })}
      </div>
    ),
    [actions, areaMap, onOpen, person, selectedId, showArea, userMap],
  );
}

/** A labelled group of rows with a hairline under its heading. */
export function TaskSection({
  title,
  count,
  tone,
  children,
  collapsible = false,
  defaultOpen = true,
  aside,
}: {
  title: string;
  count?: number;
  tone?: "terracotta" | "ochre" | "sage" | "stone";
  children: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
  aside?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const expanded = !collapsible || open;
  const heading = (
    <>
      {collapsible && (
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 text-ink-faint transition-transform",
            expanded && "rotate-90",
          )}
        />
      )}
      {tone && (
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            tone === "terracotta" && "bg-terracotta",
            tone === "ochre" && "bg-ochre",
            tone === "sage" && "bg-sage",
            tone === "stone" && "bg-stone",
          )}
        />
      )}
      <span>{title}</span>
      {count !== undefined && (
        <span className="font-normal text-ink-faint tabular-nums">{count}</span>
      )}
    </>
  );

  return (
    <section className="border-b border-border">
      <div className="flex h-8 items-center justify-between gap-2 border-b border-border bg-canvas px-4">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setOpen((o) => !o)}
            className="-ml-1 flex items-center gap-1.5 rounded px-1 text-xs font-semibold text-ink-muted hover:text-ink"
          >
            {heading}
          </button>
        ) : (
          <h2 className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
            {heading}
          </h2>
        )}
        {aside}
      </div>
      {expanded ? children : null}
    </section>
  );
}

/** A quiet centred message for empty states. */
export function EmptyState({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="px-4 py-14 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {children && (
        <div className="mt-1 text-[13px] text-ink-muted">{children}</div>
      )}
    </div>
  );
}

/** Skeleton rows while tasks load. */
export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-10 items-center gap-3 px-4">
          <span className="h-5 w-5 rounded-full border-[1.5px] border-border" />
          <span
            className="h-3 animate-pulse rounded bg-subtle"
            style={{ width: `${30 + ((i * 17) % 40)}%` }}
          />
        </div>
      ))}
    </div>
  );
}
