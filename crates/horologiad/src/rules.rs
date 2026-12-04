use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;
use std::time::Duration as StdDuration;

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use horologia_core::{
    DueOverride, Ownership, RuleExecutionRecord, RuleMode, Schedule, SimulateTriggerKind, Task,
    TaskEventKind, TaskModifiers, TaskStatusBucket, local_date_in_tz, project_task,
    start_of_local_day_utc,
};
use horologia_starlark::{
    CascadeGuard, EvalContext, RuleAction, RuleHook, RuleTriggerEvent, StarlarkError, evaluate_hook,
};
use horologia_store::{NewRuleExecution, NewTask, PendingRuleRun, Store};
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

/// Parses an RFC3339 timestamp or `YYYY-MM-DD` civil date into a typed [`DueOverride`].
pub fn parse_due_override(raw: &str) -> Result<DueOverride, String> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return Ok(DueOverride::At {
            at: dt.with_timezone(&Utc),
        });
    }
    if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") {
        return Ok(DueOverride::Date { date });
    }
    Err(format!(
        "invalid date/timestamp `{raw}` (expected RFC3339 or YYYY-MM-DD)"
    ))
}

/// Parses an RFC3339 timestamp or `YYYY-MM-DD` civil date into UTC using the household timezone.
pub fn parse_action_timestamp(raw: &str, tz: Tz) -> Result<DateTime<Utc>, String> {
    match parse_due_override(raw)? {
        DueOverride::At { at } => Ok(at),
        DueOverride::Date { date } => Ok(start_of_local_day_utc(date, tz)),
    }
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

fn parse_rule_hook(name: &str) -> Option<RuleHook> {
    match name {
        "on_complete" => Some(RuleHook::OnComplete),
        "on_skip" => Some(RuleHook::OnSkip),
        "on_overdue" => Some(RuleHook::OnOverdue),
        "on_day_tick" => Some(RuleHook::OnDayTick),
        _ => None,
    }
}

/// Applies the frozen action list persisted in `pending`, records the execution row, and deletes
/// the pending outbox entry atomically once all actions have been attempted.
async fn apply_pending_rule_run(
    state: &AppState,
    pending: &PendingRuleRun,
    hook: RuleHook,
    cascade: &CascadeGuard,
    tz: Tz,
) -> AppResult<(RuleExecutionRecord, Vec<RuleExecutionRecord>, bool)> {
    let actions: Vec<RuleAction> = serde_json::from_str(&pending.actions_json)
        .map_err(|e| AppError::internal(format!("Corrupt pending rule actions JSON: {e}")))?;

    let mut action_errors: Vec<String> = Vec::new();
    let mut cascaded_records: Vec<RuleExecutionRecord> = Vec::new();
    let mut mutated = false;

    for (slot_idx, action) in actions.iter().enumerate() {
        let action_key = CascadeGuard::action_slot_key(
            &pending.rule_id,
            hook,
            &pending.trigger_ref,
            slot_idx,
            action.action_kind(),
        );

        match apply_rule_action(
            state,
            &pending.rule_name,
            &action_key,
            action,
            cascade,
            pending.occurred_at,
            tz,
        )
        .await
        {
            Ok(sub_records) => {
                mutated = true;
                cascaded_records.extend(sub_records);
            }
            Err(msg) => {
                warn!(
                    rule_id = %pending.rule_id,
                    rule_name = %pending.rule_name,
                    action = action.action_kind(),
                    error = %msg,
                    "Failed applying Starlark rule action"
                );
                action_errors.push(msg);
            }
        }
    }

    let combined_error = if action_errors.is_empty() {
        None
    } else {
        Some(action_errors.join("; "))
    };

    let record = state
        .store
        .complete_pending_rule_run(NewRuleExecution {
            rule_id: pending.rule_id.clone(),
            rule_name: pending.rule_name.clone(),
            hook: pending.hook.clone(),
            shadow: false,
            actions_json: pending.actions_json.clone(),
            error: combined_error,
            idempotency_key: Some(pending.idempotency_key.clone()),
            occurred_at: pending.occurred_at,
        })
        .await?;

    Ok((record, cascaded_records, mutated))
}

/// Resumes any in-flight Starlark rule executions left in `rule_pending_runs` after a crash or
/// restart, replaying their frozen action lists without re-evaluating against mutated state.
pub async fn resume_pending_rule_runs(state: &AppState) -> AppResult<Vec<RuleExecutionRecord>> {
    let pending_runs = state.store.list_pending_rule_runs().await?;
    if pending_runs.is_empty() {
        return Ok(Vec::new());
    }
    let (_, tz) = state.household_with_tz().await?;
    let mut records = Vec::new();

    for pending in pending_runs {
        if state
            .store
            .has_rule_execution_idempotency_key(&pending.idempotency_key)
            .await?
        {
            let _ = state
                .store
                .complete_pending_rule_run(NewRuleExecution {
                    rule_id: pending.rule_id.clone(),
                    rule_name: pending.rule_name.clone(),
                    hook: pending.hook.clone(),
                    shadow: false,
                    actions_json: pending.actions_json.clone(),
                    error: None,
                    idempotency_key: Some(pending.idempotency_key.clone()),
                    occurred_at: pending.occurred_at,
                })
                .await?;
            continue;
        }

        let Some(hook) = parse_rule_hook(&pending.hook) else {
            warn!(hook = %pending.hook, key = %pending.idempotency_key, "Skipping pending rule run with unknown hook");
            continue;
        };
        let guard: CascadeGuard = match serde_json::from_str(&pending.cascade_guard_json) {
            Ok(g) => g,
            Err(err) => {
                warn!(key = %pending.idempotency_key, error = %err, "Corrupt pending cascade guard; falling back");
                match CascadeGuard::new().enter_child(&pending.rule_id, &pending.trigger_ref, hook)
                {
                    Ok(g) => g,
                    Err(_) => continue,
                }
            }
        };
        let (record, cascaded, _) =
            apply_pending_rule_run(state, &pending, hook, &guard, tz).await?;
        records.push(record);
        records.extend(cascaded);
    }

    Ok(records)
}

/// Evaluates all `Enabled` and `Shadow` Starlark rules for `hook`, persists evaluated actions in
/// `rule_pending_runs` before applying them (so crash retries replay the exact frozen action list),
/// and persists `RuleExecutionRecord` entries for rules that produced actions or errors.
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

            // If a previous attempt persisted frozen actions before crashing, resume those exact
            // actions instead of re-evaluating the Starlark rule against already-mutated state.
            if rule.mode == RuleMode::Enabled
                && let Some(existing_pending) =
                    state.store.get_pending_rule_run(&exec_idem_key).await?
            {
                let (record, cascaded_records, mutated) =
                    apply_pending_rule_run(state, &existing_pending, hook, &child_guard, tz)
                        .await?;
                records.push(record);
                records.extend(cascaded_records);
                if mutated {
                    ctx = build_eval_context(&state.store, now, tz).await?;
                }
                continue;
            }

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
            if !is_shadow && eval_error.is_none() {
                let mut seen_action_keys: HashSet<String> = HashSet::new();
                let deduped_actions: Vec<RuleAction> = actions
                    .into_iter()
                    .filter(|action| {
                        let dedupe_key =
                            CascadeGuard::idempotency_key(&rule.id, hook, trigger_ref, action);
                        seen_action_keys.insert(dedupe_key)
                    })
                    .collect();
                let actions_json =
                    serde_json::to_string(&deduped_actions).unwrap_or_else(|_| "[]".to_string());
                let cascade_guard_json =
                    serde_json::to_string(&child_guard).unwrap_or_else(|_| "{}".to_string());

                let pending = state
                    .store
                    .upsert_pending_rule_run(&PendingRuleRun {
                        idempotency_key: exec_idem_key,
                        rule_id: rule.id.clone(),
                        rule_name: rule.name.clone(),
                        hook: hook.fn_name().to_string(),
                        trigger_ref: trigger_ref.to_string(),
                        actions_json,
                        cascade_guard_json,
                        occurred_at: now,
                    })
                    .await?;

                let resumed_guard =
                    serde_json::from_str::<CascadeGuard>(&pending.cascade_guard_json)
                        .unwrap_or(child_guard);
                let (record, cascaded_records, mutated) =
                    apply_pending_rule_run(state, &pending, hook, &resumed_guard, tz).await?;
                records.push(record);
                records.extend(cascaded_records);
                if mutated {
                    ctx = build_eval_context(&state.store, now, tz).await?;
                }
                continue;
            }

            let actions_json = serde_json::to_string(&actions).unwrap_or_else(|_| "[]".to_string());

            let record = state
                .store
                .record_rule_execution(NewRuleExecution {
                    rule_id: rule.id.clone(),
                    rule_name: rule.name.clone(),
                    hook: hook.fn_name().to_string(),
                    shadow: is_shadow,
                    actions_json,
                    error: eval_error,
                    idempotency_key: Some(exec_idem_key),
                    occurred_at: now,
                })
                .await?;

            records.push(record);
        }

        Ok(records)
    })
}

async fn apply_rule_action(
    state: &AppState,
    rule_name: &str,
    action_key: &str,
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
            let due_override = parse_due_override(due_at)?;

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

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` scheduled due override for {due_at}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };

            let _ = state
                .store
                .schedule_task_with_idempotency(
                    action_key,
                    &target.id,
                    due_override,
                    ownership,
                    Some(note),
                    now,
                )
                .await
                .map_err(|e| e.to_string())?;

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

            let _ = state
                .store
                .spawn_task_with_idempotency(
                    action_key,
                    NewTask {
                        slug: None,
                        title: title.clone(),
                        notes: notes.clone(),
                        area_id,
                        ownership,
                        schedule: Schedule::Once { due: due_date },
                        modifiers: TaskModifiers::default(),
                        paused: false,
                        due_override_at,
                    },
                    Some(format!("Spawned by rule `{rule_name}`")),
                    now,
                )
                .await
                .map_err(|e| e.to_string())?;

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

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` snoozed until {until}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };

            let _ = state
                .store
                .snooze_task_atomic(
                    &target.id,
                    None,
                    until_utc,
                    now,
                    Some(note),
                    Some(action_key),
                )
                .await
                .map_err(|e| e.to_string())?;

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

            let note = if reason.is_empty() {
                format!("Rule `{rule_name}` reassigned task to {user}")
            } else {
                format!("Rule `{rule_name}`: {reason}")
            };

            let _ = state
                .store
                .reassign_task_with_idempotency(
                    action_key,
                    &target.id,
                    Ownership::Fixed { user_id: uid },
                    Some(note),
                    now,
                )
                .await
                .map_err(|e| e.to_string())?;

            Ok(Vec::new())
        }

        RuleAction::CompleteTask { task, reason } => {
            let target = resolve_task_by_slug_or_id(&state.store, task)
                .await
                .map_err(|e| e.message)?
                .ok_or_else(|| format!("complete_task target `{task}` not found"))?;

            let note = if reason.is_empty() {
                Some(format!("Completed by rule `{rule_name}`"))
            } else {
                Some(reason.clone())
            };

            let Some((updated_target, event)) = state
                .store
                .complete_or_skip_task_atomic(
                    &target.id,
                    TaskEventKind::Completed,
                    None,
                    now,
                    note,
                    tz,
                    Some(action_key),
                )
                .await
                .map_err(|e| e.to_string())?
            else {
                return Ok(Vec::new());
            };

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

/// Dispatches `on_overdue` for every currently overdue task occurrence, idempotently keyed by
/// `(task_id, oldest_overdue_date)` so each overdue occurrence fires once per rule.
///
/// Each candidate task is reloaded from the store right before projecting so actions taken by an
/// earlier rule (completing, snoozing, or pausing another task) are observed before firing its hook.
pub async fn run_overdue_check(
    state: &AppState,
    now: DateTime<Utc>,
) -> AppResult<Vec<RuleExecutionRecord>> {
    let mut records = resume_pending_rule_runs(state).await?;
    let (_, tz) = state.household_with_tz().await?;
    let candidate_ids: Vec<String> = state
        .store
        .list_tasks(false)
        .await?
        .into_iter()
        .filter(|t| !t.paused)
        .map(|t| t.id)
        .collect();
    let away = state.store.list_away_periods().await?;

    for task_id in &candidate_ids {
        let Some(task) = state.store.get_task(task_id).await? else {
            continue;
        };
        if task.paused || task.archived_at.is_some() {
            continue;
        }
        let task_events: Vec<_> = state
            .store
            .list_events_for_task(&task.id)
            .await?
            .into_iter()
            .filter(|ev| ev.undone_at.is_none())
            .collect();
        let proj = project_task(&task, &task_events, &away, now, tz);
        if proj.bucket != TaskStatusBucket::Overdue {
            continue;
        }
        let occ_key = proj
            .open_occurrence_dates
            .first()
            .copied()
            .or(proj.next_due_date)
            .map(|d| d.format("%Y-%m-%d").to_string())
            .unwrap_or_else(|| local_date_in_tz(now, tz).format("%Y-%m-%d").to_string());
        let trigger_ref = format!("overdue:{}:{occ_key}", task.id);
        let trigger = RuleTriggerEvent::from_task(SimulateTriggerKind::Overdue, &task, None, now);
        let sub = execute_hook_for_all_rules(
            state,
            RuleHook::OnOverdue,
            Some(trigger),
            &trigger_ref,
            CascadeGuard::new(),
            now,
        )
        .await?;
        records.extend(sub);
    }

    Ok(records)
}

/// Spawns the background scheduler that runs `on_day_tick` and `on_overdue` on startup and once
/// every hour, and cleans up expired browser sessions.
pub fn spawn_day_tick_scheduler(state: AppState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(StdDuration::from_secs(3600));
        loop {
            interval.tick().await;
            let now = Utc::now();

            match resume_pending_rule_runs(&state).await {
                Ok(records) if !records.is_empty() => {
                    info!(count = records.len(), "Resumed pending Starlark rule runs");
                }
                Ok(_) => {}
                Err(err) => {
                    error!(error = %err.message, "Resuming pending Starlark rule runs failed");
                }
            }

            match run_day_tick(&state, now).await {
                Ok(records) if !records.is_empty() => {
                    info!(count = records.len(), "Executed on_day_tick Starlark rules");
                }
                Ok(_) => {}
                Err(err) => {
                    error!(error = %err.message, "Background on_day_tick failed");
                }
            }

            match run_overdue_check(&state, now).await {
                Ok(records) if !records.is_empty() => {
                    info!(count = records.len(), "Executed on_overdue Starlark rules");
                }
                Ok(_) => {}
                Err(err) => {
                    error!(error = %err.message, "Background on_overdue failed");
                }
            }

            if let Err(err) = state.store.delete_expired_sessions(now).await {
                warn!(error = %err, "Failed cleaning up expired sessions");
            }
        }
    })
}
