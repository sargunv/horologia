use std::str::FromStr;

use chrono::{Datelike, NaiveDate};
use chrono_tz::Tz;
use horologia_core::{
    CalendarPattern, DayOfMonth, DurationUnit, MissPolicy, MonthDay, Ownership, Schedule,
    TaskModifiers,
};

use crate::error::{AppError, AppResult};

const MIN_YEAR: i32 = 1970;
const MAX_YEAR: i32 = 2200;
const MAX_DAYS: i32 = 3650;
const MAX_WEEKS: i32 = 520;
const MAX_MONTHS: i32 = 120;
const MAX_YEARS: i32 = 100;
const MAX_GRACE_HOURS: i32 = 8760;

pub fn validate_date_bounds(field: &str, date: NaiveDate) -> AppResult<()> {
    if !(MIN_YEAR..=MAX_YEAR).contains(&date.year()) {
        return Err(AppError::bad_request(
            "invalid_date",
            format!("{field} year must be between {MIN_YEAR} and {MAX_YEAR}"),
        ));
    }
    Ok(())
}

pub fn validate_non_empty(field: &str, value: &str) -> AppResult<()> {
    if value.trim().is_empty() {
        return Err(AppError::bad_request(
            "invalid_input",
            format!("{field} must not be empty"),
        ));
    }
    Ok(())
}

pub fn validate_timezone(tz_str: &str) -> AppResult<Tz> {
    Tz::from_str(tz_str.trim()).map_err(|_| {
        AppError::bad_request(
            "invalid_timezone",
            format!("Invalid IANA timezone `{tz_str}`"),
        )
    })
}

pub fn validate_away_dates(start_date: NaiveDate, end_date: NaiveDate) -> AppResult<()> {
    validate_date_bounds("startDate", start_date)?;
    validate_date_bounds("endDate", end_date)?;
    if end_date < start_date {
        return Err(AppError::bad_request(
            "invalid_date_range",
            "endDate must be on or after startDate",
        ));
    }
    Ok(())
}

fn validate_month_day(field: &str, md: MonthDay) -> AppResult<()> {
    if !(1..=12).contains(&md.month) {
        return Err(AppError::bad_request(
            "invalid_schedule",
            format!("{field}.month must be between 1 and 12"),
        ));
    }
    if !(1..=31).contains(&md.day) {
        return Err(AppError::bad_request(
            "invalid_schedule",
            format!("{field}.day must be between 1 and 31"),
        ));
    }
    Ok(())
}

pub fn validate_schedule(schedule: &Schedule) -> AppResult<()> {
    match schedule {
        Schedule::Once { due } => {
            if let Some(d) = due {
                validate_date_bounds("due", *d)?;
            }
            Ok(())
        }
        Schedule::AfterCompletion { interval } => {
            let max = match interval.unit {
                DurationUnit::Days => MAX_DAYS,
                DurationUnit::Weeks => MAX_WEEKS,
                DurationUnit::Months => MAX_MONTHS,
                DurationUnit::Years => MAX_YEARS,
            };
            if interval.count < 1 || interval.count > max {
                return Err(AppError::bad_request(
                    "invalid_schedule",
                    format!("interval.count must be between 1 and {max}"),
                ));
            }
            Ok(())
        }
        Schedule::Calendar {
            pattern,
            miss_policy,
        } => {
            match pattern {
                CalendarPattern::Daily {
                    every_n_days,
                    anchor_date,
                } => {
                    if *every_n_days < 1 || *every_n_days > MAX_DAYS {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            format!("everyNDays must be between 1 and {MAX_DAYS}"),
                        ));
                    }
                    if let Some(anchor) = anchor_date {
                        validate_date_bounds("anchorDate", *anchor)?;
                    }
                }
                CalendarPattern::Weekly {
                    every_n_weeks,
                    anchor_date,
                    ..
                } => {
                    if *every_n_weeks < 1 || *every_n_weeks > MAX_WEEKS {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            format!("everyNWeeks must be between 1 and {MAX_WEEKS}"),
                        ));
                    }
                    if let Some(anchor) = anchor_date {
                        validate_date_bounds("anchorDate", *anchor)?;
                    }
                }
                CalendarPattern::MonthlyDay {
                    every_n_months,
                    day,
                    anchor_date,
                } => {
                    if *every_n_months < 1 || *every_n_months > MAX_MONTHS {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            format!("everyNMonths must be between 1 and {MAX_MONTHS}"),
                        ));
                    }
                    if let DayOfMonth::Day { day } = day
                        && !(1..=31).contains(day)
                    {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "day must be between 1 and 31",
                        ));
                    }
                    if let Some(anchor) = anchor_date {
                        validate_date_bounds("anchorDate", *anchor)?;
                    }
                }
                CalendarPattern::MonthlyWeekday {
                    every_n_months,
                    anchor_date,
                    ..
                } => {
                    if *every_n_months < 1 || *every_n_months > MAX_MONTHS {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            format!("everyNMonths must be between 1 and {MAX_MONTHS}"),
                        ));
                    }
                    if let Some(anchor) = anchor_date {
                        validate_date_bounds("anchorDate", *anchor)?;
                    }
                }
                CalendarPattern::Yearly { dates } => {
                    if dates.is_empty() {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "yearly pattern requires at least one date",
                        ));
                    }
                    for md in dates {
                        validate_month_day("dates", *md)?;
                    }
                }
            }
            if let MissPolicy::Expire { grace_hours } = miss_policy
                && (*grace_hours < 0 || *grace_hours > MAX_GRACE_HOURS)
            {
                return Err(AppError::bad_request(
                    "invalid_schedule",
                    format!("graceHours must be between 0 and {MAX_GRACE_HOURS}"),
                ));
            }
            Ok(())
        }
    }
}

pub fn validate_modifiers(modifiers: &TaskModifiers) -> AppResult<()> {
    if let Some(season) = modifiers.season {
        validate_month_day("season.start", season.start)?;
        validate_month_day("season.end", season.end)?;
    }
    if let Some(lead_days) = modifiers.lead_days
        && !(0..=MAX_DAYS).contains(&lead_days)
    {
        return Err(AppError::bad_request(
            "invalid_modifiers",
            format!("leadDays must be between 0 and {MAX_DAYS}"),
        ));
    }
    if let Some(lead_dueness) = modifiers.lead_dueness
        && (!lead_dueness.is_finite() || !(0.0..=1.0).contains(&lead_dueness))
    {
        return Err(AppError::bad_request(
            "invalid_modifiers",
            "leadDueness must be between 0.0 and 1.0",
        ));
    }
    Ok(())
}

pub fn validate_ownership(ownership: &Ownership) -> AppResult<()> {
    match ownership {
        Ownership::Unassigned => Ok(()),
        Ownership::Fixed { user_id } => validate_non_empty("ownership.userId", user_id),
        Ownership::Rotating { user_ids, .. } => {
            if user_ids.is_empty() {
                return Err(AppError::bad_request(
                    "invalid_ownership",
                    "rotating ownership requires at least one userId",
                ));
            }
            for uid in user_ids {
                validate_non_empty("ownership.userIds", uid)?;
            }
            Ok(())
        }
    }
}
