import type { AwayPeriod, MonthDay, Weekday } from "./api";

export const WEEKDAYS: ReadonlyArray<{
  value: Weekday;
  short: string;
  label: string;
}> = [
  { value: "mon", short: "Mon", label: "Monday" },
  { value: "tue", short: "Tue", label: "Tuesday" },
  { value: "wed", short: "Wed", label: "Wednesday" },
  { value: "thu", short: "Thu", label: "Thursday" },
  { value: "fri", short: "Fri", label: "Friday" },
  { value: "sat", short: "Sat", label: "Saturday" },
  { value: "sun", short: "Sun", label: "Sunday" },
];

export const MONTHS: ReadonlyArray<{
  value: number;
  short: string;
  label: string;
  maxDay: number;
}> = [
  { value: 1, short: "Jan", label: "January", maxDay: 31 },
  { value: 2, short: "Feb", label: "February", maxDay: 29 },
  { value: 3, short: "Mar", label: "March", maxDay: 31 },
  { value: 4, short: "Apr", label: "April", maxDay: 30 },
  { value: 5, short: "May", label: "May", maxDay: 31 },
  { value: 6, short: "Jun", label: "June", maxDay: 30 },
  { value: 7, short: "Jul", label: "July", maxDay: 31 },
  { value: 8, short: "Aug", label: "August", maxDay: 31 },
  { value: 9, short: "Sep", label: "September", maxDay: 30 },
  { value: 10, short: "Oct", label: "October", maxDay: 31 },
  { value: 11, short: "Nov", label: "November", maxDay: 30 },
  { value: 12, short: "Dec", label: "December", maxDay: 31 },
];

export const COMMON_TIMEZONES: ReadonlyArray<string> = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "Europe/London",
  "Europe/Dublin",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Amsterdam",
  "Europe/Zurich",
  "Europe/Stockholm",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
];

export function detectBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // Fallback to UTC
  }
  return "UTC";
}

export function todayPlainDate(timeZone?: string): string {
  return plainDateInTimeZone(new Date(), timeZone);
}

/** Formats an instant as `YYYY-MM-DD` in the given IANA timezone (falling back to browser local). */
export function plainDateInTimeZone(
  value: Date | string,
  timeZone?: string,
): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) {
    return typeof value === "string" ? value.slice(0, 10) : "";
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Invalid timezone name: fall back to browser local date.
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Formats a clock time (e.g. "2:30 PM") in the given IANA timezone. */
export function formatTimeInTimeZone(iso: string, timeZone?: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(dt);
  } catch {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(dt);
  }
}

export function addDaysPlainDate(plainDate: string, days: number): string {
  const [yStr, mStr, dStr] = plainDate.split("-");
  const date = new Date(Number(yStr), Number(mStr) - 1, Number(dStr));
  date.setDate(date.getDate() + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatPlainDate(plainDate: string): string {
  const parts = plainDate.split("-");
  if (parts.length !== 3) return plainDate;
  const date = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
  );
  if (Number.isNaN(date.getTime())) return plainDate;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatPlainDateLong(plainDate: string): string {
  const parts = plainDate.split("-");
  if (parts.length !== 3) return plainDate;
  const date = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
  );
  if (Number.isNaN(date.getTime())) return plainDate;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatMonthDay(md: MonthDay): string {
  const month = MONTHS.find((m) => m.value === md.month);
  return `${month ? month.short : String(md.month)} ${md.day}`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const diffMs = date.getTime() - Date.now();
  const absSec = Math.round(Math.abs(diffMs) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

  if (absSec < 60) return "just now";
  const absMin = Math.round(absSec / 60);
  if (absMin < 60) return rtf.format(Math.sign(diffMs) * absMin, "minute");
  const absHours = Math.round(absMin / 60);
  if (absHours < 24) return rtf.format(Math.sign(diffMs) * absHours, "hour");
  const absDays = Math.round(absHours / 24);
  if (absDays < 30) return rtf.format(Math.sign(diffMs) * absDays, "day");
  return formatTimestamp(iso);
}

/**
 * Compute RFC3339 timestamps for quick Snooze presets:
 * - Tonight (19:00 local, or +3h if already past 18:00)
 * - Tomorrow (09:00 local next day)
 * - This Weekend (Saturday 09:00 local, or Sunday if today is Saturday)
 */
export function buildSnoozePresets(): ReadonlyArray<{
  key: string;
  label: string;
  detail: string;
  until: string;
}> {
  const now = new Date();

  const tonight = new Date(now);
  if (now.getHours() >= 18) {
    tonight.setHours(now.getHours() + 3, 0, 0, 0);
  } else {
    tonight.setHours(19, 0, 0, 0);
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);

  const weekend = new Date(now);
  const day = now.getDay(); // 0 = Sun, 6 = Sat
  const daysToWeekend = day === 6 ? 1 : (6 - day + 7) % 7 || 7;
  weekend.setDate(weekend.getDate() + daysToWeekend);
  weekend.setHours(9, 0, 0, 0);

  const shortFmt = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });

  return [
    {
      key: "tonight",
      label: "Tonight",
      detail: shortFmt.format(tonight),
      until: tonight.toISOString(),
    },
    {
      key: "tomorrow",
      label: "Tomorrow morning",
      detail: shortFmt.format(tomorrow),
      until: tomorrow.toISOString(),
    },
    {
      key: "weekend",
      label: day === 6 ? "Sunday morning" : "This weekend",
      detail: shortFmt.format(weekend),
      until: weekend.toISOString(),
    },
  ];
}

export function plainDateToSnoozeIso(plainDate: string): string {
  const parts = plainDate.split("-");
  const date = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
    9,
    0,
    0,
    0,
  );
  return date.toISOString();
}

export function isAwayPeriodActive(
  period: AwayPeriod,
  today = todayPlainDate(),
): boolean {
  return period.startDate <= today && today <= period.endDate;
}

export function isAwayPeriodUpcoming(
  period: AwayPeriod,
  today = todayPlainDate(),
): boolean {
  return period.startDate > today;
}

function parsePlainDate(plainDate: string): Date | null {
  const parts = plainDate.slice(0, 10).split("-");
  if (parts.length !== 3) return null;
  const date = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2]),
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Whole calendar days from `from` to `to` (display only, not scheduling). */
export function calendarDaysBetween(from: string, to: string): number {
  const a = parsePlainDate(from);
  const b = parsePlainDate(to);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/**
 * Terse label for a due date relative to today: "3d late", "Today",
 * "Tomorrow", "Fri", "Dec 12".
 */
export function terseDueLabel(
  plainDate: string,
  today = todayPlainDate(),
): string {
  const diff = calendarDaysBetween(today, plainDate);
  if (diff < 0) return `${-diff}d late`;
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const date = parsePlainDate(plainDate);
  if (!date) return plainDate;
  if (diff < 7) {
    return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(
      date,
    );
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

export type DayGroup = { key: string; label: string; order: number };

/**
 * Chronological grouping for Upcoming: Overdue, Today, Tomorrow, then each
 * day this week by name, then Next week and Later.
 */
export function dayGroupFor(
  plainDate: string | null,
  today = todayPlainDate(),
): DayGroup {
  if (!plainDate) return { key: "later", label: "Later", order: 99_999 };
  const diff = calendarDaysBetween(today, plainDate);
  if (diff < 0) return { key: "overdue", label: "Overdue", order: -1 };
  if (diff === 0) return { key: "today", label: "Today", order: 0 };
  if (diff === 1) return { key: "tomorrow", label: "Tomorrow", order: 1 };
  if (diff < 7) {
    return {
      key: plainDate.slice(0, 10),
      label: formatPlainDate(plainDate.slice(0, 10)),
      order: diff,
    };
  }
  if (diff < 14) return { key: "next-week", label: "Next week", order: 7 };
  return { key: "later", label: "Later", order: 99_999 };
}
