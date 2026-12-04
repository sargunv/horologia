import type { TaskStatusBucket } from "./api";

export type DuenessTone = "fresh" | "approaching" | "overdue" | "quiet";

export function isQuietBucket(bucket: TaskStatusBucket): boolean {
  return (
    bucket === "fresh" ||
    bucket === "snoozed" ||
    bucket === "dormant_season" ||
    bucket === "paused_away" ||
    bucket === "paused" ||
    bucket === "completed"
  );
}

export function getDuenessTone(
  dueness: number,
  bucket?: TaskStatusBucket,
): DuenessTone {
  if (
    bucket === "paused" ||
    bucket === "snoozed" ||
    bucket === "dormant_season" ||
    bucket === "paused_away" ||
    bucket === "completed"
  ) {
    return "quiet";
  }
  if (bucket === "overdue" || dueness > 1.05) {
    return "overdue";
  }
  if (bucket === "due_today" || dueness >= 0.72) {
    return "approaching";
  }
  return "fresh";
}

/**
 * Clamp continuous dueness into a 0..100 visual meter fill percentage.
 * 0.0 -> 8%, 1.0 -> 78%, 1.5+ -> 100%
 */
export function duenessToPercent(dueness: number): number {
  if (!Number.isFinite(dueness) || dueness <= 0) return 8;
  if (dueness <= 1) {
    return Math.round(8 + dueness * 70);
  }
  return Math.min(100, Math.round(78 + ((dueness - 1) / 0.6) * 22));
}

/**
 * Smoothly returns a CSS color expression for the continuous dueness bar/dot
 * moving from sage (fresh) -> ochre (due soon/today) -> terracotta (overdue).
 */
export function duenessColorVar(
  dueness: number,
  bucket?: TaskStatusBucket,
): string {
  const tone = getDuenessTone(dueness, bucket);
  switch (tone) {
    case "quiet":
      return "var(--stone)";
    case "overdue":
      return "var(--terracotta)";
    case "approaching":
      return "var(--ochre)";
    case "fresh":
      return "var(--sage)";
  }
}

export function bucketLabel(bucket: TaskStatusBucket): string {
  switch (bucket) {
    case "overdue":
      return "Needs attention";
    case "due_today":
      return "Due today";
    case "upcoming":
      return "Coming up";
    case "fresh":
      return "Fresh";
    case "snoozed":
      return "Snoozed";
    case "dormant_season":
      return "Off-season";
    case "paused_away":
      return "Paused while away";
    case "paused":
      return "Paused";
    case "completed":
      return "Completed";
  }
}

export const AREA_COLOR_SWATCHES: ReadonlyArray<{ name: string; hex: string }> =
  [
    { name: "Pine", hex: "#2d5a47" },
    { name: "Sage", hex: "#5a8268" },
    { name: "Ochre", hex: "#b57b24" },
    { name: "Terracotta", hex: "#b8553d" },
    { name: "Slate", hex: "#4f6478" },
    { name: "Plum", hex: "#76516d" },
    { name: "Clay", hex: "#946b54" },
    { name: "Teal", hex: "#3d7474" },
  ];

export const AREA_ICON_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: "home", label: "Home" },
  { value: "utensils", label: "Kitchen" },
  { value: "bath", label: "Bathroom" },
  { value: "bed", label: "Bedroom" },
  { value: "sofa", label: "Living" },
  { value: "trees", label: "Yard" },
  { value: "shirt", label: "Laundry" },
  { value: "wrench", label: "Utility" },
  { value: "car", label: "Garage" },
  { value: "file-text", label: "Admin" },
  { value: "paw-print", label: "Pets" },
  { value: "sparkles", label: "General" },
];
