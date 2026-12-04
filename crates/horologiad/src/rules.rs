use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;
use std::time::Duration as StdDuration;

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use horologia_core::{
    Ownership, RuleExecutionRecord, RuleMode, Schedule, SimulateTriggerKind, Task, TaskEventKind,
    TaskModifiers, advance_ownership, local_date_in_tz, project_task, start_of_local_day_utc,
};
use horologia_starlark::{
    CascadeGuard, EvalContext, RuleAction, RuleHook, RuleTriggerEvent, StarlarkError, evaluate_hook,
};
use horologia_store::{NewRuleExecution, NewTask, NewTaskEvent, Store, UpdateTask};
use tracing::{error, info, warn};

use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// Builds a fresh Starlark [`EvalContext`] from current SQLite store state.
pub async fn build_eval_context(
    store: &Store,
    now: DateTime<Utc>,
    tz: Tz,
) -> AppResult<EvalContext> {
    let tasks = store.list_tasks(true).await?;
    let users = store.list_users().await?;
    let areas = store.list_areas().await?;
    let away_periods = store.list_away_periods().await?;
    let events = store.list_all_active_events().await?;

    Ok(EvalContext::from_events(
        tasks,
        users,
        areas,
        away_periods,
        &events,
        now,
        tz,
    ))
}

/// Parses an RFC3339 timestamp or `YYYY-MM-DD` civil date into UTC using the household timezone.
pub fn parse_action_timestamp(raw: &str, tz: Tz) -> Result<DateTime<Utc>, String> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Ok(dt.with_timezone(&Utc));
    }
    if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return Ok(start_of_local_day_utc(date, tz));
    }
    Err(format!(
        "invalid date/timestamp `{raw}` (expected RFC3339 or YYYY-MM-DD)"
    ))
}

/// Parses a `SpawnTask` due specification into `(civil_date, optional_exact_due_override)`.
fn parse_spawn_due(raw: &str, tz: Tz) -> Result<(NaiveDate, Option<DateTime<Utc>>), String> {
    if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return Ok((date, None));
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        let utc = dt.with_timezone(&Utc);
        return Ok((local_date_in_tz(utc, tz), Some(utc)));
    }
    Err(format!(
        "invalid due_at `{raw}` (expected RFC3339 or YYYY-MM-DD)"
    ))
}

async fn resolve_task_by_slug_or_id(store: &Store, target: &str) -> AppResult<Option<Task>> {
    if let Some(task) = store.get_task_by_slug(target).await? {
        return Ok(Some(task));
    }
    Ok(store.get_task(target).await?)
}

async fn resolve_user_id(store: &Store, user_ref: &str) -> AppResult<Option<String>> {
    if let Some(rec) = store.get_user_by_username(user_ref).await? {
        return Ok(Some(rec.user.id));
    }
    Ok(store.get_user(user_ref).await?.map(|u| u.id))
}

async fn resolve_area_id(store: &Store, area_ref: &str) -> AppResult<Option<String>> {
    if let Some(area) = store.get_area_by_slug(area_ref).await? {
        return Ok(Some(area.id));
    }
    Ok(store.get_area(area_ref).await?.map(|a| a.id))
}

/// Evaluates all `Enabled` and `Shadow` Starlark rules for `hook`, applies returned actions for
/// `Enabled` rules (respecting `CascadeGuard` depth/cycle limits and idempotency keys), and
/// persists `RuleExecutionRecord` entries for rules that produced actions or errors.
pub fn execute_hook_for_all_rules<'a>(
    state: &'a AppState,
    hook: RuleHook,
    event: Option<RuleTriggerEvent>,
    trigger_ref: &'a str,
    cascade: CascadeGuard,
    now: DateTime<Utc>,
) -> Pin<Box<dyn Future<Output = AppResult<Vec<RuleExecutionRecord>>> + Send + 'a>> {
    Box::pin(async move {
        let (_, tz) = state.household_with_tz().await?;
        let rules = state.store.list_rules().await?;
        let active_rules: Vec<_> = rules
            .into_iter()
            .filter(|r| matches!(r.mode, RuleMode::Enabled | RuleMode::Shadow))
            .collect();

        if active_rules.is_empty() {
            return Ok(Vec::new());
        }

        let guard_target = event
            .as_ref()
            .map(|e| e.task_slug.clone())
            .unwrap_or_else(|| local_date_in_tz(now, tz).format("%Y-%m-%d").to_string());

        let mut records = Vec::new();
        let mut ctx = build_eval_context(&state.store, now, tz).await?;

        for rule in active_rules {
            let exec_idem_key = format!("horo:{}:{}:{}", rule.id, hook.fn_name(), trigger_ref);
            if state
                .store
                .has_rule_execution_idempotency_key(&exec_idem_key)
                .await?
            {
                continue;
            }

            let child_guard = match cascade.enter_child(&rule.id, &guard_target, hook) {
                Ok(g) => g,
                Err(StarlarkError::CascadeLimitExceeded { max_depth }) => {
                    warn!(
                        rule_id = %rule.id,
                        rule_name = %rule.name,
                        hook = %hook,
                        max_depth,
                        "Skipping Starlark rule due to cascade depth limit"
                    );
                    continue;
                }
                Err(StarlarkError::CycleDetected {
                    rule_id,
                    task_slug,
                    hook,
                }) => {
                    warn!(
                        rule_id = %rule_id,
                        task_slug = %task_slug,
                        hook = %hook,
                        "Skipping Starlark rule due to cascade cycle"
                    );
                    continue;
                }
                Err(other) => {
                    warn!(rule_id = %rule.id, error = %other, "Cascade guard error");
                    continue;
                }
            };

            let source = rule.source.clone();
            let ctx_snapshot = ctx.clone();
            let event_snapshot = event.clone();
            let eval_result = tokio::task::spawn_blocking(move || {
                evaluate_hook(&source, hook, &ctx_snapshot, event_snapshot.as_ref())
            })
            .await
            .map_err(|e| AppError::internal(format!("Starlark task join error: {e}")))?;

            let (actions, eval_error) = match eval_result {
                Ok(actions) => (actions, None),
                Err(err) => (Vec::new(), Some(err.to_string())),
            };

            // Skip recording no-op runs when evaluation succeeded with zero actions.
            if actions.is_empty() && eval_error.is_none() {
                continue;
            }

            let is_shadow = rule.mode == RuleMode::Shadow;
            let mut action_errors: Vec<String> = Vec::new();
            let mut cascaded_records: Vec<RuleExecutionRecord> = Vec::new();
            let mut mutated = false;

            if !is_shadow && eval_error.is_none() {
                let mut seen_action_keys: HashSet<String> = HashSet::new();

                for action in &actions {
                    let action_key =
                        CascadeGuard::idempotency_key(&rule.id, hook, trigger_ref, action);
                    if !seen_action_keys.insert(action_key) {
                        continue;
                    }

                    match apply_rule_action(state, &rule.name, action, &child_guard, now, tz).await
                    {
                        Ok(sub_records) => {
                            mutated = true;
                            cascaded_records.extend(sub_records);
                        }
                        Err(msg) => {
                            warn!(
                                rule_id = %rule.id,
                                rule_name = %rule.name,
                                action = action.action_kind(),
                                error = %msg,
                                "Failed applying Starlark rule action"
                            );
                            action_errors.push(msg);
                        }
                    }
                }
            }

            let combined_error = match (eval_error, action_errors.is_empty()) {
                (Some(e), _) => Some(e),
                (None, true) => None,
                (None, false) => Some(action_errors.join("; ")),
            };

            let actions_json = serde_json::to_string(&actions).unwrap_or_else(|_| "[]".to_string());

            let record = state
                .store
                .record_rule_execution(NewRuleExecution {
                    rule_id: rule.id.clone(),
                    rule_name: rule.name.clone(),
                    hook: hook.fn_name().to_string(),
                    shadow: is_shadow,
                    actions_json,
                    error: combined_error,
                    idempotency_key: Some(exec_idem_key),
                    occurred_at: now,
                })
                .await?;

            records.push(record);
            records.extend(cascaded_records);

            if mutated {
                ctx = build_eval_context(&state.store, now, tz).await?;
            }
        }

        Ok(records)
    })
}

async fn apply_rule_action(
    state: &AppState,
    rule_name: &str,
    action: &RuleAction,
    cascade: &CascadeGuard,
    now: DateTime<Utc>,
    tz: Tz,
) -> Result<Vec<RuleExecutionRecord>, String> {
    match action {
        RuleAction::ScheduleTask {
            task,
            due_at,
            assignee,
            reason,
        } => {
            let target = resolve_task_by_slug_or_id(&state.store, task)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("schedule_task target `{task}` not found"))?;
            let due_utc = parse_action_timestamp(due_at, tz)?;

            let ownership = match assignee {
                Some(user_ref) => {
                    let uid = resolve_user_id(&state.store, user_ref)
                        .await
                        .map_err(|e| e.message)?
                        .ok_or_else(|| format!("schedule_task assignee `{user_ref}` not found"))?;
                    Some(Ownership::Fixed { user_id: uid })
                }
                None => None,
            };

            state
                .store
                .update_task(
                    &target.id,
                    UpdateTask {
                        due_override_at: Some(Some(due_utc)),
                        ownership,
                        ..Default::default()
                    },
                )
                .await
                .map_err(|e| e.to_string())?;

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` scheduled due override for {due_at}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };
            let _ = state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: target.id,
                    task_title: target.title,
                    kind: TaskEventKind::RuleTriggered,
                    actor_user_id: None,
                    occurred_at: now,
                    for_occurrence_date: None,
                    note: Some(note),
                })
                .await;

            Ok(Vec::new())
        }

        RuleAction::SpawnTask {
            title,
            area,
            due_at,
            assignee,
            notes,
        } => {
            let area_id = match area {
                Some(area_ref) => resolve_area_id(&state.store, area_ref)
                    .await
                    .map_err(|e| e.message)?,
                None => None,
            };

            let (due_date, due_override_at) = match due_at {
                Some(raw) => {
                    let (d, ov) = parse_spawn_due(raw, tz)?;
                    (Some(d), ov)
                }
                None => (None, None),
            };

            let ownership = match assignee {
                Some(user_ref) => {
                    let uid = resolve_user_id(&state.store, user_ref)
                        .await
                        .map_err(|e| e.message)?
                        .ok_or_else(|| format!("spawn_task assignee `{user_ref}` not found"))?;
                    Ownership::Fixed { user_id: uid }
                }
                None => Ownership::Unassigned,
            };

            let created = state
                .store
                .create_task(NewTask {
                    slug: None,
                    title: title.clone(),
                    notes: notes.clone(),
                    area_id,
                    ownership,
                    schedule: Schedule::Once { due: due_date },
                    modifiers: TaskModifiers::default(),
                    paused: false,
                    due_override_at,
                })
                .await
                .map_err(|e| e.to_string())?;

            let _ = state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: created.id,
                    task_title: created.title,
                    kind: TaskEventKind::RuleTriggered,
                    actor_user_id: None,
                    occurred_at: now,
                    for_occurrence_date: None,
                    note: Some(format!("Spawned by rule `{rule_name}`")),
                })
                .await;

            Ok(Vec::new())
        }

        RuleAction::SnoozeTask {
            task,
            until,
            reason,
        } => {
            let target = resolve_task_by_slug_or_id(&state.store, task)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("snooze_task target `{task}` not found"))?;
            let until_utc = parse_action_timestamp(until, tz)?;

            state
                .store
                .set_task_snooze(&target.id, Some(until_utc))
                .await
                .map_err(|e| e.to_string())?;

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` snoozed until {until}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };
            let _ = state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: target.id,
                    task_title: target.title,
                    kind: TaskEventKind::RuleTriggered,
                    actor_user_id: None,
                    occurred_at: now,
                    for_occurrence_date: None,
                    note: Some(note),
                })
                .await;

            Ok(Vec::new())
        }

        RuleAction::ReassignTask { task, user, reason } => {
            let target = resolve_task_by_slug_or_id(&state.store, task)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("reassign_task target `{task}` not found"))?;
            let uid = resolve_user_id(&state.store, user)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("reassign_task user `{user}` not found"))?;

            state
                .store
                .set_task_ownership(&target.id, &Ownership::Fixed { user_id: uid })
                .await
                .map_err(|e| e.to_string())?;

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` reassigned task to {user}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };
            let _ = state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: target.id,
                    task_title: target.title,
                    kind: TaskEventKind::RuleTriggered,
                    actor_user_id: None,
                    occurred_at: now,
                    for_occurrence_date: None,
                    note: Some(note),
                })
                .await;

            Ok(Vec::new())
        }

        RuleAction::CompleteTask { task, reason } => {
            let target = resolve_task_by_slug_or_id(&state.store, task)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("complete_task target `{task}` not found"))?;

            let events = state
                .store
                .list_events_for_task(&target.id)
                .await
                .map_err(|e| e.to_string())?;
            let away = state
                .store
                .list_away_periods()
                .await
                .map_err(|e| e.to_string())?;
            let proj = project_task(&target, &events, &away, now, tz);

            let for_occurrence_date = if matches!(target.schedule, Schedule::Calendar { .. })
                && target.due_override_at.is_none()
            {
                proj.open_occurrence_dates
                    .first()
                    .copied()
                    .or(proj.next_due_date)
            } else {
                None
            };

            let note = if reason.is_empty() {
                Some(format!("Completed by rule `{rule_name}`"))
            } else {
                Some(reason.clone())
            };

            let event = state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: target.id.clone(),
                    task_title: target.title.clone(),
                    kind: TaskEventKind::Completed,
                    actor_user_id: None,
                    occurred_at: now,
                    for_occurrence_date,
                    note,
                })
                .await
                .map_err(|e| e.to_string())?;

            let next_ownership = advance_ownership(&target.ownership, None);
            let clear_override = if target.due_override_at.is_some_and(|ov| ov <= now) {
                Some(None)
            } else {
                None
            };
            let updated_target = state
                .store
                .update_task(
                    &target.id,
                    UpdateTask {
                        ownership: Some(next_ownership),
                        snoozed_until: Some(None),
                        due_override_at: clear_override,
                        ..Default::default()
                    },
                )
                .await
                .map_err(|e| e.to_string())?;

            let trigger = RuleTriggerEvent::from_task(
                SimulateTriggerKind::Completed,
                &updated_target,
                None,
                now,
            );
            execute_hook_for_all_rules(
                state,
                RuleHook::OnComplete,
                Some(trigger),
                &event.id,
                cascade.clone(),
                now,
            )
            .await
            .map_err(|e| e.message)
        }
    }
}

/// Runs `on_day_tick` for the household's current local civil date (idempotent per rule per day).
pub async fn run_day_tick(
    state: &AppState,
    now: DateTime<Utc>,
) -> AppResult<Vec<RuleExecutionRecord>> {
    let (_, tz) = state.household_with_tz().await?;
    let today_str = local_date_in_tz(now, tz).format("%Y-%m-%d").to_string();
    execute_hook_for_all_rules(
        state,
        RuleHook::OnDayTick,
        None,
        &today_str,
        CascadeGuard::new(),
        now,
    )
    .await
}

/// Spawns the background scheduler that runs `on_day_tick` on startup and once every hour,
/// and cleans up expired browser sessions.
pub fn spawn_day_tick_scheduler(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(StdDuration::from_secs(3600));
        loop {
            interval.tick().await;
            let now = Utc::now();

            match run_day_tick(&state, now).await {
                Ok(records) if !records.is_empty() => {
                    info!(count = records.len(), "Executed on_day_tick Starlark rules");
                }
                Ok(_) => {}
                Err(err) => {
                    error!(error = %err.message, "Background on_day_tick failed");
                }
            }

            if let Err(err) = state.store.delete_expired_sessions(now).await {
                warn!(error = %err, "Failed cleaning up expired sessions");
            }
        }
    })
}
