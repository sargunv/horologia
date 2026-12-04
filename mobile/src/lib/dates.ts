import type { AwayPeriod } from "./api";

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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function todayLocalDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysPlainDate(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatPlainDate(raw: string): string {
  const parts = raw.split("-").map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return raw;
  const dt = new Date(year, month - 1, day);
  const wd = WEEKDAYS[dt.getDay()] ?? "";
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
