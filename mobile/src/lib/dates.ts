import type { AgentProposal, AwayPeriod, TaskEvent } from "./api";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAYS_SHORT = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;
const WEEKDAYS_LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export function formatDateToPlain(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats a UTC-midnight Date (as returned by Android Material 3 DatePickerDialog /
 * DateRangePickerDialog) without shifting the calendar day in time zones west of UTC.
 */
export function formatUtcDateToPlain(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parsePlainDate(raw: string | null | undefined): Date {
  if (raw) {
    const parts = raw.split("-").map(Number);
    const year = parts[0];
    const month = parts[1];
    const day = parts[2];
    if (year && month && day) {
      return new Date(year, month - 1, day, 12, 0, 0, 0);
    }
  }
  const now = new Date();
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    12,
    0,
    0,
    0,
  );
}

export function todayLocalDateString(): string {
  return formatDateToPlain(new Date());
}

export function addDaysPlainDate(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  return formatDateToPlain(dt);
}

export function formatPlainDate(raw: string): string {
  const parts = raw.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return raw;
  const dt = new Date(year, month - 1, day);
  const wd = WEEKDAYS_SHORT[dt.getDay()] ?? "";
  const mo = MONTHS[month - 1] ?? "";
  return `${wd}, ${mo} ${day}`;
}

/** Human-friendly section date header: "Today", "Tomorrow", or "Saturday, Dec 6". */
export function formatSectionDate(raw: string): string {
  const today = todayLocalDateString();
  if (raw === today) return "Today";
  if (raw === addDaysPlainDate(1)) return "Tomorrow";
  const parts = raw.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return raw;
  const dt = new Date(year, month - 1, day);
  const wd = WEEKDAYS_LONG[dt.getDay()] ?? "";
  const mo = MONTHS[month - 1] ?? "";
  return `${wd}, ${mo} ${day}`;
}

export function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.round((Date.now() - ms) / 1000);
  if (diffSec < 60) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 14) return `${days}d ago`;
  const dt = new Date(ms);
  return `${MONTHS[dt.getMonth()] ?? ""} ${dt.getDate()}`;
}

export function isAwayPeriodActive(period: AwayPeriod): boolean {
  const today = todayLocalDateString();
  return period.startDate <= today && today <= period.endDate;
}

export function tomorrowMorningIso(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 1);
  dt.setHours(9, 0, 0, 0);
  return dt.toISOString();
}

export function nextWeekMorningIso(): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + 7);
  dt.setHours(9, 0, 0, 0);
  return dt.toISOString();
}

export function humanizeEvent(
  kind: TaskEvent["kind"],
  actorName: string,
): string {
  switch (kind) {
    case "completed":
      return `Completed by ${actorName}`;
    case "skipped":
      return `Skipped by ${actorName}`;
    case "snoozed":
      return `Snoozed by ${actorName}`;
    case "unsnoozed":
      return `Unsnoozed by ${actorName}`;
    case "created":
      return `Created by ${actorName}`;
    case "rule_triggered":
      return "Triggered by rule";
  }
}

export function humanizeProposalStatus(
  status: AgentProposal["status"],
): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "applied":
      return "Applied";
    case "dismissed":
      return "Dismissed";
  }
}
