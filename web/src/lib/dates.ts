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
 * Quick Snooze presets, without duplicates:
 * - Tonight (19:00), only before 18:00
 * - Tomorrow morning (09:00 tomorrow)
 * - This weekend (Saturday 09:00), only when that isn't tomorrow or today
 * - Next week (09:00 a week from today)
 */
export function buildSnoozePresets(now = new Date()): ReadonlyArray<{
  key: string;
  label: string;
  detail: string;
  until: string;
}> {
  const at = (daysAhead: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + daysAhead);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const day = now.getDay(); // 0 = Sun, 6 = Sat
  const daysToSaturday = (6 - day + 7) % 7;

  const fmt = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const dateFmt = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  const presets: Array<{
    key: string;
    label: string;
    until: Date;
    detail: string;
  }> = [];
  if (now.getHours() < 18) {
    const tonight = at(0, 19);
    presets.push({
      key: "tonight",
      label: "Tonight",
      until: tonight,
      detail: fmt.format(tonight),
    });
  }
  const tomorrow = at(1, 9);
  presets.push({
    key: "tomorrow",
    label: "Tomorrow morning",
    until: tomorrow,
    detail: fmt.format(tomorrow),
  });
  if (daysToSaturday > 1) {
    const weekend = at(daysToSaturday, 9);
    presets.push({
      key: "weekend",
      label: "This weekend",
      until: weekend,
      detail: fmt.format(weekend),
    });
  }
  const nextWeek = at(7, 9);
  presets.push({
    key: "next-week",
    label: "Next week",
    until: nextWeek,
    detail: dateFmt.format(nextWeek),
  });
  return presets.map(({ until, ...rest }) => ({
    ...rest,
    until: until.toISOString(),
  }));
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

/** "today", "yesterday", or "on Wed, Dec 3", to follow a verb. */
export function dayPhrase(plainDate: string): string {
  const today = todayPlainDate();
  if (plainDate === today) return "today";
  if (plainDate === addDaysPlainDate(today, -1)) return "yesterday";
  return `on ${formatPlainDate(plainDate)}`;
}

/**
 * The instant to record for "done on <date>": now for today, else noon that
 * day, which keeps a backdated completion on the intended local date.
 */
export function completedAtForPlainDate(plainDate: string): string {
  if (plainDate === todayPlainDate()) return new Date().toISOString();
  const [y, m, d] = plainDate.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12).toISOString();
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
