import { useNavigate } from "@tanstack/react-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { TaskWithProjection } from "./api";

/** "all", "me", or another member's user id. */
export type PersonFilter = string;

const STORAGE_KEY = "horologia-person-filter";

function readStored(): PersonFilter {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "all";
  } catch {
    return "all";
  }
}

interface ViewContextValue {
  person: PersonFilter;
  setPerson: (next: PersonFilter) => void;
}

const ViewContext = createContext<ViewContextValue | null>(null);

/** Holds the household-wide Everyone / Me / Partner filter. */
export function ViewProvider({ children }: { children: ReactNode }) {
  const [person, setPersonState] = useState<PersonFilter>(readStored);
  const setPerson = useCallback((next: PersonFilter) => {
    setPersonState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private browsing: the filter just won't persist.
    }
  }, []);
  const value = useMemo(() => ({ person, setPerson }), [person, setPerson]);
  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>;
}

export function useView(): ViewContextValue {
  const ctx = useContext(ViewContext);
  if (!ctx) throw new Error("useView must be used within a ViewProvider");
  return ctx;
}

/** A predicate applying the person filter to a task's effective assignee. */
export function usePersonPredicate(
  currentUserId: string | undefined,
): (task: TaskWithProjection) => boolean {
  const { person } = useView();
  return useCallback(
    (task: TaskWithProjection) => {
      if (person === "all") return true;
      const target = person === "me" ? currentUserId : person;
      if (!target) return true;
      return task.projection.effectiveAssigneeId === target;
    },
    [person, currentUserId],
  );
}

/** A predicate matching the header search box against title and notes. */
export function matchesSearch(task: TaskWithProjection, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${task.title} ${task.notes}`.toLowerCase().includes(q);
}

/** Opens and closes the task inspector through the `?task=` search param. */
export function useInspector() {
  const navigate = useNavigate();
  const open = useCallback(
    (taskId: string, options?: { editSchedule?: boolean }) => {
      void navigate({
        to: ".",
        search: (prev) => ({
          ...prev,
          task: taskId,
          edit: options?.editSchedule ? "schedule" : undefined,
        }),
      });
    },
    [navigate],
  );
  const close = useCallback(() => {
    void navigate({
      to: ".",
      search: (prev) => ({ ...prev, task: undefined, edit: undefined }),
    });
  }, [navigate]);
  return { open, close };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.closest(".cm-editor") !== null
  );
}

/**
 * Binds a single-key shortcut (like `/` or `n`) that fires only when no
 * text field has focus and no modifier is held.
 */
export function useHotkey(key: string, handler: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== key ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        isTypingTarget(event.target) ||
        document.querySelector("[role=dialog]") !== null
      ) {
        return;
      }
      event.preventDefault();
      handler();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, handler, enabled]);
}
