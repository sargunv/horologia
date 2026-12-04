use std::str::FromStr;

use chrono::NaiveDate;
use chrono_tz::Tz;
use horologia_core::{
    CalendarPattern, DayOfMonth, MissPolicy, MonthDay, Ownership, Schedule, TaskModifiers,
};

use crate::error::{AppError, AppResult};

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
        Schedule::Once { .. } => Ok(()),
        Schedule::AfterCompletion { interval } => {
            if interval.count < 1 {
                return Err(AppError::bad_request(
                    "invalid_schedule",
                    "interval.count must be at least 1",
                ));
            }
            Ok(())
        }
        Schedule::Calendar {
            pattern,
            miss_policy,
        } => {
            match pattern {
                CalendarPattern::Daily { every_n_days, .. } => {
                    if *every_n_days < 1 {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "everyNDays must be at least 1",
                        ));
                    }
                }
                CalendarPattern::Weekly { every_n_weeks, .. } => {
                    if *every_n_weeks < 1 {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "everyNWeeks must be at least 1",
                        ));
                    }
                }
                CalendarPattern::MonthlyDay {
                    every_n_months,
                    day,
                    ..
                } => {
                    if *every_n_months < 1 {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "everyNMonths must be at least 1",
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
                }
                CalendarPattern::MonthlyWeekday { every_n_months, .. } => {
                    if *every_n_months < 1 {
                        return Err(AppError::bad_request(
                            "invalid_schedule",
                            "everyNMonths must be at least 1",
                        ));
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
                && *grace_hours < 0
            {
                return Err(AppError::bad_request(
                    "invalid_schedule",
                    "graceHours must be non-negative",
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
        && lead_days < 0
    {
        return Err(AppError::bad_request(
            "invalid_modifiers",
            "leadDays must be non-negative",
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
