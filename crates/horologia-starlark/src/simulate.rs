use std::collections::{HashSet, VecDeque};

use chrono::{DateTime, Duration, NaiveDate, Timelike, Utc};
use chrono_tz::Tz;
use horologia_core::model::{
    Ownership, RuleSimulateResponse, Schedule, SimulateTriggerKind, SimulatedRuleAction, Task,
    TaskModifiers, slugify,
};

use crate::cascade::CascadeGuard;
use crate::runtime::{evaluate_hook, resolve_local_datetime, validate_script};
use crate::types::{EvalContext, RuleAction, RuleHook, RuleTriggerEvent, StarlarkError};

const SIM_RULE_ID: &str = "simulation";
const DEFAULT_SIMULATE_DAYS: i32 = 30;
const MIN_SIMULATE_DAYS: i32 = 1;
const MAX_SIMULATE_DAYS: i32 = 365;

/// Simulates a Starlark rule script over `days` (clamped to `1..=365`; `0` uses default `30`).
///
/// Validates syntax first. If `trigger_task_slug` or `trigger_kind` is provided, fires that
/// trigger on day 0, then runs `on_day_tick` across `0..days`, respecting cascade depth and
/// cycle guards.
pub fn simulate_script(
    source: &str,
    snapshot: &EvalContext,
    days: i32,
    trigger_task_slug: Option<&str>,
    trigger_kind: Option<SimulateTriggerKind>,
    tz: Tz,
) -> RuleSimulateResponse {
    let hooks = match validate_script(source) {
        Ok(h) => h,
        Err(err) => {
            return RuleSimulateResponse {
                valid: false,
                error: Some(err.to_string()),
                timeline: Vec::new(),
            };
        }
    };

    let total_days = if days == 0 {
        DEFAULT_SIMULATE_DAYS
    } else {
        days.clamp(MIN_SIMULATE_DAYS, MAX_SIMULATE_DAYS)
    };

    let mut working_ctx = snapshot.clone();
    working_ctx.tz = tz;

    let base_local = snapshot.now.with_timezone(&tz);
    let base_date = base_local.date_naive();
    let base_hour = base_local.hour();
    let base_minute = base_local.minute();
    let base_second = base_local.second();

    let mut timeline = Vec::new();
    let mut seen_idem_keys: HashSet<String> = HashSet::new();

    let has_day_tick = hooks.contains(&RuleHook::OnDayTick);

    for day_offset in 0..total_days {
        let date = base_date + Duration::days(i64::from(day_offset));
        let tick_now: DateTime<Utc> = if day_offset == 0 {
            snapshot.now
        } else {
            resolve_local_datetime(date, base_hour, base_minute, base_second, tz)
                .with_timezone(&Utc)
        };
        working_ctx.now = tick_now;

        if day_offset == 0
            && let Some((hook, event)) =
                build_initial_trigger(&working_ctx, trigger_task_slug, trigger_kind, tick_now)
            && hooks.contains(&hook)
        {
            if hook == RuleHook::OnComplete {
                *working_ctx
                    .completion_counts
                    .entry(event.task_slug.clone())
                    .or_insert(0) += 1;
            }
            if let Err(err) = run_cascading_hook(
                source,
                &hooks,
                &mut working_ctx,
                hook,
                Some(event),
                day_offset,
                date,
                &mut seen_idem_keys,
                &mut timeline,
            ) {
                return RuleSimulateResponse {
                    valid: false,
                    error: Some(err.to_string()),
                    timeline,
                };
            }
        }

        if has_day_tick
            && let Err(err) = run_cascading_hook(
                source,
                &hooks,
                &mut working_ctx,
                RuleHook::OnDayTick,
                None,
                day_offset,
                date,
                &mut seen_idem_keys,
                &mut timeline,
            )
        {
            return RuleSimulateResponse {
                valid: false,
                error: Some(err.to_string()),
                timeline,
            };
        }
    }

    RuleSimulateResponse {
        valid: true,
        error: None,
        timeline,
    }
}

fn build_initial_trigger(
    ctx: &EvalContext,
    trigger_task_slug: Option<&str>,
    trigger_kind: Option<SimulateTriggerKind>,
    occurred_at: DateTime<Utc>,
) -> Option<(RuleHook, RuleTriggerEvent)> {
    let kind = match (trigger_task_slug, trigger_kind) {
        (None, None) => return None,
        (_, Some(SimulateTriggerKind::DayTick)) => return None,
        (Some(_), None) => SimulateTriggerKind::Completed,
        (_, Some(k)) => k,
    };

    let slug = trigger_task_slug?;
    let event = if let Some(task) = ctx.tasks.iter().find(|t| t.slug == slug || t.id == slug) {
        RuleTriggerEvent::from_task(kind, task, None, occurred_at)
    } else {
        RuleTriggerEvent::new(kind, slug, slug, slug, None, occurred_at)
    };

    Some((RuleHook::from(kind), event))
}

#[allow(clippy::too_many_arguments)]
fn run_cascading_hook(
    source: &str,
    defined_hooks: &[RuleHook],
    ctx: &mut EvalContext,
    initial_hook: RuleHook,
    initial_event: Option<RuleTriggerEvent>,
    day_offset: i32,
    date: NaiveDate,
    seen_idem_keys: &mut HashSet<String>,
    timeline: &mut Vec<SimulatedRuleAction>,
) -> Result<(), StarlarkError> {
    let mut queue: VecDeque<(CascadeGuard, RuleHook, Option<RuleTriggerEvent>)> = VecDeque::new();
    queue.push_back((CascadeGuard::new(), initial_hook, initial_event));

    while let Some((mut guard, hook, event)) = queue.pop_front() {
        if !defined_hooks.contains(&hook) {
            continue;
        }

        let guard_target = event
            .as_ref()
            .map(|e| e.task_slug.clone())
            .unwrap_or_else(|| date.format("%Y-%m-%d").to_string());

        match guard.enter(SIM_RULE_ID, guard_target.clone(), hook) {
            Ok(()) => {}
            Err(
                StarlarkError::CascadeLimitExceeded { .. } | StarlarkError::CycleDetected { .. },
            ) => continue,
            Err(other) => return Err(other),
        }

        let actions = evaluate_hook(source, hook, ctx, event.as_ref())?;
        let trigger_ref = format!("{day_offset}:{}:{guard_target}", guard.depth());

        for action in actions {
            let idem_key = CascadeGuard::idempotency_key(SIM_RULE_ID, hook, &trigger_ref, &action);
            if !seen_idem_keys.insert(idem_key) {
                continue;
            }

            timeline.push(SimulatedRuleAction {
                day_offset,
                date,
                hook: hook.fn_name().to_string(),
                action_kind: action.action_kind().to_string(),
                target_task: action.target_task().to_string(),
                detail: action.detail(),
            });

            match &action {
                RuleAction::CompleteTask { task, .. } => {
                    let target_slug = resolve_task_slug(ctx, task);
                    *ctx.completion_counts
                        .entry(target_slug.clone())
                        .or_insert(0) += 1;

                    let cascaded_event = ctx
                        .tasks
                        .iter()
                        .find(|t| t.slug == target_slug || t.id == *task)
                        .map(|t| {
                            RuleTriggerEvent::from_task(
                                SimulateTriggerKind::Completed,
                                t,
                                None,
                                ctx.now,
                            )
                        })
                        .unwrap_or_else(|| {
                            RuleTriggerEvent::new(
                                SimulateTriggerKind::Completed,
                                target_slug.clone(),
                                target_slug.clone(),
                                target_slug,
                                None,
                                ctx.now,
                            )
                        });
                    queue.push_back((guard.clone(), RuleHook::OnComplete, Some(cascaded_event)));
                }
                RuleAction::SpawnTask {
                    title, area, notes, ..
                } => {
                    let slug = slugify(title);
                    if !ctx.tasks.iter().any(|t| t.slug == slug) {
                        ctx.tasks.push(Task {
                            id: format!("sim-{slug}"),
                            slug,
                            title: title.clone(),
                            notes: notes.clone(),
                            area_id: area.clone(),
                            ownership: Ownership::Unassigned,
                            schedule: Schedule::Once { due: Some(date) },
                            modifiers: TaskModifiers::default(),
                            paused: false,
                            snoozed_until: None,
                            due_override_at: None,
                            due_override: None,
                            ownership_anchor_event_id: None,
                            archived_at: None,
                            created_at: ctx.now,
                            updated_at: ctx.now,
                        });
                    }
                }
                RuleAction::ScheduleTask { .. }
                | RuleAction::SnoozeTask { .. }
                | RuleAction::ReassignTask { .. } => {}
            }
        }
    }

    Ok(())
}

fn resolve_task_slug(ctx: &EvalContext, task_ref: &str) -> String {
    ctx.tasks
        .iter()
        .find(|t| t.slug == task_ref || t.id == task_ref)
        .map(|t| t.slug.clone())
        .unwrap_or_else(|| task_ref.to_string())
}
