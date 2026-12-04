import type { TaskStatusBucket } from "./api";

/** Buckets for tasks that are resting: snoozed, paused or out of season. */
export function isQuietBucket(bucket: TaskStatusBucket): boolean {
  return (
    bucket === "snoozed" ||
    bucket === "paused" ||
    bucket === "paused_away" ||
    bucket === "dormant_season"
  );
}

export type DuenessTone = "sage" | "ochre" | "terracotta" | "stone";

/**
 * Colour for continuous dueness: sage while fresh, ochre approaching due,
 * terracotta once late. Quiet buckets read as stone.
 */
export function duenessTone(
  dueness: number,
  bucket: TaskStatusBucket,
): DuenessTone {
  if (isQuietBucket(bucket) || bucket === "completed") return "stone";
  if (bucket === "overdue" || dueness > 1.05) return "terracotta";
  if (bucket === "due_today" || dueness >= 0.72) return "ochre";
  return "sage";
}

/** 0.0 → 6%, 1.0 → 80%, 1.4+ → 100% of a micro-bar. */
export function duenessToPercent(dueness: number): number {
  if (!Number.isFinite(dueness) || dueness <= 0) return 6;
  if (dueness <= 1) return Math.round(6 + dueness * 74);
  return Math.min(100, Math.round(80 + ((dueness - 1) / 0.4) * 20));
}

export function bucketLabel(bucket: TaskStatusBucket): string {
  switch (bucket) {
    case "overdue":
      return "Overdue";
    case "due_today":
      return "Due today";
    case "upcoming":
      return "Coming up";
    case "anytime":
      return "Anytime";
    case "scheduled":
      return "Scheduled";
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
      return "Done";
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
