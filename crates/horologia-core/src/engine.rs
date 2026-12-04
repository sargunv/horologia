use std::collections::BTreeSet;

use chrono::{DateTime, Datelike, Duration, LocalResult, NaiveDate, TimeZone, Timelike, Utc};
use chrono_tz::Tz;

use crate::model::{
    AwayBehavior, AwayPeriod, CalendarDuration, CalendarPattern, DayOfMonth, DueOverride,
    DurationUnit, MissPolicy, MonthDay, NthWeekday, Ownership, PreferredDays, PreviewMissOutcome,
    PreviewOccurrence, Schedule, SchedulePreviewRequest, SchedulePreviewResponse, SeasonWindow,
    SnapMode, Task, TaskEvent, TaskEventKind, TaskModifiers, TaskProjection, TaskStatusBucket,
    TaskWithProjection, Weekday,
};

const DEFAULT_LEAD_DAYS: i32 = 3;
const DEFAULT_LEAD_DUENESS: f64 = 0.75;
const DEFAULT_PREVIEW_COUNT: i32 = 5;
const DEFAULT_SIMULATE_LATE_DAYS: i32 = 3;
const DEFAULT_SIMULATE_MISS_COUNT: i32 = 2;
const MAX_SLOT_SEARCH_YEARS: i32 = 100;

/// Returns the civil local date of `dt` in `tz`.
pub fn local_date_in_tz(dt: DateTime<Utc>, tz: Tz) -> NaiveDate {
    dt.with_timezone(&tz).date_naive()
}

/// Returns the UTC timestamp for the start (00:00:00, or earliest valid wall-clock
/// instant on DST spring-forward midnights) of civil day `date` in `tz`.
pub fn start_of_local_day_utc(date: NaiveDate, tz: Tz) -> DateTime<Utc> {
    let midnight = date.and_hms_opt(0, 0, 0).expect("valid midnight");
    match tz.from_local_datetime(&midnight) {
        LocalResult::Single(dt) => dt.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            // DST spring-forward skipped midnight; step forward in minutes to first valid instant.
            for mins in 1..=240 {
                let candidate = midnight + Duration::minutes(mins);
                match tz.from_local_datetime(&candidate) {
                    LocalResult::Single(dt) => return dt.with_timezone(&Utc),
                    LocalResult::Ambiguous(earliest, _) => return earliest.with_timezone(&Utc),
                    LocalResult::None => continue,
                }
            }
            DateTime::from_naive_utc_and_offset(midnight, Utc)
        }
    }
}

/// Adds `days` to `date`, clamping to `NaiveDate::MIN..=NaiveDate::MAX` on overflow.
fn add_days_clamped(date: NaiveDate, days: i64) -> NaiveDate {
    Duration::try_days(days)
        .and_then(|d| date.checked_add_signed(d))
        .unwrap_or(if days >= 0 {
            NaiveDate::MAX
        } else {
            NaiveDate::MIN
        })
}

/// Returns the UTC timestamp representing the end of civil day `date` in `tz`
/// (i.e. the start of civil day `date + 1`).
pub fn end_of_local_day_utc(date: NaiveDate, tz: Tz) -> DateTime<Utc> {
    let next_day = add_days_clamped(date, 1);
    start_of_local_day_utc(next_day, tz)
}

/// Number of days in the given Gregorian `(year, month)`.
pub fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = if month == 12 {
        (year.saturating_add(1), 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_year, next_month, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(28)
}

/// Adds `months` (positive or negative) to `date`, clamping day-of-month to the target month's length
/// and clamping extreme year overflows to `NaiveDate::MIN..=NaiveDate::MAX`.
pub fn add_months_clamped(date: NaiveDate, months: i32) -> NaiveDate {
    let total_months = (date.year() as i64) * 12 + (date.month0() as i64) + (months as i64);
    let new_year = total_months.div_euclid(12);
    let new_month = (total_months.rem_euclid(12) as u32) + 1;
    let Ok(year_i32) = i32::try_from(new_year) else {
        return if new_year >= 0 {
            NaiveDate::MAX
        } else {
            NaiveDate::MIN
        };
    };
    let clamped_day = date.day().min(days_in_month(year_i32, new_month));
    NaiveDate::from_ymd_opt(year_i32, new_month, clamped_day).unwrap_or(if months >= 0 {
        NaiveDate::MAX
    } else {
        NaiveDate::MIN
    })
}

/// Adds a `CalendarDuration` to `date`, clamping month-end / leap-day overflows without panicking.
pub fn add_calendar_duration(date: NaiveDate, duration: CalendarDuration) -> NaiveDate {
    let count = duration.count.max(1);
    match duration.unit {
        DurationUnit::Days => add_days_clamped(date, count as i64),
        DurationUnit::Weeks => add_days_clamped(date, (count as i64).saturating_mul(7)),
        DurationUnit::Months => add_months_clamped(date, count),
        DurationUnit::Years => add_months_clamped(date, count.saturating_mul(12)),
    }
}

/// Constructs a valid date in `year` from `MonthDay`, clamping day (e.g. Feb 29 -> Feb 28 in non-leap years).
fn make_clamped_month_day(year: i32, md: MonthDay) -> NaiveDate {
    let month = md.month.clamp(1, 12);
    let day = md.day.clamp(1, days_in_month(year, month));
    NaiveDate::from_ymd_opt(year, month, day).unwrap_or(if year >= 0 {
        NaiveDate::MAX
    } else {
        NaiveDate::MIN
    })
}

/// Returns true if `date` falls within `season` (supports normal and wrap-around windows like Nov 1..Mar 31).
pub fn is_in_season(date: NaiveDate, season: SeasonWindow) -> bool {
    let d = (date.month(), date.day());
    let start = (season.start.month, season.start.day);
    let end = (season.end.month, season.end.day);
    if start <= end {
        d >= start && d <= end
    } else {
        d >= start || d <= end
    }
}

/// Returns the next season start date strictly after `date` (used when `date` is outside season).
pub fn next_season_start(date: NaiveDate, season: SeasonWindow) -> NaiveDate {
    let this_year = make_clamped_month_day(date.year(), season.start);
    if this_year > date {
        this_year
    } else {
        make_clamped_month_day(date.year() + 1, season.start)
    }
}

/// Returns the start date of the active season window containing `date`.
fn current_season_start(date: NaiveDate, season: SeasonWindow) -> NaiveDate {
    let d = (date.month(), date.day());
    let start = (season.start.month, season.start.day);
    let end = (season.end.month, season.end.day);
    if start <= end || d >= start {
        make_clamped_month_day(date.year(), season.start)
    } else {
        make_clamped_month_day(date.year() - 1, season.start)
    }
}

fn short_month_name(month: u32) -> &'static str {
    match month {
        1 => "Jan",
        2 => "Feb",
        3 => "Mar",
        4 => "Apr",
        5 => "May",
        6 => "Jun",
        7 => "Jul",
        8 => "Aug",
        9 => "Sep",
        10 => "Oct",
        11 => "Nov",
        12 => "Dec",
        _ => "Jan",
    }
}

fn format_month_day(date: NaiveDate) -> String {
    format!("{} {}", short_month_name(date.month()), date.day())
}

fn pluralize(n: i64, singular: &'static str, plural: &'static str) -> &'static str {
    if n == 1 { singular } else { plural }
}

fn format_days_until(days_until: i64) -> String {
    if days_until == 1 {
        "Tomorrow".to_string()
    } else {
        format!("in {days_until}d")
    }
}

fn format_local_time(dt: DateTime<Tz>) -> String {
    let hour24 = dt.hour();
    let (hour12, suffix) = match hour24 {
        0 => (12, "AM"),
        1..=11 => (hour24, "AM"),
        12 => (12, "PM"),
        _ => (hour24 - 12, "PM"),
    };
    let min = dt.minute();
    if min == 0 {
        format!("{hour12} {suffix}")
    } else {
        format!("{hour12}:{min:02} {suffix}")
    }
}

fn is_date_away(date: NaiveDate, merged_away: &[(NaiveDate, NaiveDate)]) -> bool {
    merged_away
        .iter()
        .any(|&(start, end)| start <= date && date <= end)
}

/// Merges overlapping or adjacent `AwayPeriod`s into sorted disjoint `(start, end)` inclusive ranges.
fn merge_away_periods(periods: &[AwayPeriod]) -> Vec<(NaiveDate, NaiveDate)> {
    let mut ranges: Vec<(NaiveDate, NaiveDate)> = periods
        .iter()
        .filter(|p| p.start_date <= p.end_date)
        .map(|p| (p.start_date, p.end_date))
        .collect();
    ranges.sort_unstable();

    let mut merged: Vec<(NaiveDate, NaiveDate)> = Vec::with_capacity(ranges.len());
    for (start, end) in ranges {
        if let Some(last) = merged.last_mut()
            && start <= last.1 + Duration::days(1)
        {
            if end > last.1 {
                last.1 = end;
            }
            continue;
        }
        merged.push((start, end));
    }
    merged
}

/// Counts days inside `[from, to]` (inclusive) that overlap any merged away range.
fn count_away_days_in_range(
    from: NaiveDate,
    to: NaiveDate,
    merged_away: &[(NaiveDate, NaiveDate)],
) -> i64 {
    if from > to {
        return 0;
    }
    let mut total = 0i64;
    for &(start, end) in merged_away {
        if end < from {
            continue;
        }
        if start > to {
            break;
        }
        let lo = start.max(from);
        let hi = end.min(to);
        if lo <= hi {
            total += (hi - lo).num_days() + 1;
        }
    }
    total
}

/// Shifts a base due date forward so that away days in `(anchor, due]` do not consume interval time.
fn shift_due_for_away(
    anchor: NaiveDate,
    base_due: NaiveDate,
    merged_away: &[(NaiveDate, NaiveDate)],
) -> NaiveDate {
    let mut due = base_due;
    let first_countable = add_days_clamped(anchor, 1);
    for &(start, end) in merged_away {
        if end < first_countable {
            continue;
        }
        if start > due {
            break;
        }
        let eff_start = start.max(first_countable);
        let away_len = (end - eff_start).num_days().saturating_add(1);
        due = add_days_clamped(due, away_len);
    }
    due
}

/// Snaps `target` to one of `preferred.weekdays` according to `preferred.mode`, never snapping
/// backward to `<= anchor`.
pub fn snap_to_preferred_days(
    target: NaiveDate,
    anchor: NaiveDate,
    preferred: &PreferredDays,
) -> NaiveDate {
    if preferred.weekdays.is_empty() {
        return target;
    }
    let target_wd = Weekday::from_chrono(target.weekday());
    if preferred.weekdays.contains(&target_wd) {
        return target;
    }

    let mut forward_days: Option<i64> = None;
    for offset in 1..=7 {
        let Some(candidate) = target.checked_add_signed(Duration::days(offset)) else {
            break;
        };
        if preferred
            .weekdays
            .contains(&Weekday::from_chrono(candidate.weekday()))
        {
            forward_days = Some(offset);
            break;
        }
    }

    let forward_date = forward_days
        .and_then(|d| target.checked_add_signed(Duration::days(d)))
        .unwrap_or(target);

    match preferred.mode {
        SnapMode::Next => forward_date,
        SnapMode::Nearest => {
            let mut backward_days: Option<i64> = None;
            for offset in 1..=6 {
                let Some(candidate) = target.checked_sub_signed(Duration::days(offset)) else {
                    break;
                };
                if candidate <= anchor {
                    break;
                }
                if preferred
                    .weekdays
                    .contains(&Weekday::from_chrono(candidate.weekday()))
                {
                    backward_days = Some(offset);
                    break;
                }
            }
            match (backward_days, forward_days) {
                (Some(b), Some(f)) if b < f => add_days_clamped(target, -b),
                (Some(b), None) => add_days_clamped(target, -b),
                _ => forward_date,
            }
        }
    }
}

/// Returns the current assignee ID for an `Ownership` configuration.
pub fn effective_assignee_id(ownership: &Ownership) -> Option<String> {
    match ownership {
        Ownership::Unassigned => None,
        Ownership::Fixed { user_id } => Some(user_id.clone()),
        Ownership::Rotating {
            user_ids,
            next_index,
        } => {
            if user_ids.is_empty() {
                None
            } else {
                Some(user_ids[next_index % user_ids.len()].clone())
            }
        }
    }
}

/// Advances a `Rotating` ownership after completion/skip.
///
/// Smart rotation on pitch-in: if `actor_user_id` is in `user_ids` at index `i`,
/// advances `next_index` to `(i + 1) % user_ids.len()`; otherwise advances
/// `(next_index + 1) % user_ids.len()`.
pub fn advance_ownership(ownership: &Ownership, actor_user_id: Option<&str>) -> Ownership {
    match ownership {
        Ownership::Rotating {
            user_ids,
            next_index,
        } if !user_ids.is_empty() => {
            let new_index =
                match actor_user_id.and_then(|actor| user_ids.iter().position(|id| id == actor)) {
                    Some(pos) => (pos + 1) % user_ids.len(),
                    None => (next_index + 1) % user_ids.len(),
                };
            Ownership::Rotating {
                user_ids: user_ids.clone(),
                next_index: new_index,
            }
        }
        other => other.clone(),
    }
}

fn nth_weekday_of_month(
    year: i32,
    month: u32,
    nth: NthWeekday,
    weekday: Weekday,
) -> Option<NaiveDate> {
    let target_wd = weekday.to_chrono().num_days_from_monday() as i64;
    match nth {
        NthWeekday::First | NthWeekday::Second | NthWeekday::Third | NthWeekday::Fourth => {
            let first = NaiveDate::from_ymd_opt(year, month, 1)?;
            let first_wd = first.weekday().num_days_from_monday() as i64;
            let offset = (target_wd - first_wd).rem_euclid(7);
            let weeks = match nth {
                NthWeekday::First => 0,
                NthWeekday::Second => 1,
                NthWeekday::Third => 2,
                NthWeekday::Fourth => 3,
                NthWeekday::Last => unreachable!(),
            };
            first.checked_add_signed(Duration::days(offset + weeks * 7))
        }
        NthWeekday::Last => {
            let last = NaiveDate::from_ymd_opt(year, month, days_in_month(year, month))?;
            let last_wd = last.weekday().num_days_from_monday() as i64;
            let back = (last_wd - target_wd).rem_euclid(7);
            last.checked_sub_signed(Duration::days(back))
        }
    }
}

fn pattern_start_date(pattern: &CalendarPattern, fallback: NaiveDate) -> NaiveDate {
    match pattern {
        CalendarPattern::Daily { anchor_date, .. }
        | CalendarPattern::Weekly { anchor_date, .. }
        | CalendarPattern::MonthlyDay { anchor_date, .. }
        | CalendarPattern::MonthlyWeekday { anchor_date, .. } => anchor_date.unwrap_or(fallback),
        CalendarPattern::Yearly { .. } => fallback,
    }
}

/// Iterator producing sorted, deduplicated calendar slots `>= start` for a `CalendarPattern`,
/// optionally filtered by `SeasonWindow`, bounded by `MAX_SLOT_SEARCH_YEARS`.
struct CalendarSlotIter {
    pattern: CalendarPattern,
    anchor: NaiveDate,
    season: Option<SeasonWindow>,
    max_date: NaiveDate,
    step: i64,
    buffer: Vec<NaiveDate>,
    buf_idx: usize,
    exhausted: bool,
}

impl CalendarSlotIter {
    fn new(
        pattern: &CalendarPattern,
        fallback_start: NaiveDate,
        season: Option<SeasonWindow>,
        min_date: NaiveDate,
    ) -> Self {
        let anchor = pattern_start_date(pattern, fallback_start);
        let effective_min = min_date.max(anchor);
        let max_date = add_months_clamped(effective_min, MAX_SLOT_SEARCH_YEARS * 12);

        // Compute an initial step to skip quickly past years before `effective_min`.
        let step = match pattern {
            CalendarPattern::Daily { every_n_days, .. } => {
                let n = (*every_n_days).max(1) as i64;
                let diff = (effective_min - anchor).num_days();
                if diff > 0 { diff / n } else { 0 }
            }
            CalendarPattern::Weekly { every_n_weeks, .. } => {
                let n = (*every_n_weeks).max(1) as i64;
                let anchor_dow = anchor.weekday().num_days_from_monday() as i64;
                let min_dow = effective_min.weekday().num_days_from_monday() as i64;
                let days_between = (effective_min - anchor).num_days();
                let weeks_diff = (days_between + anchor_dow - min_dow).div_euclid(7);
                if weeks_diff > 0 { weeks_diff / n } else { 0 }
            }
            CalendarPattern::MonthlyDay { every_n_months, .. }
            | CalendarPattern::MonthlyWeekday { every_n_months, .. } => {
                let n = (*every_n_months).max(1) as i64;
                let months_diff = (effective_min.year() - anchor.year()) as i64 * 12
                    + (effective_min.month0() as i64 - anchor.month0() as i64);
                if months_diff > 0 {
                    (months_diff / n).saturating_sub(1)
                } else {
                    0
                }
            }
            CalendarPattern::Yearly { .. } => {
                ((effective_min.year() - anchor.year()) as i64).max(0)
            }
        };

        let mut iter = Self {
            pattern: pattern.clone(),
            anchor,
            season,
            max_date,
            step,
            buffer: Vec::new(),
            buf_idx: 0,
            exhausted: false,
        };
        // Pre-filter anything strictly before `effective_min` when pulling.
        // Store `effective_min` by filtering in `next_at_or_after` helper.
        let _ = &mut iter;
        iter
    }

    fn refill(&mut self) {
        self.buffer.clear();
        self.buf_idx = 0;

        loop {
            let candidates: Vec<NaiveDate> = match &self.pattern {
                CalendarPattern::Daily { every_n_days, .. } => {
                    let n = (*every_n_days).max(1) as i64;
                    let Some(offset) = self.step.checked_mul(n) else {
                        self.exhausted = true;
                        return;
                    };
                    let Some(d) = Duration::try_days(offset)
                        .and_then(|dur| self.anchor.checked_add_signed(dur))
                    else {
                        self.exhausted = true;
                        return;
                    };
                    self.step = self.step.saturating_add(1);
                    vec![d]
                }
                CalendarPattern::Weekly {
                    every_n_weeks,
                    weekdays,
                    ..
                } => {
                    let n = (*every_n_weeks).max(1) as i64;
                    let anchor_dow = self.anchor.weekday().num_days_from_monday() as i64;
                    let Some(days_offset) = self.step.checked_mul(n).and_then(|w| w.checked_mul(7))
                    else {
                        self.exhausted = true;
                        return;
                    };
                    self.step = self.step.saturating_add(1);

                    let mut wds: Vec<u32> = if weekdays.is_empty() {
                        vec![self.anchor.weekday().num_days_from_monday()]
                    } else {
                        weekdays
                            .iter()
                            .map(|w| w.to_chrono().num_days_from_monday())
                            .collect()
                    };
                    wds.sort_unstable();
                    wds.dedup();
                    let dates: Vec<NaiveDate> = wds
                        .into_iter()
                        .filter_map(|offset| {
                            let delta = days_offset
                                .checked_add(offset as i64)?
                                .checked_sub(anchor_dow)?;
                            Duration::try_days(delta)
                                .and_then(|dur| self.anchor.checked_add_signed(dur))
                        })
                        .collect();
                    if dates.is_empty() {
                        if days_offset > 0 {
                            self.exhausted = true;
                            return;
                        }
                        continue;
                    }
                    dates
                }
                CalendarPattern::MonthlyDay {
                    every_n_months,
                    day,
                    ..
                } => {
                    let n = (*every_n_months).max(1) as i64;
                    let Some(delta) = self.step.checked_mul(n) else {
                        self.exhausted = true;
                        return;
                    };
                    let total_months =
                        (self.anchor.year() as i64) * 12 + (self.anchor.month0() as i64) + delta;
                    self.step = self.step.saturating_add(1);
                    let Ok(y) = i32::try_from(total_months.div_euclid(12)) else {
                        self.exhausted = true;
                        return;
                    };
                    let m = (total_months.rem_euclid(12) as u32) + 1;
                    let dim = days_in_month(y, m);
                    let d = match day {
                        DayOfMonth::Day { day } => (*day).clamp(1, dim),
                        DayOfMonth::Last => dim,
                    };
                    match NaiveDate::from_ymd_opt(y, m, d) {
                        Some(date) => vec![date],
                        None => {
                            self.exhausted = true;
                            return;
                        }
                    }
                }
                CalendarPattern::MonthlyWeekday {
                    every_n_months,
                    nth,
                    weekday,
                    ..
                } => {
                    let n = (*every_n_months).max(1) as i64;
                    let Some(delta) = self.step.checked_mul(n) else {
                        self.exhausted = true;
                        return;
                    };
                    let total_months =
                        (self.anchor.year() as i64) * 12 + (self.anchor.month0() as i64) + delta;
                    self.step = self.step.saturating_add(1);
                    let Ok(y) = i32::try_from(total_months.div_euclid(12)) else {
                        self.exhausted = true;
                        return;
                    };
                    let m = (total_months.rem_euclid(12) as u32) + 1;
                    match nth_weekday_of_month(y, m, *nth, *weekday) {
                        Some(date) => vec![date],
                        None => {
                            self.exhausted = true;
                            return;
                        }
                    }
                }
                CalendarPattern::Yearly { dates } => {
                    if dates.is_empty() {
                        self.exhausted = true;
                        return;
                    }
                    let Some(y) = self
                        .step
                        .try_into()
                        .ok()
                        .and_then(|s: i32| self.anchor.year().checked_add(s))
                    else {
                        self.exhausted = true;
                        return;
                    };
                    self.step = self.step.saturating_add(1);
                    let mut list: Vec<NaiveDate> = dates
                        .iter()
                        .map(|md| make_clamped_month_day(y, *md))
                        .collect();
                    list.sort_unstable();
                    list.dedup();
                    list
                }
            };

            if candidates.is_empty() || candidates.first().is_some_and(|&d| d > self.max_date) {
                self.exhausted = true;
                return;
            }

            for d in candidates {
                if d < self.anchor || d > self.max_date {
                    continue;
                }
                if let Some(season) = self.season
                    && !is_in_season(d, season)
                {
                    continue;
                }
                self.buffer.push(d);
            }

            if !self.buffer.is_empty() {
                return;
            }
        }
    }
}

impl Iterator for CalendarSlotIter {
    type Item = NaiveDate;

    fn next(&mut self) -> Option<Self::Item> {
        if self.exhausted {
            return None;
        }
        if self.buf_idx >= self.buffer.len() {
            self.refill();
            if self.exhausted || self.buffer.is_empty() {
                return None;
            }
        }
        let item = self.buffer[self.buf_idx];
        self.buf_idx += 1;
        Some(item)
    }
}

/// Returns the first calendar slot on or after `min_date`.
pub fn next_calendar_slot_on_or_after(
    pattern: &CalendarPattern,
    fallback_start: NaiveDate,
    season: Option<SeasonWindow>,
    min_date: NaiveDate,
) -> Option<NaiveDate> {
    next_calendar_slot_on_or_after_filtered(pattern, fallback_start, season, min_date, &[])
}

fn next_calendar_slot_on_or_after_filtered(
    pattern: &CalendarPattern,
    fallback_start: NaiveDate,
    season: Option<SeasonWindow>,
    min_date: NaiveDate,
    skip_away: &[(NaiveDate, NaiveDate)],
) -> Option<NaiveDate> {
    CalendarSlotIter::new(pattern, fallback_start, season, min_date)
        .find(|&d| d >= min_date && !is_date_away(d, skip_away))
}

/// Computes smooth normalized dueness for `Calendar` and `Once` schedules.
fn calendar_or_once_dueness(
    due: NaiveDate,
    today: NaiveDate,
    lead_days: i32,
    stacked_open_count: i32,
) -> f64 {
    let lead = lead_days.max(1) as f64;
    let days_until = (due - today).num_days();
    if days_until > lead as i64 {
        0.0
    } else if days_until > 0 {
        (1.0 - (days_until as f64) / (lead + 1.0)).max(0.0)
    } else if days_until == 0 {
        1.0 + 0.5 * (stacked_open_count.saturating_sub(1) as f64)
    } else {
        let days_overdue = (-days_until) as f64;
        1.0 + days_overdue / (lead + 1.0) + 0.5 * (stacked_open_count.saturating_sub(1) as f64)
    }
}

/// Computes the effective ownership for `task` by folding active `Completed` events written
/// after `task.ownership_anchor_event_id` forward onto the configured baseline `task.ownership`.
///
/// Because rotation turns are derived purely from the append-only event log, completing and
/// undoing events in any order (including interleaved with manual reassignments) always yields
/// the exact turn without mutating or reverse-patching stored ownership snapshots.
pub fn effective_ownership(task: &Task, events: &[TaskEvent]) -> Ownership {
    if !matches!(task.ownership, Ownership::Rotating { .. }) {
        return task.ownership.clone();
    }
    let anchor = task.ownership_anchor_event_id.as_deref();
    let mut completions: Vec<&TaskEvent> = events
        .iter()
        .filter(|e| {
            e.task_id == task.id
                && e.undone_at.is_none()
                && e.kind == TaskEventKind::Completed
                && anchor.is_none_or(|a| e.id.as_str() > a)
        })
        .collect();
    completions.sort_by(|a, b| a.id.cmp(&b.id));
    let mut ownership = task.ownership.clone();
    for ev in completions {
        ownership = advance_ownership(&ownership, ev.actor_user_id.as_deref());
    }
    ownership
}

/// Projects a task's current status, dueness, open occurrences, and next due date/time
/// purely from the task definition, event log, away periods, current timestamp, and household timezone.
pub fn project_task(
    task: &Task,
    events: &[TaskEvent],
    away_periods: &[AwayPeriod],
    now: DateTime<Utc>,
    tz: Tz,
) -> TaskProjection {
    let today = local_date_in_tz(now, tz);
    let created_date = local_date_in_tz(task.created_at, tz);
    let resolved_ownership = effective_ownership(task, events);
    let effective_assignee = effective_assignee_id(&resolved_ownership);

    // Filter to non-undone events for this task, preserving chronological order.
    let mut active_events: Vec<&TaskEvent> = events
        .iter()
        .filter(|e| e.task_id == task.id && e.undone_at.is_none())
        .collect();
    active_events.sort_by_key(|e| e.occurred_at);

    // Last actual completion (Completed only; Skipped never fakes a completion).
    let last_completed = active_events
        .iter()
        .rev()
        .find(|e| e.kind == TaskEventKind::Completed)
        .copied();
    let last_completed_at = last_completed.map(|e| e.occurred_at);
    let last_completed_by = last_completed.and_then(|e| e.actor_user_id.clone());

    // Action events that satisfy/advance a recurrence cycle (Completed or Skipped).
    let action_events: Vec<&TaskEvent> = active_events
        .iter()
        .copied()
        .filter(|e| matches!(e.kind, TaskEventKind::Completed | TaskEventKind::Skipped))
        .collect();

    let base_projection = |bucket: TaskStatusBucket,
                           dueness: Option<f64>,
                           next_due_date: Option<NaiveDate>,
                           next_due_at: Option<DateTime<Utc>>,
                           open_occurrence_dates: Vec<NaiveDate>,
                           reason: String| TaskProjection {
        bucket,
        dueness,
        next_due_date,
        next_due_at,
        open_occurrence_count: open_occurrence_dates.len() as i32,
        open_occurrence_dates,
        effective_assignee_id: effective_assignee.clone(),
        last_completed_at,
        last_completed_by: last_completed_by.clone(),
        reason,
    };

    // 1. Archived tasks are always Completed.
    if task.archived_at.is_some() {
        return base_projection(
            TaskStatusBucket::Completed,
            None,
            None,
            None,
            Vec::new(),
            "Archived".to_string(),
        );
    }

    // 2. Manually paused tasks.
    if task.paused {
        return base_projection(
            TaskStatusBucket::Paused,
            None,
            None,
            None,
            Vec::new(),
            "Paused".to_string(),
        );
    }

    // 3. Active snooze defers visibility until `snoozed_until`.
    if let Some(until) = task.snoozed_until
        && until > now
    {
        let until_date = local_date_in_tz(until, tz);
        return base_projection(
            TaskStatusBucket::Snoozed,
            None,
            Some(until_date),
            Some(until),
            Vec::new(),
            format!("Snoozed until {}", format_month_day(until_date)),
        );
    }

    // 4. Starlark `schedule_task` due override (active until completed/skipped at or after override boundary).
    let typed_override = task
        .due_override
        .or_else(|| task.due_override_at.map(|at| DueOverride::At { at }));
    let effective_override: Option<(NaiveDate, DateTime<Utc>, bool)> =
        typed_override.map(|ov| match ov {
            DueOverride::Date { date } => (date, start_of_local_day_utc(date, tz), true),
            DueOverride::At { at } => (local_date_in_tz(at, tz), at, false),
        });
    if let Some((override_date, override_at, is_date_only)) = effective_override {
        let satisfied_after_override = if is_date_only {
            action_events
                .iter()
                .any(|e| local_date_in_tz(e.occurred_at, tz) >= override_date)
        } else {
            action_events.iter().any(|e| e.occurred_at >= override_at)
        };
        if !satisfied_after_override {
            let projected_due_at = if is_date_only {
                None
            } else {
                Some(override_at)
            };
            let lead_days = task.modifiers.lead_days.unwrap_or(DEFAULT_LEAD_DAYS).max(0);
            if override_date < today {
                let late = (today - override_date).num_days();
                let dueness = calendar_or_once_dueness(override_date, today, lead_days, 1);
                return base_projection(
                    TaskStatusBucket::Overdue,
                    Some(dueness),
                    Some(override_date),
                    projected_due_at,
                    vec![override_date],
                    format!("{late}d late"),
                );
            } else if override_date == today {
                if is_date_only || override_at <= now {
                    let reason = if is_date_only {
                        "Today".to_string()
                    } else {
                        format!(
                            "Today at {}",
                            format_local_time(override_at.with_timezone(&tz))
                        )
                    };
                    return base_projection(
                        TaskStatusBucket::DueToday,
                        Some(1.0),
                        Some(override_date),
                        projected_due_at,
                        vec![override_date],
                        reason,
                    );
                }
                let local_time = override_at.with_timezone(&tz);
                return base_projection(
                    TaskStatusBucket::Upcoming,
                    Some(0.9),
                    Some(override_date),
                    Some(override_at),
                    Vec::new(),
                    format!("Today at {}", format_local_time(local_time)),
                );
            } else {
                let days_until = (override_date - today).num_days();
                let dueness = calendar_or_once_dueness(override_date, today, lead_days, 0);
                let bucket = if days_until <= lead_days as i64 {
                    TaskStatusBucket::Upcoming
                } else {
                    TaskStatusBucket::Scheduled
                };
                return base_projection(
                    bucket,
                    Some(dueness),
                    Some(override_date),
                    projected_due_at,
                    Vec::new(),
                    format_days_until(days_until),
                );
            }
        }
    }

    // 5. Schedule-specific projection.
    match &task.schedule {
        Schedule::Once { due } => {
            if let Some(last_action) = action_events.last() {
                let reason = match last_action.kind {
                    TaskEventKind::Skipped => "Skipped",
                    _ => "Completed",
                };
                return base_projection(
                    TaskStatusBucket::Completed,
                    None,
                    None,
                    None,
                    Vec::new(),
                    reason.to_string(),
                );
            }

            let Some(due_date) = *due else {
                return base_projection(
                    TaskStatusBucket::Anytime,
                    None,
                    None,
                    None,
                    Vec::new(),
                    String::new(),
                );
            };

            let lead_days = task.modifiers.lead_days.unwrap_or(DEFAULT_LEAD_DAYS).max(0);
            if due_date < today {
                let late = (today - due_date).num_days();
                let dueness = calendar_or_once_dueness(due_date, today, lead_days, 1);
                base_projection(
                    TaskStatusBucket::Overdue,
                    Some(dueness),
                    Some(due_date),
                    None,
                    vec![due_date],
                    format!("{late}d late"),
                )
            } else if due_date == today {
                base_projection(
                    TaskStatusBucket::DueToday,
                    Some(1.0),
                    Some(due_date),
                    None,
                    vec![due_date],
                    "Today".to_string(),
                )
            } else {
                let days_until = (due_date - today).num_days();
                let dueness = calendar_or_once_dueness(due_date, today, lead_days, 0);
                let bucket = if days_until <= lead_days as i64 {
                    TaskStatusBucket::Upcoming
                } else {
                    TaskStatusBucket::Scheduled
                };
                base_projection(
                    bucket,
                    Some(dueness),
                    Some(due_date),
                    None,
                    Vec::new(),
                    format_days_until(days_until),
                )
            }
        }

        Schedule::AfterCompletion { interval } => {
            // Season check: dormant outside active season.
            if let Some(season) = task.modifiers.season
                && !is_in_season(today, season)
            {
                let next_start = next_season_start(today, season);
                return base_projection(
                    TaskStatusBucket::DormantSeason,
                    None,
                    Some(next_start),
                    None,
                    Vec::new(),
                    format!("Dormant until {}", format_month_day(next_start)),
                );
            }

            let anchor = action_events
                .last()
                .map(|e| local_date_in_tz(e.occurred_at, tz))
                .unwrap_or(created_date);

            let pause_while_away = matches!(
                task.modifiers.away_behavior,
                None | Some(AwayBehavior::PauseWhileAway)
            );
            let merged_away = if pause_while_away {
                merge_away_periods(away_periods)
            } else {
                Vec::new()
            };
            let active_away = if pause_while_away {
                away_periods
                    .iter()
                    .find(|p| p.start_date <= today && today <= p.end_date)
            } else {
                None
            };

            // If inside an active season and anchor was from before this season started,
            // wake cleanly at season start without winter overdue debt.
            let woke_at_season_start = task.modifiers.season.and_then(|season| {
                let season_start = current_season_start(today, season);
                if anchor < season_start {
                    Some(season_start)
                } else {
                    None
                }
            });

            let (due, effective_elapsed, interval_days) = if let Some(season_start) =
                woke_at_season_start
            {
                let ref_due = add_calendar_duration(season_start, *interval);
                let base_interval = (ref_due - season_start).num_days().max(1);
                let away_shifted_due = if pause_while_away {
                    // If away on/after season_start, shift wake-up date by overlapping away days starting at season_start.
                    shift_due_for_away(season_start - Duration::days(1), season_start, &merged_away)
                } else {
                    season_start
                };
                let due = match &task.modifiers.preferred_days {
                    Some(pref) => snap_to_preferred_days(away_shifted_due, anchor, pref),
                    None => away_shifted_due,
                };
                let days_since_due = (today - due).num_days();
                let away_after_due = if pause_while_away && today > due {
                    count_away_days_in_range(due + Duration::days(1), today, &merged_away)
                } else {
                    0
                };
                let eff_elapsed = if days_since_due >= 0 {
                    base_interval + (days_since_due - away_after_due).max(0)
                } else {
                    (base_interval + days_since_due).max(0)
                };
                (due, eff_elapsed, base_interval)
            } else {
                let base_due = add_calendar_duration(anchor, *interval);
                let away_shifted = if pause_while_away {
                    shift_due_for_away(anchor, base_due, &merged_away)
                } else {
                    base_due
                };
                let snapped_due = match &task.modifiers.preferred_days {
                    Some(pref) => snap_to_preferred_days(away_shifted, anchor, pref),
                    None => away_shifted,
                };

                let raw_span = (snapped_due - anchor).num_days().max(1);
                let away_in_span = if pause_while_away {
                    count_away_days_in_range(anchor + Duration::days(1), snapped_due, &merged_away)
                } else {
                    0
                };
                let interval_days = (raw_span - away_in_span).max(1);

                let raw_elapsed = (today - anchor).num_days().max(0);
                let away_elapsed = if pause_while_away {
                    count_away_days_in_range(anchor + Duration::days(1), today, &merged_away)
                } else {
                    0
                };
                let effective_elapsed = (raw_elapsed - away_elapsed).max(0);

                // If snapped_due lands outside active season, roll next due to next season start.
                let final_due = match task.modifiers.season {
                    Some(season) if !is_in_season(snapped_due, season) => {
                        next_season_start(snapped_due, season)
                    }
                    _ => snapped_due,
                };

                (final_due, effective_elapsed, interval_days)
            };

            let dueness = (effective_elapsed as f64 / interval_days as f64).max(0.0);

            if let Some(ap) = active_away {
                return base_projection(
                    TaskStatusBucket::PausedAway,
                    None,
                    Some(due),
                    None,
                    Vec::new(),
                    format!("Paused · {}", ap.label),
                );
            }

            if today > due {
                let late = (today - due).num_days();
                base_projection(
                    TaskStatusBucket::Overdue,
                    Some(dueness),
                    Some(due),
                    None,
                    vec![due],
                    format!("{late}d late"),
                )
            } else if today == due {
                base_projection(
                    TaskStatusBucket::DueToday,
                    Some(dueness.max(1.0)),
                    Some(due),
                    None,
                    vec![due],
                    "Today".to_string(),
                )
            } else {
                let days_until = (due - today).num_days();
                let lead_dueness = task.modifiers.lead_dueness.unwrap_or(DEFAULT_LEAD_DUENESS);
                let within_lead_days = task
                    .modifiers
                    .lead_days
                    .is_some_and(|ld| days_until <= ld.max(0) as i64);
                let bucket = if dueness >= lead_dueness || within_lead_days {
                    TaskStatusBucket::Upcoming
                } else {
                    TaskStatusBucket::Fresh
                };
                base_projection(
                    bucket,
                    Some(dueness),
                    Some(due),
                    None,
                    Vec::new(),
                    format_days_until(days_until),
                )
            }
        }

        Schedule::Calendar {
            pattern,
            miss_policy,
        } => {
            let pause_while_away =
                task.modifiers.away_behavior == Some(AwayBehavior::PauseWhileAway);
            let merged_away = if pause_while_away {
                merge_away_periods(away_periods)
            } else {
                Vec::new()
            };

            // Season check: dormant outside active season (respecting away filter on next wake-up slot).
            if let Some(season) = task.modifiers.season
                && !is_in_season(today, season)
            {
                let next_start = next_season_start(today, season);
                let next_due = next_calendar_slot_on_or_after_filtered(
                    pattern,
                    created_date,
                    Some(season),
                    next_start,
                    &merged_away,
                );
                return base_projection(
                    TaskStatusBucket::DormantSeason,
                    None,
                    next_due,
                    None,
                    Vec::new(),
                    format!("Dormant until {}", format_month_day(next_start)),
                );
            }

            // Away check: default for Calendar is KeepActive; PauseWhileAway freezes while away
            // and skips slots falling inside away periods (preserving obligations from before departure).
            if pause_while_away
                && let Some(ap) = away_periods
                    .iter()
                    .find(|p| p.start_date <= today && today <= p.end_date)
            {
                let next_after_away = next_calendar_slot_on_or_after_filtered(
                    pattern,
                    created_date,
                    task.modifiers.season,
                    add_days_clamped(ap.end_date, 1),
                    &merged_away,
                );
                return base_projection(
                    TaskStatusBucket::PausedAway,
                    None,
                    next_after_away,
                    None,
                    Vec::new(),
                    format!("Paused · {}", ap.label),
                );
            }

            let lead_days = task.modifiers.lead_days.unwrap_or(DEFAULT_LEAD_DAYS).max(0);
            let base_start = pattern_start_date(pattern, created_date);
            // Seasonal tasks waking up in a new season never carry unsatisfied debt from prior seasons.
            let start = match task.modifiers.season {
                Some(season) => base_start.max(current_season_start(today, season)),
                None => base_start,
            };

            match *miss_policy {
                MissPolicy::Accumulate => {
                    let mut explicit_satisfied: BTreeSet<NaiveDate> = BTreeSet::new();
                    let mut fifo_count: usize = 0;
                    for ev in &action_events {
                        if let Some(occ) = ev.for_occurrence_date {
                            explicit_satisfied.insert(occ);
                        } else if local_date_in_tz(ev.occurred_at, tz) >= start {
                            fifo_count += 1;
                        }
                    }

                    let mut open_dates: Vec<NaiveDate> = Vec::new();
                    let mut next_future_slot: Option<NaiveDate> = None;

                    for slot in
                        CalendarSlotIter::new(pattern, created_date, task.modifiers.season, start)
                    {
                        if slot < start || is_date_away(slot, &merged_away) {
                            continue;
                        }
                        if explicit_satisfied.contains(&slot) {
                            continue;
                        }
                        if fifo_count > 0 {
                            fifo_count -= 1;
                            continue;
                        }
                        if slot <= today {
                            open_dates.push(slot);
                        } else {
                            next_future_slot = Some(slot);
                            break;
                        }
                    }

                    if let Some(&oldest) = open_dates.first() {
                        let open_count = open_dates.len() as i32;
                        let dueness =
                            calendar_or_once_dueness(oldest, today, lead_days, open_count);
                        if oldest < today {
                            let late = (today - oldest).num_days();
                            let reason = if open_count > 1 {
                                format!("{open_count} owed · {late}d late")
                            } else {
                                format!("{late}d late")
                            };
                            base_projection(
                                TaskStatusBucket::Overdue,
                                Some(dueness),
                                Some(oldest),
                                None,
                                open_dates,
                                reason,
                            )
                        } else {
                            base_projection(
                                TaskStatusBucket::DueToday,
                                Some(dueness),
                                Some(oldest),
                                None,
                                open_dates,
                                "Today".to_string(),
                            )
                        }
                    } else if let Some(future_due) = next_future_slot {
                        let days_until = (future_due - today).num_days();
                        let dueness = calendar_or_once_dueness(future_due, today, lead_days, 0);
                        let bucket = if days_until <= lead_days as i64 {
                            TaskStatusBucket::Upcoming
                        } else {
                            TaskStatusBucket::Scheduled
                        };
                        base_projection(
                            bucket,
                            Some(dueness),
                            Some(future_due),
                            None,
                            Vec::new(),
                            format_days_until(days_until),
                        )
                    } else {
                        base_projection(
                            TaskStatusBucket::Scheduled,
                            None,
                            None,
                            None,
                            Vec::new(),
                            "No upcoming".to_string(),
                        )
                    }
                }

                MissPolicy::Sticky => {
                    let search_from = match action_events.last() {
                        Some(last) => {
                            let acted_date = local_date_in_tz(last.occurred_at, tz);
                            let ref_date = last
                                .for_occurrence_date
                                .map(|d| d.max(acted_date))
                                .unwrap_or(acted_date);
                            (ref_date + Duration::days(1)).max(start)
                        }
                        None => start,
                    };

                    let next_slot = next_calendar_slot_on_or_after_filtered(
                        pattern,
                        created_date,
                        task.modifiers.season,
                        search_from,
                        &merged_away,
                    );

                    match next_slot {
                        Some(due) if due < today => {
                            let late = (today - due).num_days();
                            let dueness = calendar_or_once_dueness(due, today, lead_days, 1);
                            base_projection(
                                TaskStatusBucket::Overdue,
                                Some(dueness),
                                Some(due),
                                None,
                                vec![due],
                                format!("{late}d late"),
                            )
                        }
                        Some(due) if due == today => base_projection(
                            TaskStatusBucket::DueToday,
                            Some(1.0),
                            Some(due),
                            None,
                            vec![due],
                            "Today".to_string(),
                        ),
                        Some(due) => {
                            let days_until = (due - today).num_days();
                            let dueness = calendar_or_once_dueness(due, today, lead_days, 0);
                            let bucket = if days_until <= lead_days as i64 {
                                TaskStatusBucket::Upcoming
                            } else {
                                TaskStatusBucket::Scheduled
                            };
                            base_projection(
                                bucket,
                                Some(dueness),
                                Some(due),
                                None,
                                Vec::new(),
                                format_days_until(days_until),
                            )
                        }
                        None => base_projection(
                            TaskStatusBucket::Scheduled,
                            None,
                            None,
                            None,
                            Vec::new(),
                            "No upcoming".to_string(),
                        ),
                    }
                }

                MissPolicy::Expire { grace_hours } => {
                    let grace = Duration::hours(grace_hours.max(0) as i64);
                    let lookback_days = (grace_hours.max(0) as i64 / 24) + 2;
                    let min_search = (today - Duration::days(lookback_days)).max(start);

                    let mut explicit_satisfied: BTreeSet<NaiveDate> = BTreeSet::new();
                    let mut untargeted_event_times: Vec<DateTime<Utc>> = Vec::new();
                    for ev in &action_events {
                        if let Some(occ) = ev.for_occurrence_date {
                            explicit_satisfied.insert(occ);
                        } else {
                            untargeted_event_times.push(ev.occurred_at);
                        }
                    }

                    // Scan slots from `min_search` forward, matching untargeted completions
                    // to the earliest slot whose `[start_of_day(d), expiry(d))` window covers it.
                    let mut matched_event_indices: BTreeSet<usize> = BTreeSet::new();
                    let mut active_slot: Option<NaiveDate> = None;

                    for slot in CalendarSlotIter::new(
                        pattern,
                        created_date,
                        task.modifiers.season,
                        min_search,
                    ) {
                        if slot < min_search || is_date_away(slot, &merged_away) {
                            continue;
                        }
                        let slot_start = start_of_local_day_utc(slot, tz);
                        let slot_expiry = end_of_local_day_utc(slot, tz) + grace;

                        let satisfied = explicit_satisfied.contains(&slot)
                            || untargeted_event_times
                                .iter()
                                .enumerate()
                                .find(|(idx, t)| {
                                    !matched_event_indices.contains(idx)
                                        && **t >= slot_start
                                        && **t < slot_expiry
                                })
                                .map(|(idx, _)| {
                                    matched_event_indices.insert(idx);
                                    true
                                })
                                .unwrap_or(false);

                        if satisfied {
                            continue;
                        }
                        if slot_expiry > now {
                            active_slot = Some(slot);
                            break;
                        }
                    }

                    match active_slot {
                        Some(due) if due < today => {
                            let dueness = calendar_or_once_dueness(due, today, lead_days, 1);
                            let remaining_hours = ((end_of_local_day_utc(due, tz) + grace) - now)
                                .num_hours()
                                .max(0);
                            base_projection(
                                TaskStatusBucket::Overdue,
                                Some(dueness),
                                Some(due),
                                None,
                                vec![due],
                                format!("{remaining_hours}h grace left"),
                            )
                        }
                        Some(due) if due == today => base_projection(
                            TaskStatusBucket::DueToday,
                            Some(1.0),
                            Some(due),
                            None,
                            vec![due],
                            "Today".to_string(),
                        ),
                        Some(due) => {
                            let days_until = (due - today).num_days();
                            let dueness = calendar_or_once_dueness(due, today, lead_days, 0);
                            let bucket = if days_until <= lead_days as i64 {
                                TaskStatusBucket::Upcoming
                            } else {
                                TaskStatusBucket::Scheduled
                            };
                            base_projection(
                                bucket,
                                Some(dueness),
                                Some(due),
                                None,
                                Vec::new(),
                                format_days_until(days_until),
                            )
                        }
                        None => base_projection(
                            TaskStatusBucket::Scheduled,
                            None,
                            None,
                            None,
                            Vec::new(),
                            "No upcoming".to_string(),
                        ),
                    }
                }
            }
        }
    }
}

fn format_weekday_short(wd: Weekday) -> &'static str {
    match wd {
        Weekday::Mon => "Mon",
        Weekday::Tue => "Tue",
        Weekday::Wed => "Wed",
        Weekday::Thu => "Thu",
        Weekday::Fri => "Fri",
        Weekday::Sat => "Sat",
        Weekday::Sun => "Sun",
    }
}

fn format_duration(d: CalendarDuration) -> String {
    let n = d.count.max(1);
    let unit = match (n, d.unit) {
        (1, DurationUnit::Days) => "day",
        (_, DurationUnit::Days) => "days",
        (1, DurationUnit::Weeks) => "week",
        (_, DurationUnit::Weeks) => "weeks",
        (1, DurationUnit::Months) => "month",
        (_, DurationUnit::Months) => "months",
        (1, DurationUnit::Years) => "year",
        (_, DurationUnit::Years) => "years",
    };
    if n == 1 {
        format!("every {unit}")
    } else {
        format!("every {n} {unit}")
    }
}

/// Formats a human-readable summary of a task's schedule and modifiers.
pub fn describe_schedule(schedule: &Schedule, modifiers: &TaskModifiers) -> String {
    let mut parts: Vec<String> = Vec::new();
    match schedule {
        Schedule::Once { due } => match due {
            Some(d) => parts.push(format!("One-off due {d}")),
            None => parts.push("One-off task (no due date)".to_string()),
        },
        Schedule::AfterCompletion { interval } => {
            parts.push(format!(
                "{} after completion",
                capitalize_first(&format_duration(*interval))
            ));
            if let Some(pref) = &modifiers.preferred_days
                && !pref.weekdays.is_empty()
            {
                let days: Vec<&str> = pref
                    .weekdays
                    .iter()
                    .map(|w| format_weekday_short(*w))
                    .collect();
                let mode = match pref.mode {
                    SnapMode::Next => "next",
                    SnapMode::Nearest => "nearest",
                };
                parts.push(format!("snapped to {} ({mode})", days.join("/")));
            }
        }
        Schedule::Calendar {
            pattern,
            miss_policy,
        } => {
            let pat = match pattern {
                CalendarPattern::Daily { every_n_days, .. } => {
                    if *every_n_days <= 1 {
                        "Every day".to_string()
                    } else {
                        format!("Every {every_n_days} days")
                    }
                }
                CalendarPattern::Weekly {
                    every_n_weeks,
                    weekdays,
                    ..
                } => {
                    let days: Vec<&str> =
                        weekdays.iter().map(|w| format_weekday_short(*w)).collect();
                    let day_str = if days.is_empty() {
                        "anchor weekday".to_string()
                    } else {
                        days.join(", ")
                    };
                    if *every_n_weeks <= 1 {
                        format!("Weekly on {day_str}")
                    } else {
                        format!("Every {every_n_weeks} weeks on {day_str}")
                    }
                }
                CalendarPattern::MonthlyDay {
                    every_n_months,
                    day,
                    ..
                } => {
                    let day_str = match day {
                        DayOfMonth::Day { day } => format!("day {day}"),
                        DayOfMonth::Last => "last day".to_string(),
                    };
                    if *every_n_months <= 1 {
                        format!("Monthly on {day_str}")
                    } else {
                        format!("Every {every_n_months} months on {day_str}")
                    }
                }
                CalendarPattern::MonthlyWeekday {
                    every_n_months,
                    nth,
                    weekday,
                    ..
                } => {
                    let nth_str = match nth {
                        NthWeekday::First => "first",
                        NthWeekday::Second => "second",
                        NthWeekday::Third => "third",
                        NthWeekday::Fourth => "fourth",
                        NthWeekday::Last => "last",
                    };
                    let wd_str = format_weekday_short(*weekday);
                    if *every_n_months <= 1 {
                        format!("Monthly on the {nth_str} {wd_str}")
                    } else {
                        format!("Every {every_n_months} months on the {nth_str} {wd_str}")
                    }
                }
                CalendarPattern::Yearly { dates } => {
                    let list: Vec<String> = dates
                        .iter()
                        .map(|md| format!("{} {}", short_month_name(md.month), md.day))
                        .collect();
                    format!("Yearly on {}", list.join(", "))
                }
            };
            let policy = match miss_policy {
                MissPolicy::Accumulate => "missed occurrences accumulate".to_string(),
                MissPolicy::Sticky => "stays overdue as one item".to_string(),
                MissPolicy::Expire { grace_hours } => {
                    format!("expires after {grace_hours}h grace")
                }
            };
            parts.push(format!("{pat} ({policy})"));
        }
    }

    if let Some(season) = modifiers.season {
        parts.push(format!(
            "active {} {}–{} {}",
            short_month_name(season.start.month),
            season.start.day,
            short_month_name(season.end.month),
            season.end.day
        ));
    }

    parts.join(", ")
}

fn capitalize_first(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

fn format_preview_label(date: NaiveDate, index: usize) -> String {
    let wd = format_weekday_short(Weekday::from_chrono(date.weekday()));
    format!("#{} · {}, {}", index + 1, wd, format_month_day(date))
}

fn next_after_completion_date(
    anchor: NaiveDate,
    interval: CalendarDuration,
    modifiers: &TaskModifiers,
    merged_away: &[(NaiveDate, NaiveDate)],
) -> NaiveDate {
    let pause_while_away = matches!(
        modifiers.away_behavior,
        None | Some(AwayBehavior::PauseWhileAway)
    );
    let effective_anchor = match modifiers.season {
        Some(season) if !is_in_season(anchor, season) => next_season_start(anchor, season),
        _ => anchor,
    };

    // If anchor was outside season, the first wake-up is at season start.
    if effective_anchor > anchor {
        let shifted = if pause_while_away {
            shift_due_for_away(
                effective_anchor - Duration::days(1),
                effective_anchor,
                merged_away,
            )
        } else {
            effective_anchor
        };
        return match &modifiers.preferred_days {
            Some(pref) => snap_to_preferred_days(shifted, anchor, pref),
            None => shifted,
        };
    }

    let base_due = add_calendar_duration(anchor, interval);
    let away_shifted = if pause_while_away {
        shift_due_for_away(anchor, base_due, merged_away)
    } else {
        base_due
    };
    let snapped = match &modifiers.preferred_days {
        Some(pref) => snap_to_preferred_days(away_shifted, anchor, pref),
        None => away_shifted,
    };

    match modifiers.season {
        Some(season) if !is_in_season(snapped, season) => next_season_start(snapped, season),
        _ => snapped,
    }
}

/// Generates a stateless schedule preview showing human summary, next `count` occurrences,
/// what happens if completed late, and what happens if slots are missed.
pub fn preview_schedule(
    req: &SchedulePreviewRequest,
    active_away_periods: &[AwayPeriod],
    now: DateTime<Utc>,
    tz: Tz,
) -> SchedulePreviewResponse {
    let today = local_date_in_tz(now, tz);
    let start_date = req.start_date.unwrap_or(today);
    let count = req.count.unwrap_or(DEFAULT_PREVIEW_COUNT).clamp(1, 50) as usize;
    let late_days = req
        .simulate_late_days
        .unwrap_or(DEFAULT_SIMULATE_LATE_DAYS)
        .clamp(0, 3650) as i64;
    let miss_count = req
        .simulate_miss_count
        .unwrap_or(DEFAULT_SIMULATE_MISS_COUNT)
        .clamp(1, 20) as usize;

    let include_away = req.include_active_away_periods.unwrap_or(true);
    let away_slice: &[AwayPeriod] = if include_away {
        active_away_periods
    } else {
        &[]
    };
    let merged_away = merge_away_periods(away_slice);
    let summary = describe_schedule(&req.schedule, &req.modifiers);

    match &req.schedule {
        Schedule::Once { due } => {
            let upcoming = match *due {
                Some(d) => vec![PreviewOccurrence {
                    date: d,
                    label: format_preview_label(d, 0),
                }],
                None => Vec::new(),
            };
            let if_missed = due.map(|d| PreviewMissOutcome {
                summary: format!(
                    "Stays overdue from {} until completed.",
                    format_month_day(d)
                ),
                open_count: 1,
                next_due_date: Some(d),
            });
            SchedulePreviewResponse {
                summary,
                upcoming,
                if_completed_late: Vec::new(),
                if_missed,
            }
        }

        Schedule::AfterCompletion { interval } => {
            let mut upcoming = Vec::with_capacity(count);
            let mut cursor = start_date;
            for i in 0..count {
                let next =
                    next_after_completion_date(cursor, *interval, &req.modifiers, &merged_away);
                upcoming.push(PreviewOccurrence {
                    date: next,
                    label: format_preview_label(next, i),
                });
                cursor = next;
            }

            let mut if_completed_late = Vec::with_capacity(count);
            if let Some(first) = upcoming.first() {
                let mut late_cursor = add_days_clamped(first.date, late_days);
                for i in 0..count {
                    let next = next_after_completion_date(
                        late_cursor,
                        *interval,
                        &req.modifiers,
                        &merged_away,
                    );
                    if_completed_late.push(PreviewOccurrence {
                        date: next,
                        label: format_preview_label(next, i),
                    });
                    late_cursor = next;
                }
            }

            let if_missed = Some(PreviewMissOutcome {
                summary: "Stays overdue as 1 item with rising dueness until completed or skipped."
                    .to_string(),
                open_count: 1,
                next_due_date: upcoming.first().map(|o| o.date),
            });

            SchedulePreviewResponse {
                summary,
                upcoming,
                if_completed_late,
                if_missed,
            }
        }

        Schedule::Calendar {
            pattern,
            miss_policy,
        } => {
            let anchor_fallback = req.anchor_fallback_date.unwrap_or(start_date);
            let pause_while_away =
                req.modifiers.away_behavior == Some(AwayBehavior::PauseWhileAway);
            let skip_away: &[(NaiveDate, NaiveDate)] =
                if pause_while_away { &merged_away } else { &[] };
            let total_needed = count.max(miss_count + 1) + 1;
            let raw_slots: Vec<NaiveDate> =
                CalendarSlotIter::new(pattern, anchor_fallback, req.modifiers.season, start_date)
                    .filter(|&d| d >= start_date && !is_date_away(d, skip_away))
                    .take(total_needed)
                    .collect();

            let upcoming: Vec<PreviewOccurrence> = raw_slots
                .iter()
                .take(count)
                .enumerate()
                .map(|(i, &d)| PreviewOccurrence {
                    date: d,
                    label: format_preview_label(d, i),
                })
                .collect();

            let if_completed_late: Vec<PreviewOccurrence> = if let Some(&first) = raw_slots.first()
            {
                let late_completion_date = add_days_clamped(first, late_days);
                let late_dates: Vec<NaiveDate> = match *miss_policy {
                    MissPolicy::Accumulate => {
                        raw_slots.iter().copied().skip(1).take(count).collect()
                    }
                    MissPolicy::Sticky | MissPolicy::Expire { .. } => {
                        let after = add_days_clamped(late_completion_date, 1);
                        CalendarSlotIter::new(pattern, anchor_fallback, req.modifiers.season, after)
                            .filter(|&d| d >= after && !is_date_away(d, skip_away))
                            .take(count)
                            .collect()
                    }
                };
                late_dates
                    .into_iter()
                    .enumerate()
                    .map(|(i, d)| PreviewOccurrence {
                        date: d,
                        label: format_preview_label(d, i),
                    })
                    .collect()
            } else {
                Vec::new()
            };

            let if_missed = if let Some(&first) = raw_slots.first() {
                let actual_missed = miss_count.min(raw_slots.len());
                match *miss_policy {
                    MissPolicy::Accumulate => Some(PreviewMissOutcome {
                        summary: format!(
                            "Missing {} {} creates {} open obligations starting {}.",
                            actual_missed,
                            pluralize(actual_missed as i64, "slot", "slots"),
                            actual_missed,
                            format_month_day(first)
                        ),
                        open_count: actual_missed as i32,
                        next_due_date: Some(first),
                    }),
                    MissPolicy::Sticky => Some(PreviewMissOutcome {
                        summary: format!(
                            "Stays overdue as 1 item from {} until completed or skipped.",
                            format_month_day(first)
                        ),
                        open_count: 1,
                        next_due_date: Some(first),
                    }),
                    MissPolicy::Expire { grace_hours } => {
                        let next_after = raw_slots.get(actual_missed).copied();
                        let next_text = next_after
                            .map(format_month_day)
                            .unwrap_or_else(|| "the next slot".to_string());
                        Some(PreviewMissOutcome {
                            summary: format!(
                                "Missed slots expire after {}h grace and roll forward to {}.",
                                grace_hours, next_text
                            ),
                            open_count: 0,
                            next_due_date: next_after,
                        })
                    }
                }
            } else {
                None
            };

            SchedulePreviewResponse {
                summary,
                upcoming,
                if_completed_late,
                if_missed,
            }
        }
    }
}

fn bucket_priority(bucket: TaskStatusBucket) -> u8 {
    match bucket {
        TaskStatusBucket::Overdue => 0,
        TaskStatusBucket::DueToday => 1,
        TaskStatusBucket::Upcoming => 2,
        TaskStatusBucket::Anytime => 3,
        TaskStatusBucket::Scheduled => 4,
        TaskStatusBucket::Fresh => 5,
        TaskStatusBucket::Snoozed => 6,
        TaskStatusBucket::DormantSeason => 7,
        TaskStatusBucket::PausedAway => 8,
        TaskStatusBucket::Paused => 9,
        TaskStatusBucket::Completed => 10,
    }
}

fn sanitize_dueness(v: Option<f64>) -> f64 {
    match v {
        Some(x) if !x.is_nan() => x,
        _ => -1.0,
    }
}

/// Calm deterministic priority sort for projected tasks:
/// Overdue -> DueToday -> Upcoming (by descending dueness & earliest due date),
/// then Anytime (by created_at ASC), Scheduled, Fresh, Snoozed, DormantSeason, PausedAway, Paused, Completed.
pub fn sort_projected_tasks(tasks: &mut [TaskWithProjection]) {
    tasks.sort_by(|a, b| {
        let pa = &a.projection;
        let pb = &b.projection;

        let tier_a = bucket_priority(pa.bucket);
        let tier_b = bucket_priority(pb.bucket);
        if tier_a != tier_b {
            return tier_a.cmp(&tier_b);
        }

        if pa.bucket == TaskStatusBucket::Anytime {
            return a
                .task
                .created_at
                .cmp(&b.task.created_at)
                .then_with(|| a.task.title.cmp(&b.task.title))
                .then_with(|| a.task.id.cmp(&b.task.id));
        }

        // For Overdue/DueToday/Upcoming: highest dueness first, then earliest due date.
        // For Scheduled/Fresh/Snoozed/Dormant/Away/Paused/Completed: earliest due date first, then highest dueness.
        let cmp = if tier_a <= 2 {
            sanitize_dueness(pb.dueness)
                .total_cmp(&sanitize_dueness(pa.dueness))
                .then_with(|| match (pa.next_due_date, pb.next_due_date) {
                    (Some(da), Some(db)) => da.cmp(&db),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                })
        } else {
            match (pa.next_due_date, pb.next_due_date) {
                (Some(da), Some(db)) => da.cmp(&db),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            }
            .then_with(|| sanitize_dueness(pb.dueness).total_cmp(&sanitize_dueness(pa.dueness)))
        };

        cmp.then_with(|| a.task.title.cmp(&b.task.title))
            .then_with(|| a.task.id.cmp(&b.task.id))
    });
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use chrono_tz::America::{Los_Angeles, New_York};
    use chrono_tz::UTC;

    use super::*;

    fn dt_utc(y: i32, m: u32, d: u32, h: u32, min: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(y, m, d, h, min, 0).unwrap()
    }

    fn dt_tz(tz: Tz, y: i32, m: u32, d: u32, h: u32, min: u32) -> DateTime<Utc> {
        tz.with_ymd_and_hms(y, m, d, h, min, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc)
    }

    fn date(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    fn make_task(schedule: Schedule) -> Task {
        Task {
            id: "task-1".to_string(),
            slug: "test-task".to_string(),
            title: "Test Task".to_string(),
            notes: String::new(),
            area_id: None,
            ownership: Ownership::Unassigned,
            schedule,
            modifiers: TaskModifiers::default(),
            paused: false,
            snoozed_until: None,
            due_override_at: None,
            due_override: None,
            ownership_anchor_event_id: None,
            archived_at: None,
            created_at: dt_utc(2026, 1, 1, 12, 0),
            updated_at: dt_utc(2026, 1, 1, 12, 0),
        }
    }

    fn make_event(
        kind: TaskEventKind,
        occurred_at: DateTime<Utc>,
        for_occ: Option<NaiveDate>,
    ) -> TaskEvent {
        TaskEvent {
            id: format!("ev-{}", occurred_at.timestamp()),
            task_id: "task-1".to_string(),
            task_title: "Test Task".to_string(),
            kind,
            actor_user_id: Some("user-a".to_string()),
            occurred_at,
            for_occurrence_date: for_occ,
            note: None,
            undone_at: None,
        }
    }

    #[test]
    fn once_schedule_lifecycle_and_undo() {
        let task = make_task(Schedule::Once {
            due: Some(date(2026, 3, 10)),
        });

        // Far out -> Scheduled (not Fresh)
        let p = project_task(&task, &[], &[], dt_utc(2026, 3, 1, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert!(p.dueness.is_some());
        assert_eq!(p.next_due_date, Some(date(2026, 3, 10)));
        assert_eq!(p.reason, "in 9d");

        // Within default lead_days (3) -> Upcoming
        let p = project_task(&task, &[], &[], dt_utc(2026, 3, 8, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Upcoming);
        let d = p.dueness.expect("upcoming dueness");
        assert!(d > 0.0 && d < 1.0);
        assert_eq!(p.reason, "in 2d");

        // Tomorrow -> Upcoming with "Tomorrow"
        let p = project_task(&task, &[], &[], dt_utc(2026, 3, 9, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Upcoming);
        assert_eq!(p.reason, "Tomorrow");

        // On due date -> DueToday
        let p = project_task(&task, &[], &[], dt_utc(2026, 3, 10, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p.dueness, Some(1.0));
        assert_eq!(p.open_occurrence_count, 1);
        assert_eq!(p.reason, "Today");

        // Past due -> Overdue
        let p = project_task(&task, &[], &[], dt_utc(2026, 3, 12, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert!(p.dueness.unwrap() > 1.0);
        assert_eq!(p.reason, "2d late");

        // Completed -> Completed with dueness None
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 3, 12, 11, 0), None);
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 3, 12, 12, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Completed);
        assert_eq!(p.dueness, None);
        assert_eq!(p.last_completed_at, Some(dt_utc(2026, 3, 12, 11, 0)));
        assert_eq!(p.last_completed_by.as_deref(), Some("user-a"));

        // Undone event is ignored -> back to Overdue
        let mut undone = ev;
        undone.undone_at = Some(dt_utc(2026, 3, 12, 11, 30));
        let p = project_task(&task, &[undone], &[], dt_utc(2026, 3, 12, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.last_completed_at, None);

        // No due date -> Anytime with dueness None and empty reason
        let undated = make_task(Schedule::Once { due: None });
        let p = project_task(&undated, &[], &[], dt_utc(2026, 3, 12, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Anytime);
        assert_eq!(p.dueness, None);
        assert_eq!(p.next_due_date, None);
        assert_eq!(p.reason, "");
    }

    #[test]
    fn after_completion_dueness_and_skip_does_not_fake_completion() {
        let task = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 10,
                unit: DurationUnit::Days,
            },
        });

        let ev = make_event(TaskEventKind::Skipped, dt_utc(2026, 2, 1, 10, 0), None);

        // 5 days later -> dueness 0.5 -> Fresh
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 2, 6, 10, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Fresh);
        assert!((p.dueness.unwrap() - 0.5).abs() < 1e-9);
        assert_eq!(p.next_due_date, Some(date(2026, 2, 11)));
        assert_eq!(p.reason, "in 5d");
        assert_eq!(p.last_completed_at, None); // Skip does not fake completion

        // 8 days later -> dueness 0.8 >= 0.75 -> Upcoming
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 2, 9, 10, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Upcoming);
        assert!((p.dueness.unwrap() - 0.8).abs() < 1e-9);

        // 10 days later -> DueToday
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 2, 11, 10, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert!((p.dueness.unwrap() - 1.0).abs() < 1e-9);
        assert_eq!(p.reason, "Today");

        // 15 days later -> Overdue, dueness 1.5
        let p = project_task(&task, &[ev], &[], dt_utc(2026, 2, 16, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert!((p.dueness.unwrap() - 1.5).abs() < 1e-9);
        assert_eq!(p.reason, "5d late");
    }

    #[test]
    fn month_end_clamping_and_leap_years() {
        // Jan 31 + 1 month -> Feb 28 (non-leap) and Feb 29 (leap)
        assert_eq!(
            add_calendar_duration(
                date(2025, 1, 31),
                CalendarDuration {
                    count: 1,
                    unit: DurationUnit::Months
                }
            ),
            date(2025, 2, 28)
        );
        assert_eq!(
            add_calendar_duration(
                date(2024, 1, 31),
                CalendarDuration {
                    count: 1,
                    unit: DurationUnit::Months
                }
            ),
            date(2024, 2, 29)
        );
        // Feb 29, 2024 + 1 year -> Feb 28, 2025
        assert_eq!(
            add_calendar_duration(
                date(2024, 2, 29),
                CalendarDuration {
                    count: 1,
                    unit: DurationUnit::Years
                }
            ),
            date(2025, 2, 28)
        );
    }

    #[test]
    fn preferred_days_snap_next_and_nearest() {
        // 2026-05-06 is Wednesday. +2 weeks = Wed 2026-05-20.
        let mut task = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 2,
                unit: DurationUnit::Weeks,
            },
        });
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 5, 6, 12, 0), None);

        // SnapMode::Next to Saturday -> Sat 2026-05-23
        task.modifiers.preferred_days = Some(PreferredDays {
            weekdays: vec![Weekday::Sat],
            mode: SnapMode::Next,
        });
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 5, 10, 12, 0),
            UTC,
        );
        assert_eq!(p.next_due_date, Some(date(2026, 5, 23)));

        // SnapMode::Nearest to Mon/Sat from Wed May 20: Mon May 18 is 2 days back, Sat May 23 is 3 days forward -> Mon May 18.
        task.modifiers.preferred_days = Some(PreferredDays {
            weekdays: vec![Weekday::Mon, Weekday::Sat],
            mode: SnapMode::Nearest,
        });
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 5, 10, 12, 0),
            UTC,
        );
        assert_eq!(p.next_due_date, Some(date(2026, 5, 18)));

        // SnapMode::Nearest to Sun from Wed May 20: Sun May 17 (-3) vs Sun May 24 (+4) -> Sun May 17.
        task.modifiers.preferred_days = Some(PreferredDays {
            weekdays: vec![Weekday::Sun],
            mode: SnapMode::Nearest,
        });
        let p = project_task(&task, &[ev], &[], dt_utc(2026, 5, 10, 12, 0), UTC);
        assert_eq!(p.next_due_date, Some(date(2026, 5, 17)));
    }

    #[test]
    fn normal_and_wrap_around_seasons() {
        // Normal season: Apr 15 .. Oct 31 (lawn mowing)
        let mut lawn = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 7,
                unit: DurationUnit::Days,
            },
        });
        lawn.modifiers.season = Some(SeasonWindow {
            start: MonthDay { month: 4, day: 15 },
            end: MonthDay { month: 10, day: 31 },
        });

        let p = project_task(&lawn, &[], &[], dt_utc(2026, 2, 10, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DormantSeason);
        assert_eq!(p.next_due_date, Some(date(2026, 4, 15)));
        assert_eq!(p.dueness, None);
        assert_eq!(p.reason, "Dormant until Apr 15");

        // Wakes cleanly on Apr 15 without winter overdue debt
        let p = project_task(&lawn, &[], &[], dt_utc(2026, 4, 15, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p.next_due_date, Some(date(2026, 4, 15)));

        // Wrap-around season: Nov 1 .. Mar 31 (humidifier)
        let mut humidifier = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 14,
                unit: DurationUnit::Days,
            },
        });
        humidifier.modifiers.season = Some(SeasonWindow {
            start: MonthDay { month: 11, day: 1 },
            end: MonthDay { month: 3, day: 31 },
        });

        // July -> dormant until Nov 1
        let p = project_task(&humidifier, &[], &[], dt_utc(2026, 7, 1, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DormantSeason);
        assert_eq!(p.next_due_date, Some(date(2026, 11, 1)));
        assert_eq!(p.reason, "Dormant until Nov 1");

        // Dec 15 -> active in season
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 12, 1, 10, 0), None);
        let p = project_task(
            &humidifier,
            std::slice::from_ref(&ev),
            &[],
            dt_utc(2026, 12, 15, 12, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);

        // Jan 15 -> still active in wrap-around season
        let ev_jan = make_event(TaskEventKind::Completed, dt_utc(2026, 1, 1, 10, 0), None);
        let p = project_task(&humidifier, &[ev_jan], &[], dt_utc(2026, 1, 15, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
    }

    #[test]
    fn away_period_freezes_after_completion_and_shifts_due() {
        let task = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 7,
                unit: DurationUnit::Days,
            },
        });
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 5, 1, 10, 0), None);
        let away = vec![AwayPeriod {
            id: "away-1".to_string(),
            label: "Japan trip".to_string(),
            start_date: date(2026, 5, 3),
            end_date: date(2026, 5, 5), // 3 away days
            created_at: dt_utc(2026, 4, 1, 0, 0),
        }];

        // During away period (May 4): PausedAway, dueness None, shifted due date preserved.
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &away,
            dt_utc(2026, 5, 4, 12, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::PausedAway);
        assert_eq!(p.reason, "Paused · Japan trip");
        assert_eq!(p.dueness, None);
        assert_eq!(p.next_due_date, Some(date(2026, 5, 11)));

        // Still frozen on May 5: PausedAway with dueness None.
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &away,
            dt_utc(2026, 5, 5, 12, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::PausedAway);
        assert_eq!(p.dueness, None);

        // After returning on May 8 (original due date): only 4 effective days elapsed -> Fresh!
        let p = project_task(
            &task,
            std::slice::from_ref(&ev),
            &away,
            dt_utc(2026, 5, 8, 12, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Fresh);
        assert!((p.dueness.unwrap() - (4.0 / 7.0)).abs() < 1e-9);

        // On May 11 (shifted due date): 7 effective days -> DueToday!
        let p = project_task(&task, &[ev], &away, dt_utc(2026, 5, 11, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert!((p.dueness.unwrap() - 1.0).abs() < 1e-9);
    }

    #[test]
    fn calendar_all_five_patterns() {
        // 1. Daily every 3 days
        let daily = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Daily {
                every_n_days: 3,
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&daily, &[], &[], dt_utc(2026, 1, 7, 10, 0), UTC);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 1, 1), date(2026, 1, 4), date(2026, 1, 7)]
        );

        // 2. Weekly every 2 weeks on Mon/Fri anchored Wed 2026-01-07
        let weekly = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 2,
                weekdays: vec![Weekday::Mon, Weekday::Fri],
                anchor_date: Some(date(2026, 1, 7)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&weekly, &[], &[], dt_utc(2026, 1, 25, 10, 0), UTC);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 1, 9), date(2026, 1, 19), date(2026, 1, 23)]
        );

        // 3. MonthlyDay (Day 31 clamped + Last)
        let monthly_31 = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 31 },
                anchor_date: Some(date(2025, 1, 31)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&monthly_31, &[], &[], dt_utc(2025, 4, 30, 10, 0), UTC);
        assert_eq!(
            p.open_occurrence_dates,
            vec![
                date(2025, 1, 31),
                date(2025, 2, 28),
                date(2025, 3, 31),
                date(2025, 4, 30),
            ]
        );

        let monthly_last_leap = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Last,
                anchor_date: Some(date(2024, 2, 1)),
            },
            miss_policy: MissPolicy::Sticky,
        });
        let p = project_task(
            &monthly_last_leap,
            &[],
            &[],
            dt_utc(2024, 2, 20, 10, 0),
            UTC,
        );
        assert_eq!(p.next_due_date, Some(date(2024, 2, 29)));

        // 4. MonthlyWeekday (first Sunday & last Friday)
        let first_sun = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyWeekday {
                every_n_months: 1,
                nth: NthWeekday::First,
                weekday: Weekday::Sun,
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&first_sun, &[], &[], dt_utc(2026, 3, 2, 10, 0), UTC);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 1, 4), date(2026, 2, 1), date(2026, 3, 1)]
        );

        let last_fri = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyWeekday {
                every_n_months: 1,
                nth: NthWeekday::Last,
                weekday: Weekday::Fri,
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Sticky,
        });
        let p = project_task(&last_fri, &[], &[], dt_utc(2026, 1, 10, 10, 0), UTC);
        assert_eq!(p.next_due_date, Some(date(2026, 1, 30)));

        // 5. Yearly (Apr 1 & Nov 1)
        let yearly = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Yearly {
                dates: vec![
                    MonthDay { month: 4, day: 1 },
                    MonthDay { month: 11, day: 1 },
                ],
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&yearly, &[], &[], dt_utc(2026, 11, 5, 10, 0), UTC);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 4, 1), date(2026, 11, 1)]
        );
    }

    #[test]
    fn calendar_miss_policies_accumulate_sticky_expire() {
        // Accumulate: FIFO and targeted completion
        let rent = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 1 },
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let ev_fifo = make_event(TaskEventKind::Completed, dt_utc(2026, 3, 5, 10, 0), None);
        let p = project_task(
            &rent,
            std::slice::from_ref(&ev_fifo),
            &[],
            dt_utc(2026, 3, 10, 10, 0),
            UTC,
        );
        assert_eq!(p.open_occurrence_count, 2);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 2, 1), date(2026, 3, 1)]
        );
        assert_eq!(p.next_due_date, Some(date(2026, 2, 1)));

        let ev_targeted = make_event(
            TaskEventKind::Skipped,
            dt_utc(2026, 3, 6, 10, 0),
            Some(date(2026, 3, 1)),
        );
        let p = project_task(
            &rent,
            &[ev_fifo, ev_targeted],
            &[],
            dt_utc(2026, 3, 10, 10, 0),
            UTC,
        );
        assert_eq!(p.open_occurrence_count, 1);
        assert_eq!(p.open_occurrence_dates, vec![date(2026, 2, 1)]);

        // Sticky: stays 1 open instance, advances past completion date
        let hvac = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 1 },
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Sticky,
        });
        let p = project_task(&hvac, &[], &[], dt_utc(2026, 3, 15, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.open_occurrence_count, 1);
        assert_eq!(p.next_due_date, Some(date(2026, 1, 1)));

        let done_late = make_event(
            TaskEventKind::Completed,
            dt_utc(2026, 3, 15, 11, 0),
            Some(date(2026, 1, 1)),
        );
        let p = project_task(&hvac, &[done_late], &[], dt_utc(2026, 3, 15, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert!(p.dueness.is_some());
        assert_eq!(p.next_due_date, Some(date(2026, 4, 1)));

        // Expire: trash night Tuesday with 12h grace
        let trash = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 1,
                weekdays: vec![Weekday::Tue],
                anchor_date: Some(date(2026, 5, 5)), // Tue
            },
            miss_policy: MissPolicy::Expire { grace_hours: 12 },
        });
        // Tue May 5 at 20:00 -> DueToday
        let p = project_task(&trash, &[], &[], dt_utc(2026, 5, 5, 20, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p.next_due_date, Some(date(2026, 5, 5)));

        // Wed May 6 at 08:00 -> Overdue (still in 12h grace window)
        let p = project_task(&trash, &[], &[], dt_utc(2026, 5, 6, 8, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.next_due_date, Some(date(2026, 5, 5)));

        // Wed May 6 at 12:01 -> Expired, rolls cleanly to Tue May 12 -> Scheduled
        let p = project_task(&trash, &[], &[], dt_utc(2026, 5, 6, 12, 1), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.next_due_date, Some(date(2026, 5, 12)));
    }

    #[test]
    fn dst_transitions_los_angeles_and_new_york() {
        // US Spring-Forward 2026: Sunday March 8, 2026 (23-hour day in LA & NY).
        // Trash due Sun Mar 8 with 0h grace in America/Los_Angeles.
        let trash = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 1,
                weekdays: vec![Weekday::Sun],
                anchor_date: Some(date(2026, 3, 8)),
            },
            miss_policy: MissPolicy::Expire { grace_hours: 0 },
        });

        // 23:30 PDT on Mar 8 -> still DueToday (Mar 9 06:30 UTC)
        let before_midnight = dt_tz(Los_Angeles, 2026, 3, 8, 23, 30);
        let p = project_task(&trash, &[], &[], before_midnight, Los_Angeles);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p.next_due_date, Some(date(2026, 3, 8)));

        // 00:05 PDT on Mar 9 -> rolled over to Sun Mar 15 -> Scheduled
        let after_midnight = dt_tz(Los_Angeles, 2026, 3, 9, 0, 5);
        let p = project_task(&trash, &[], &[], after_midnight, Los_Angeles);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.next_due_date, Some(date(2026, 3, 15)));

        // US Fall-Back 2026: Sunday November 1, 2026 (25-hour day in America/New_York).
        let fall_task = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 1,
                weekdays: vec![Weekday::Sun],
                anchor_date: Some(date(2026, 11, 1)),
            },
            miss_policy: MissPolicy::Expire { grace_hours: 2 },
        });

        // 23:30 EST on Nov 1 (24.5h into the civil day) -> still DueToday!
        let late_fall = dt_tz(New_York, 2026, 11, 1, 23, 30);
        let p = project_task(&fall_task, &[], &[], late_fall, New_York);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);

        // 01:30 EST on Nov 2 -> within 2h grace -> Overdue
        let in_grace = dt_tz(New_York, 2026, 11, 2, 1, 30);
        let p = project_task(&fall_task, &[], &[], in_grace, New_York);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.next_due_date, Some(date(2026, 11, 1)));

        // 02:01 EST on Nov 2 -> expired -> Nov 8 -> Scheduled
        let past_grace = dt_tz(New_York, 2026, 11, 2, 2, 1);
        let p = project_task(&fall_task, &[], &[], past_grace, New_York);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.next_due_date, Some(date(2026, 11, 8)));
    }

    #[test]
    fn paused_snoozed_and_due_override() {
        let mut task = make_task(Schedule::Once {
            due: Some(date(2026, 1, 5)),
        });
        task.paused = true;
        let p = project_task(&task, &[], &[], dt_utc(2026, 1, 10, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Paused);

        task.paused = false;
        task.snoozed_until = Some(dt_utc(2026, 1, 15, 9, 0));
        let p = project_task(&task, &[], &[], dt_utc(2026, 1, 10, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Snoozed);
        assert_eq!(p.next_due_at, Some(dt_utc(2026, 1, 15, 9, 0)));

        // Once snooze passes, normal overdue returns
        let p = project_task(&task, &[], &[], dt_utc(2026, 1, 16, 12, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);

        // Starlark due_override_at activates even on previously completed Once task:
        // stays Upcoming until its scheduled timestamp, then enters DueToday.
        task.snoozed_until = None;
        let prev_done = make_event(TaskEventKind::Completed, dt_utc(2026, 1, 5, 10, 0), None);
        task.due_override_at = Some(dt_utc(2026, 2, 1, 18, 0));
        let p = project_task(
            &task,
            std::slice::from_ref(&prev_done),
            &[],
            dt_utc(2026, 2, 1, 16, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Upcoming);
        assert_eq!(p.next_due_at, Some(dt_utc(2026, 2, 1, 18, 0)));
        assert_eq!(p.reason, "Today at 6 PM");

        let p_due = project_task(
            &task,
            std::slice::from_ref(&prev_done),
            &[],
            dt_utc(2026, 2, 1, 18, 0),
            UTC,
        );
        assert_eq!(p_due.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p_due.next_due_at, Some(dt_utc(2026, 2, 1, 18, 0)));

        // Completing after override clears override and returns to Completed
        let after_done = make_event(TaskEventKind::Completed, dt_utc(2026, 2, 1, 19, 0), None);
        let p = project_task(
            &task,
            &[prev_done, after_done],
            &[],
            dt_utc(2026, 2, 1, 20, 0),
            UTC,
        );
        assert_eq!(p.bucket, TaskStatusBucket::Completed);
    }

    #[test]
    fn smart_rotation_pitch_in() {
        let own = Ownership::Rotating {
            user_ids: vec!["alice".into(), "bob".into(), "carol".into()],
            next_index: 0, // Alice's turn
        };
        assert_eq!(effective_assignee_id(&own).as_deref(), Some("alice"));

        // Bob pitches in on Alice's turn -> next becomes Carol (index 2)
        let after_bob = advance_ownership(&own, Some("bob"));
        assert_eq!(effective_assignee_id(&after_bob).as_deref(), Some("carol"));

        // Someone outside the pool (or None) advances normally: 2 -> 0 (Alice)
        let after_guest = advance_ownership(&after_bob, Some("guest"));
        assert_eq!(
            effective_assignee_id(&after_guest).as_deref(),
            Some("alice")
        );

        let after_none = advance_ownership(&after_guest, None);
        assert_eq!(effective_assignee_id(&after_none).as_deref(), Some("bob"));
    }

    #[test]
    fn schedule_preview_after_completion_and_calendar() {
        let req = SchedulePreviewRequest {
            schedule: Schedule::AfterCompletion {
                interval: CalendarDuration {
                    count: 2,
                    unit: DurationUnit::Weeks,
                },
            },
            modifiers: TaskModifiers {
                preferred_days: Some(PreferredDays {
                    weekdays: vec![Weekday::Sat],
                    mode: SnapMode::Next,
                }),
                ..Default::default()
            },
            start_date: Some(date(2026, 5, 2)), // Sat
            anchor_fallback_date: None,
            count: Some(4),
            simulate_late_days: Some(3),
            simulate_miss_count: Some(2),
            include_active_away_periods: Some(false),
        };
        let resp = preview_schedule(&req, &[], dt_utc(2026, 5, 2, 10, 0), UTC);
        assert_eq!(resp.upcoming.len(), 4);
        assert_eq!(resp.upcoming[0].date, date(2026, 5, 16));
        assert_eq!(resp.upcoming[1].date, date(2026, 5, 30));
        // Completed 3 days late (Tue May 19) -> +14 days = Tue Jun 2 -> snapped Next Sat = Jun 6
        assert_eq!(resp.if_completed_late[0].date, date(2026, 6, 6));
        assert!(resp.if_missed.is_some());

        let cal_req = SchedulePreviewRequest {
            schedule: Schedule::Calendar {
                pattern: CalendarPattern::Weekly {
                    every_n_weeks: 1,
                    weekdays: vec![Weekday::Tue],
                    anchor_date: Some(date(2026, 5, 5)),
                },
                miss_policy: MissPolicy::Expire { grace_hours: 12 },
            },
            modifiers: TaskModifiers::default(),
            start_date: Some(date(2026, 5, 5)),
            anchor_fallback_date: None,
            count: Some(3),
            simulate_late_days: Some(1),
            simulate_miss_count: Some(2),
            include_active_away_periods: Some(true),
        };
        let cal_resp = preview_schedule(&cal_req, &[], dt_utc(2026, 5, 5, 10, 0), UTC);
        assert_eq!(cal_resp.upcoming.len(), 3);
        let missed = cal_resp.if_missed.unwrap();
        assert_eq!(missed.open_count, 0);
        assert_eq!(missed.next_due_date, Some(date(2026, 5, 19)));
    }

    #[test]
    fn sort_projected_tasks_orders_calmly() {
        let make = |id: &str,
                    bucket: TaskStatusBucket,
                    dueness: Option<f64>,
                    due: Option<NaiveDate>,
                    created_at: DateTime<Utc>| {
            let mut task = make_task(Schedule::Once { due });
            task.id = id.to_string();
            task.title = format!("Task {id}");
            task.created_at = created_at;
            TaskWithProjection {
                task,
                projection: TaskProjection {
                    bucket,
                    dueness,
                    next_due_date: due,
                    next_due_at: None,
                    open_occurrence_count: 0,
                    open_occurrence_dates: Vec::new(),
                    effective_assignee_id: None,
                    last_completed_at: None,
                    last_completed_by: None,
                    reason: String::new(),
                },
            }
        };

        let base_t = dt_utc(2026, 1, 1, 12, 0);
        let mut list = vec![
            make("done", TaskStatusBucket::Completed, None, None, base_t),
            make("paused", TaskStatusBucket::Paused, None, None, base_t),
            make(
                "away",
                TaskStatusBucket::PausedAway,
                None,
                Some(date(2026, 5, 20)),
                base_t,
            ),
            make(
                "dormant",
                TaskStatusBucket::DormantSeason,
                None,
                Some(date(2026, 6, 1)),
                base_t,
            ),
            make(
                "snoozed",
                TaskStatusBucket::Snoozed,
                None,
                Some(date(2026, 5, 12)),
                base_t,
            ),
            make(
                "fresh",
                TaskStatusBucket::Fresh,
                Some(0.2),
                Some(date(2026, 5, 18)),
                base_t,
            ),
            make(
                "scheduled",
                TaskStatusBucket::Scheduled,
                Some(0.0),
                Some(date(2026, 5, 25)),
                base_t,
            ),
            make(
                "anytime-newer",
                TaskStatusBucket::Anytime,
                None,
                None,
                dt_utc(2026, 2, 1, 12, 0),
            ),
            make(
                "anytime-older",
                TaskStatusBucket::Anytime,
                None,
                None,
                dt_utc(2026, 1, 15, 12, 0),
            ),
            make(
                "upcoming",
                TaskStatusBucket::Upcoming,
                Some(0.8),
                Some(date(2026, 5, 11)),
                base_t,
            ),
            make(
                "today",
                TaskStatusBucket::DueToday,
                Some(1.0),
                Some(date(2026, 5, 10)),
                base_t,
            ),
            make(
                "overdue-low",
                TaskStatusBucket::Overdue,
                Some(1.2),
                Some(date(2026, 5, 9)),
                base_t,
            ),
            make(
                "overdue-high",
                TaskStatusBucket::Overdue,
                Some(2.5),
                Some(date(2026, 5, 8)),
                base_t,
            ),
        ];
        sort_projected_tasks(&mut list);
        let ids: Vec<&str> = list.iter().map(|t| t.task.id.as_str()).collect();
        assert_eq!(
            ids,
            vec![
                "overdue-high",
                "overdue-low",
                "today",
                "upcoming",
                "anytime-older",
                "anytime-newer",
                "scheduled",
                "fresh",
                "snoozed",
                "dormant",
                "away",
                "paused",
                "done"
            ]
        );
    }

    #[test]
    fn calendar_season_and_away_behaviors() {
        // Calendar monthly on 1st with active season Apr 1..Oct 31
        let mut gutters = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 1 },
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        gutters.modifiers.season = Some(SeasonWindow {
            start: MonthDay { month: 4, day: 1 },
            end: MonthDay { month: 10, day: 31 },
        });

        // Feb 15 -> DormantSeason, next due Apr 1
        let p = project_task(&gutters, &[], &[], dt_utc(2026, 2, 15, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DormantSeason);
        assert_eq!(p.next_due_date, Some(date(2026, 4, 1)));
        assert_eq!(p.reason, "Dormant until Apr 1");

        // May 5 -> Jan/Feb/Mar slots outside season were skipped! Only Apr 1 and May 1 are open.
        let p = project_task(&gutters, &[], &[], dt_utc(2026, 5, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(
            p.open_occurrence_dates,
            vec![date(2026, 4, 1), date(2026, 5, 1)]
        );

        // Calendar defaults to KeepActive during away periods (e.g. bills)
        let away = vec![AwayPeriod {
            id: "a1".into(),
            label: "Beach week".into(),
            start_date: date(2026, 5, 1),
            end_date: date(2026, 5, 10),
            created_at: dt_utc(2026, 4, 1, 0, 0),
        }];
        let p = project_task(&gutters, &[], &away, dt_utc(2026, 5, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);

        // With PauseWhileAway explicitly set on calendar task -> PausedAway
        gutters.modifiers.away_behavior = Some(AwayBehavior::PauseWhileAway);
        let p = project_task(&gutters, &[], &away, dt_utc(2026, 5, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::PausedAway);
        assert!(p.reason.contains("Beach week"));
    }

    #[test]
    fn overlapping_away_periods_are_not_double_counted() {
        let task = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 5,
                unit: DurationUnit::Days,
            },
        });
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 6, 1, 9, 0), None);
        let away = vec![
            AwayPeriod {
                id: "a1".into(),
                label: "Trip A".into(),
                start_date: date(2026, 6, 3),
                end_date: date(2026, 6, 5),
                created_at: dt_utc(2026, 5, 1, 0, 0),
            },
            AwayPeriod {
                id: "a2".into(),
                label: "Trip B".into(),
                start_date: date(2026, 6, 4),
                end_date: date(2026, 6, 6),
                created_at: dt_utc(2026, 5, 1, 0, 0),
            },
        ];
        // Union of away days is Jun 3..=Jun 6 (4 days), not 3+3=6 days.
        // Base due Jun 6 + 4 away days = Jun 10.
        let p = project_task(&task, &[ev], &away, dt_utc(2026, 6, 10, 9, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::DueToday);
        assert_eq!(p.next_due_date, Some(date(2026, 6, 10)));
        assert!((p.dueness.unwrap() - 1.0).abs() < 1e-9);
    }

    #[test]
    fn expire_completed_during_grace_advances_to_next_slot() {
        let trash = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 1,
                weekdays: vec![Weekday::Tue],
                anchor_date: Some(date(2026, 5, 5)),
            },
            miss_policy: MissPolicy::Expire { grace_hours: 12 },
        });
        // Completed Wednesday morning at 08:00 (within grace window, untargeted)
        let ev = make_event(TaskEventKind::Completed, dt_utc(2026, 5, 6, 8, 0), None);
        let p = project_task(&trash, &[ev], &[], dt_utc(2026, 5, 6, 9, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert!(p.dueness.is_some());
        assert_eq!(p.next_due_date, Some(date(2026, 5, 12)));
    }

    #[test]
    fn anytime_scheduled_fresh_buckets_and_terse_reasons() {
        // 1. Undated Once -> Anytime, dueness None, empty reason
        let mut undated = make_task(Schedule::Once { due: None });
        let p = project_task(&undated, &[], &[], dt_utc(2026, 4, 1, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Anytime);
        assert_eq!(p.dueness, None);
        assert_eq!(p.reason, "");

        // 2. Snoozing an undated task -> Snoozed (dueness None), after expiry -> Anytime (dueness None)
        undated.snoozed_until = Some(dt_utc(2026, 4, 5, 9, 0));
        let p = project_task(&undated, &[], &[], dt_utc(2026, 4, 2, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Snoozed);
        assert_eq!(p.dueness, None);
        assert_eq!(p.reason, "Snoozed until Apr 5");

        let p = project_task(&undated, &[], &[], dt_utc(2026, 4, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Anytime);
        assert_eq!(p.dueness, None);
        assert_eq!(p.reason, "");

        // 3. Dated Once 14d out -> Scheduled with Some(dueness)
        let dated_far = make_task(Schedule::Once {
            due: Some(date(2026, 4, 15)),
        });
        let p = project_task(&dated_far, &[], &[], dt_utc(2026, 4, 1, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.dueness, Some(0.0));
        assert_eq!(p.reason, "in 14d");

        // 4. Calendar future slot beyond lead window -> Scheduled with Some(dueness)
        let cal_future = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 20 },
                anchor_date: Some(date(2026, 4, 20)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&cal_future, &[], &[], dt_utc(2026, 4, 1, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.dueness, Some(0.0));
        assert_eq!(p.reason, "in 19d");

        // 5. Calendar accumulate multi-owed terse reason ("2 owed · 4d late")
        let cal_multi = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Daily {
                every_n_days: 2,
                anchor_date: Some(date(2026, 4, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p = project_task(&cal_multi, &[], &[], dt_utc(2026, 4, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.open_occurrence_count, 3);
        assert_eq!(p.reason, "3 owed · 4d late");

        let ev_one = make_event(
            TaskEventKind::Completed,
            dt_utc(2026, 4, 5, 9, 0),
            Some(date(2026, 4, 5)),
        );
        let p = project_task(&cal_multi, &[ev_one], &[], dt_utc(2026, 4, 5, 10, 0), UTC);
        assert_eq!(p.open_occurrence_count, 2);
        assert_eq!(p.reason, "2 owed · 4d late");

        // 6. AfterCompletion recent -> Fresh with Some(dueness)
        let ac = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: 14,
                unit: DurationUnit::Days,
            },
        });
        let done = make_event(TaskEventKind::Completed, dt_utc(2026, 4, 1, 9, 0), None);
        let p = project_task(&ac, &[done], &[], dt_utc(2026, 4, 3, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Fresh);
        assert!(p.dueness.is_some());
        assert_eq!(p.reason, "in 12d");
    }

    #[test]
    fn wire_json_roundtrip_matches_typespec_tags() {
        let sched = Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Last,
                anchor_date: None,
            },
            miss_policy: MissPolicy::Expire { grace_hours: 12 },
        };
        let json = serde_json::to_value(&sched).unwrap();
        assert_eq!(json["kind"], "calendar");
        assert_eq!(json["pattern"]["kind"], "monthly_day");
        assert_eq!(json["pattern"]["everyNMonths"], 1);
        assert_eq!(json["pattern"]["day"]["kind"], "last");
        assert_eq!(json["missPolicy"]["kind"], "expire");
        assert_eq!(json["missPolicy"]["graceHours"], 12);
        let back: Schedule = serde_json::from_value(json).unwrap();
        assert_eq!(back, sched);
    }

    #[test]
    fn extreme_intervals_do_not_panic_projection() {
        let mut huge_ac = make_task(Schedule::AfterCompletion {
            interval: CalendarDuration {
                count: i32::MAX,
                unit: DurationUnit::Years,
            },
        });
        huge_ac.modifiers.preferred_days = Some(PreferredDays {
            weekdays: vec![Weekday::Sat],
            mode: SnapMode::Next,
        });
        let p = project_task(&huge_ac, &[], &[], dt_utc(2026, 4, 1, 10, 0), UTC);
        assert!(p.next_due_date.is_some());

        let prev = preview_schedule(
            &SchedulePreviewRequest {
                schedule: huge_ac.schedule.clone(),
                modifiers: huge_ac.modifiers.clone(),
                start_date: Some(date(2026, 4, 1)),
                anchor_fallback_date: None,
                count: Some(2),
                simulate_late_days: Some(i32::MAX),
                simulate_miss_count: Some(2),
                include_active_away_periods: Some(false),
            },
            &[],
            dt_utc(2026, 4, 1, 10, 0),
            UTC,
        );
        assert_eq!(prev.upcoming.len(), 2);

        let huge_cal = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Daily {
                every_n_days: i32::MAX,
                anchor_date: Some(date(2026, 1, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        let p2 = project_task(&huge_cal, &[], &[], dt_utc(2026, 4, 1, 10, 0), UTC);
        assert_eq!(p2.bucket, TaskStatusBucket::Overdue);
    }

    #[test]
    fn calendar_pause_while_away_skips_trip_slots_and_preserves_prior_debt() {
        let mut task = make_task(Schedule::Calendar {
            pattern: CalendarPattern::Weekly {
                every_n_weeks: 1,
                weekdays: vec![Weekday::Mon],
                anchor_date: Some(date(2026, 6, 1)), // Mon Jun 1, Jun 8, Jun 15, Jun 22
            },
            miss_policy: MissPolicy::Accumulate,
        });
        task.modifiers.away_behavior = Some(AwayBehavior::PauseWhileAway);

        let away = vec![AwayPeriod {
            id: "a1".to_string(),
            label: "Trip".to_string(),
            start_date: date(2026, 6, 7),
            end_date: date(2026, 6, 16), // covers Jun 8 and Jun 15
            created_at: dt_utc(2026, 6, 1, 0, 0),
        }];

        // After returning on Jun 18: Jun 1 (before trip) is still open, Jun 8 & Jun 15 were skipped.
        let p = project_task(&task, &[], &away, dt_utc(2026, 6, 18, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Overdue);
        assert_eq!(p.open_occurrence_dates, vec![date(2026, 6, 1)]);

        // If Jun 1 was completed, returning on Jun 18 shows no overdue debt and next due Jun 22.
        let done_jun1 = make_event(
            TaskEventKind::Completed,
            dt_utc(2026, 6, 1, 12, 0),
            Some(date(2026, 6, 1)),
        );
        let p2 = project_task(&task, &[done_jun1], &away, dt_utc(2026, 6, 18, 10, 0), UTC);
        assert_eq!(p2.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p2.next_due_date, Some(date(2026, 6, 22)));

        // Preview also skips away slots when PauseWhileAway is set.
        let prev = preview_schedule(
            &SchedulePreviewRequest {
                schedule: task.schedule.clone(),
                modifiers: task.modifiers.clone(),
                start_date: Some(date(2026, 6, 1)),
                anchor_fallback_date: None,
                count: Some(3),
                simulate_late_days: Some(3),
                simulate_miss_count: Some(2),
                include_active_away_periods: Some(true),
            },
            &away,
            dt_utc(2026, 6, 1, 9, 0),
            UTC,
        );
        let dates: Vec<NaiveDate> = prev.upcoming.iter().map(|o| o.date).collect();
        assert_eq!(
            dates,
            vec![date(2026, 6, 1), date(2026, 6, 22), date(2026, 6, 29)]
        );
    }

    #[test]
    fn seasonal_calendar_task_wakes_without_prior_season_debt() {
        let mut task = make_task(Schedule::Calendar {
            pattern: CalendarPattern::MonthlyDay {
                every_n_months: 1,
                day: DayOfMonth::Day { day: 15 },
                anchor_date: Some(date(2025, 4, 1)),
            },
            miss_policy: MissPolicy::Accumulate,
        });
        task.modifiers.season = Some(SeasonWindow {
            start: MonthDay { month: 4, day: 1 },
            end: MonthDay { month: 9, day: 30 },
        });

        // In April 2026 (new season): only Apr 15 2026 is upcoming; 2025 missed slots do not pile up.
        let p = project_task(&task, &[], &[], dt_utc(2026, 4, 5, 10, 0), UTC);
        assert_eq!(p.bucket, TaskStatusBucket::Scheduled);
        assert_eq!(p.open_occurrence_count, 0);
        assert_eq!(p.next_due_date, Some(date(2026, 4, 15)));
    }

    #[test]
    fn preview_uses_anchor_fallback_date_independently_of_start_date() {
        let prev = preview_schedule(
            &SchedulePreviewRequest {
                schedule: Schedule::Calendar {
                    pattern: CalendarPattern::Weekly {
                        every_n_weeks: 2,
                        weekdays: vec![Weekday::Mon],
                        anchor_date: None,
                    },
                    miss_policy: MissPolicy::Sticky,
                },
                modifiers: TaskModifiers::default(),
                // Today is week 2 (Jun 8), while task was created in week 1 (Jun 1) -> next biweekly slot is Jun 15!
                start_date: Some(date(2026, 6, 8)),
                anchor_fallback_date: Some(date(2026, 6, 1)),
                count: Some(2),
                simulate_late_days: Some(3),
                simulate_miss_count: Some(2),
                include_active_away_periods: Some(false),
            },
            &[],
            dt_utc(2026, 6, 8, 9, 0),
            UTC,
        );
        let dates: Vec<NaiveDate> = prev.upcoming.iter().map(|o| o.date).collect();
        assert_eq!(dates, vec![date(2026, 6, 15), date(2026, 6, 29)]);
    }
}
