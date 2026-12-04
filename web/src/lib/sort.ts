import type { TaskWithProjection } from "./api";

function dateKey(task: TaskWithProjection): string {
  return task.projection.nextDueDate ?? "9999-12-31";
}

/** Most urgent first: higher dueness, then earlier due date, then title. */
export function byUrgency(a: TaskWithProjection, b: TaskWithProjection) {
  const da = a.projection.dueness ?? -1;
  const db = b.projection.dueness ?? -1;
  if (da !== db) return db - da;
  return byDueDate(a, b);
}

/** Earliest due date first (undated last), then title. */
export function byDueDate(a: TaskWithProjection, b: TaskWithProjection) {
  const ka = dateKey(a);
  const kb = dateKey(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.title.localeCompare(b.title);
}

/** Oldest first: anytime lists read in the order things were captured. */
export function byCreated(a: TaskWithProjection, b: TaskWithProjection) {
  return a.createdAt.localeCompare(b.createdAt);
}
