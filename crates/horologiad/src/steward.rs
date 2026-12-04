use std::collections::HashMap;

use anyhow::{Result, anyhow, bail};
use chrono::{NaiveDate, Utc};
use horologia_agent::{
    AgentAutonomy, BoxFuture, ListEventsArgs, ListTasksArgs, ProposalAction, ProposeAwayPeriodArgs,
    ProposeCreateTaskArgs, ProposeRuleArgs, ProposeUpdateTasksArgs, StewardBackend, TaskPatchItem,
};
use horologia_core::{
    Ownership, RuleMode, RuleScript, Schedule, SchedulePreviewRequest, SchedulePreviewResponse,
    SimulateTriggerKind, Task, TaskEvent, TaskEventKind, TaskModifiers, TaskStatusBucket,
    TaskWithProjection, effective_ownership, preview_schedule, project_task, sort_projected_tasks,
};
use horologia_starlark::{simulate_script, validate_script};
use horologia_store::{
    AgentProposalRecord, AgentProposalStatus, NewAgentProposal, NewRuleScript, NewTask,
    NewTaskEvent, TaskEventFilter, UpdateRuleScript, UpdateTask,
};
use serde_json::{Value, json};

use crate::error::{AppError, AppResult};
use crate::rules::build_eval_context;
use crate::state::AppState;
use crate::validation::{
    validate_away_dates, validate_date_bounds, validate_modifiers, validate_non_empty,
    validate_ownership, validate_schedule,
};

impl StewardBackend for AppState {
    fn get_household_overview(&self) -> BoxFuture<'_, Result<Value>> {
        Box::pin(async move {
            let (settings, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let now = Utc::now();
            let local_now = now.with_timezone(&tz);
            let users = self.store.list_users().await?;
            let areas = self.store.list_areas().await?;
            let away = self.store.list_away_periods().await?;
            let tasks = self.store.list_tasks(false).await?;
            let rules = self.store.list_rules().await?;

            let mut task_counts: HashMap<Option<String>, usize> = HashMap::new();
            for t in &tasks {
                *task_counts.entry(t.area_id.clone()).or_default() += 1;
            }

            let areas_json: Vec<Value> = areas
                .iter()
                .map(|a| {
                    json!({
                        "id": a.id,
                        "slug": a.slug,
                        "name": a.name,
                        "taskCount": task_counts.get(&Some(a.id.clone())).copied().unwrap_or(0),
                    })
                })
                .collect();

            let users_json: Vec<Value> = users
                .iter()
                .filter(|u| !u.disabled)
                .map(|u| {
                    json!({
                        "id": u.id,
                        "username": u.username,
                        "displayName": u.display_name,
                        "isAdmin": u.is_admin,
                    })
                })
                .collect();

            Ok(json!({
                "householdName": settings.name,
                "timezone": settings.timezone,
                "currentLocalDate": local_now.date_naive().to_string(),
                "currentLocalTime": local_now.format("%H:%M").to_string(),
                "users": users_json,
                "areas": areas_json,
                "unassignedAreaTaskCount": task_counts.get(&None).copied().unwrap_or(0),
                "totalActiveTasks": tasks.len(),
                "totalRules": rules.len(),
                "awayPeriods": away,
            }))
        })
    }

    fn list_tasks(&self, args: ListTasksArgs) -> BoxFuture<'_, Result<Value>> {
        Box::pin(async move {
            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let include_archived = args.include_archived.unwrap_or(false);
            let areas = self.store.list_areas().await?;
            let area_map: HashMap<String, String> = areas
                .iter()
                .map(|a| (a.id.clone(), a.name.clone()))
                .collect();
            let area_filter_id = if let Some(ref area_query) = args.area {
                let trimmed = area_query.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(resolve_area_id(self, trimmed).await?)
                }
            } else {
                None
            };

            let tasks = self.store.list_tasks(include_archived).await?;
            let events = self.store.list_all_active_events().await?;
            let away = self.store.list_away_periods().await?;
            let now = Utc::now();

            let mut events_by_task: HashMap<String, Vec<TaskEvent>> = HashMap::new();
            for ev in events {
                events_by_task
                    .entry(ev.task_id.clone())
                    .or_default()
                    .push(ev);
            }

            let search_lower = args
                .search
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_lowercase);
            let bucket_filter = args
                .bucket
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_lowercase);

            let mut projected: Vec<TaskWithProjection> = tasks
                .into_iter()
                .filter_map(|mut task| {
                    if let Some(ref aid) = area_filter_id
                        && task.area_id.as_deref() != Some(aid.as_str())
                    {
                        return None;
                    }
                    if let Some(ref needle) = search_lower {
                        let hay =
                            format!("{} {} {}", task.title, task.slug, task.notes).to_lowercase();
                        if !hay.contains(needle) {
                            return None;
                        }
                    }
                    let task_events = events_by_task
                        .get(&task.id)
                        .map(Vec::as_slice)
                        .unwrap_or(&[]);
                    let projection = project_task(&task, task_events, &away, now, tz);
                    if !include_archived
                        && projection.bucket == TaskStatusBucket::Completed
                        && matches!(task.schedule, Schedule::Once { .. })
                    {
                        return None;
                    }
                    if let Some(ref b) = bucket_filter {
                        let bucket_name = serde_json::to_value(projection.bucket)
                            .ok()
                            .and_then(|v| v.as_str().map(str::to_string))
                            .unwrap_or_default();
                        if bucket_name != *b {
                            return None;
                        }
                    }
                    task.ownership = effective_ownership(&task, task_events);
                    Some(TaskWithProjection { task, projection })
                })
                .collect();

            sort_projected_tasks(&mut projected);

            let items: Vec<Value> = projected
                .into_iter()
                .map(|item| {
                    let area_name = item
                        .task
                        .area_id
                        .as_ref()
                        .and_then(|id| area_map.get(id))
                        .cloned();
                    json!({
                        "id": item.task.id,
                        "slug": item.task.slug,
                        "title": item.task.title,
                        "notes": item.task.notes,
                        "areaId": item.task.area_id,
                        "areaName": area_name,
                        "ownership": item.task.ownership,
                        "schedule": item.task.schedule,
                        "modifiers": item.task.modifiers,
                        "paused": item.task.paused,
                        "bucket": item.projection.bucket,
                        "dueness": item.projection.dueness,
                        "nextDueDate": item.projection.next_due_date,
                        "openOccurrenceCount": item.projection.open_occurrence_count,
                        "effectiveAssigneeId": item.projection.effective_assignee_id,
                        "lastCompletedAt": item.projection.last_completed_at,
                        "reason": item.projection.reason,
                    })
                })
                .collect();

            Ok(json!({ "count": items.len(), "tasks": items }))
        })
    }

    fn list_task_events(&self, args: ListEventsArgs) -> BoxFuture<'_, Result<Value>> {
        Box::pin(async move {
            let limit = args.limit.unwrap_or(25).clamp(1, 100);
            let task_id = if let Some(ref query) = args.task {
                let trimmed = query.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(resolve_task_fuzzy(self, trimmed).await?.id)
                }
            } else {
                None
            };
            let users = self.store.list_users().await?;
            let user_names: HashMap<String, String> =
                users.into_iter().map(|u| (u.id, u.display_name)).collect();
            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let events = self
                .store
                .list_task_events(TaskEventFilter {
                    task_id,
                    user_id: None,
                    include_undone: false,
                    limit: Some(limit),
                })
                .await?;
            let items: Vec<Value> = events
                .into_iter()
                .map(|ev| {
                    let local_dt = ev.occurred_at.with_timezone(&tz);
                    let actor_name = ev
                        .actor_user_id
                        .as_ref()
                        .and_then(|id| user_names.get(id))
                        .cloned();
                    json!({
                        "id": ev.id,
                        "taskId": ev.task_id,
                        "taskTitle": ev.task_title,
                        "kind": ev.kind,
                        "actorUserId": ev.actor_user_id,
                        "actorName": actor_name,
                        "occurredAt": ev.occurred_at,
                        "occurredAtLocal": local_dt.format("%Y-%m-%d %H:%M").to_string(),
                        "forOccurrenceDate": ev.for_occurrence_date,
                        "note": ev.note,
                    })
                })
                .collect();
            Ok(json!({ "count": items.len(), "events": items }))
        })
    }

    fn list_rules(&self) -> BoxFuture<'_, Result<Value>> {
        Box::pin(async move {
            let rules = self.store.list_rules().await?;
            let mut out = Vec::with_capacity(rules.len());
            for rule in rules {
                let runs = self
                    .store
                    .list_rule_executions(&rule.id, 5)
                    .await
                    .unwrap_or_default();
                out.push(json!({
                    "id": rule.id,
                    "slug": rule.slug,
                    "name": rule.name,
                    "description": rule.description,
                    "mode": rule.mode,
                    "source": rule.source,
                    "updatedAt": rule.updated_at,
                    "recentRuns": runs,
                }));
            }
            Ok(json!({ "count": out.len(), "rules": out }))
        })
    }

    fn preview_schedule(
        &self,
        req: SchedulePreviewRequest,
    ) -> BoxFuture<'_, Result<SchedulePreviewResponse>> {
        Box::pin(async move {
            validate_schedule(&req.schedule).map_err(app_to_anyhow)?;
            validate_modifiers(&req.modifiers).map_err(app_to_anyhow)?;
            if let Some(d) = req.start_date {
                validate_date_bounds("startDate", d).map_err(app_to_anyhow)?;
            }
            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let away = if req.include_active_away_periods.unwrap_or(true) {
                self.store.list_away_periods().await?
            } else {
                Vec::new()
            };
            Ok(preview_schedule(&req, &away, Utc::now(), tz))
        })
    }

    fn simulate_rule(
        &self,
        source: String,
        days: i32,
        trigger_kind: Option<SimulateTriggerKind>,
        trigger_task: Option<String>,
    ) -> BoxFuture<'_, Result<Value>> {
        Box::pin(async move {
            let resolved_slug = match trigger_task.as_deref().map(str::trim) {
                Some(t) if !t.is_empty() => Some(resolve_task_fuzzy(self, t).await?.slug),
                _ => None,
            };
            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let ctx = build_eval_context(&self.store, Utc::now(), tz)
                .await
                .map_err(app_to_anyhow)?;
            let days = days.clamp(1, 90);
            let resp = tokio::task::spawn_blocking(move || {
                simulate_script(
                    &source,
                    &ctx,
                    days,
                    resolved_slug.as_deref(),
                    trigger_kind,
                    tz,
                )
            })
            .await
            .map_err(|e| anyhow!("simulation task panicked: {e}"))?;
            Ok(serde_json::to_value(&resp)?)
        })
    }

    fn propose_create_task(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeCreateTaskArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>> {
        Box::pin(async move {
            let title = args.title.trim().to_string();
            validate_non_empty("title", &title).map_err(app_to_anyhow)?;

            let schedule: Schedule = serde_json::from_value(args.schedule)
                .map_err(|e| anyhow!("invalid schedule JSON: {e}"))?;
            validate_schedule(&schedule).map_err(app_to_anyhow)?;

            let modifiers: TaskModifiers = match args.modifiers {
                Some(v) => {
                    serde_json::from_value(v).map_err(|e| anyhow!("invalid modifiers JSON: {e}"))?
                }
                None => TaskModifiers::default(),
            };
            validate_modifiers(&modifiers).map_err(app_to_anyhow)?;

            let ownership = match args.ownership {
                Some(v) => resolve_ownership_json(self, v).await?,
                None => Ownership::Unassigned,
            };
            validate_ownership(&ownership).map_err(app_to_anyhow)?;

            let (area_id, area_name) = match args.area.as_deref().map(str::trim) {
                Some(raw) if !raw.is_empty() => {
                    let id = resolve_area_id(self, raw).await?;
                    let name = self
                        .store
                        .list_areas()
                        .await?
                        .into_iter()
                        .find(|a| a.id == id)
                        .map(|a| a.name);
                    (Some(id), name)
                }
                _ => (None, None),
            };

            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let away = self.store.list_away_periods().await?;
            let sched_preview = preview_schedule(
                &SchedulePreviewRequest {
                    schedule: schedule.clone(),
                    modifiers: modifiers.clone(),
                    start_date: None,
                    anchor_fallback_date: None,
                    count: Some(4),
                    simulate_late_days: Some(3),
                    simulate_miss_count: Some(2),
                    include_active_away_periods: Some(true),
                },
                &away,
                Utc::now(),
                tz,
            );

            let action = ProposalAction::CreateTask {
                title: title.clone(),
                notes: args.notes.unwrap_or_default(),
                area_id,
                ownership,
                schedule,
                modifiers,
                paused: args.paused.unwrap_or(false),
            };
            let summary = args
                .summary
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| sched_preview.summary.clone());

            let preview = json!({
                "areaName": area_name,
                "scheduleSummary": sched_preview.summary,
                "upcoming": sched_preview.upcoming,
            });

            record_or_apply_proposal(
                self,
                session_id,
                actor_user_id,
                autonomy,
                "create_task",
                format!("Create task: {title}"),
                summary,
                action,
                Some(preview),
            )
            .await
        })
    }

    fn propose_update_tasks(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeUpdateTasksArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>> {
        Box::pin(async move {
            let proposal_title = args.title.trim().to_string();
            validate_non_empty("title", &proposal_title).map_err(app_to_anyhow)?;
            if args.updates.is_empty() {
                bail!("updates must contain at least one task update");
            }
            if args.updates.len() > 50 {
                bail!("at most 50 tasks can be updated in one proposal");
            }

            let mut patches = Vec::with_capacity(args.updates.len());
            let mut change_items = Vec::with_capacity(args.updates.len());

            for spec in args.updates {
                let task = resolve_task_fuzzy(self, &spec.task).await?;
                let mut changes: Vec<String> = Vec::new();

                let new_title = match spec.title {
                    Some(t) => {
                        let trimmed = t.trim().to_string();
                        validate_non_empty("title", &trimmed).map_err(app_to_anyhow)?;
                        changes.push(format!("title → \"{trimmed}\""));
                        Some(trimmed)
                    }
                    None => None,
                };
                if spec.notes.is_some() {
                    changes.push("notes updated".to_string());
                }
                let area_id = match spec.area {
                    Some(raw) => {
                        let trimmed = raw.trim();
                        if trimmed.is_empty() {
                            changes.push("area cleared".to_string());
                            Some(None)
                        } else {
                            let id = resolve_area_id(self, trimmed).await?;
                            changes.push(format!("area → {trimmed}"));
                            Some(Some(id))
                        }
                    }
                    None => None,
                };
                let ownership = match spec.ownership {
                    Some(v) => {
                        let own = resolve_ownership_json(self, v).await?;
                        validate_ownership(&own).map_err(app_to_anyhow)?;
                        changes.push("ownership updated".to_string());
                        Some(own)
                    }
                    None => None,
                };
                let schedule = match spec.schedule {
                    Some(v) => {
                        let sched: Schedule = serde_json::from_value(v).map_err(|e| {
                            anyhow!("invalid schedule JSON for `{}`: {e}", task.slug)
                        })?;
                        validate_schedule(&sched).map_err(app_to_anyhow)?;
                        changes.push("schedule updated".to_string());
                        Some(sched)
                    }
                    None => None,
                };
                let modifiers = match spec.modifiers {
                    Some(v) => {
                        let mods: TaskModifiers = serde_json::from_value(v).map_err(|e| {
                            anyhow!("invalid modifiers JSON for `{}`: {e}", task.slug)
                        })?;
                        validate_modifiers(&mods).map_err(app_to_anyhow)?;
                        if let Some(season) = mods.season {
                            changes.push(format!(
                                "season {}/{}–{}/{}",
                                season.start.month,
                                season.start.day,
                                season.end.month,
                                season.end.day
                            ));
                        } else {
                            changes.push("modifiers updated".to_string());
                        }
                        Some(mods)
                    }
                    None => None,
                };
                if let Some(p) = spec.paused {
                    changes.push(if p { "paused" } else { "unpaused" }.to_string());
                }

                if changes.is_empty() {
                    bail!("no fields specified to update for task `{}`", task.slug);
                }

                change_items.push(json!({
                    "taskId": task.id,
                    "taskSlug": task.slug,
                    "taskTitle": task.title,
                    "changes": changes,
                }));

                patches.push(TaskPatchItem {
                    task_id: task.id,
                    task_title: task.title,
                    title: new_title,
                    notes: spec.notes,
                    area_id,
                    ownership,
                    schedule,
                    modifiers,
                    paused: spec.paused,
                });
            }

            let action = ProposalAction::BulkUpdateTasks { patches };
            let preview = json!({
                "taskCount": change_items.len(),
                "items": change_items,
            });

            record_or_apply_proposal(
                self,
                session_id,
                actor_user_id,
                autonomy,
                "bulk_update_tasks",
                proposal_title,
                args.summary.trim().to_string(),
                action,
                Some(preview),
            )
            .await
        })
    }

    fn propose_away_period(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeAwayPeriodArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>> {
        Box::pin(async move {
            let label = args.label.trim().to_string();
            validate_non_empty("label", &label).map_err(app_to_anyhow)?;
            let start_date = NaiveDate::parse_from_str(args.start_date.trim(), "%Y-%m-%d")
                .map_err(|e| anyhow!("invalid start_date `{}`: {e}", args.start_date))?;
            let end_date = NaiveDate::parse_from_str(args.end_date.trim(), "%Y-%m-%d")
                .map_err(|e| anyhow!("invalid end_date `{}`: {e}", args.end_date))?;
            validate_away_dates(start_date, end_date).map_err(app_to_anyhow)?;

            let tasks = self.store.list_tasks(false).await?;
            let paused_while_away = tasks
                .iter()
                .filter(|t| {
                    !t.paused
                        && t.modifiers.away_behavior
                            != Some(horologia_core::AwayBehavior::KeepActive)
                })
                .count();
            let days_count = (end_date - start_date).num_days() + 1;

            let action = ProposalAction::CreateAwayPeriod {
                label: label.clone(),
                start_date,
                end_date,
            };
            let summary = args
                .summary
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| {
                    format!(
                        "{days_count} day(s) away ({start_date} to {end_date}); pauses {paused_while_away} routine(s)."
                    )
                });
            let preview = json!({
                "label": label,
                "startDate": start_date,
                "endDate": end_date,
                "days": days_count,
                "pausedTaskCount": paused_while_away,
            });

            record_or_apply_proposal(
                self,
                session_id,
                actor_user_id,
                autonomy,
                "create_away_period",
                format!("Add away period: {label}"),
                summary,
                action,
                Some(preview),
            )
            .await
        })
    }

    fn propose_rule(
        &self,
        session_id: String,
        actor_user_id: String,
        autonomy: AgentAutonomy,
        args: ProposeRuleArgs,
    ) -> BoxFuture<'_, Result<AgentProposalRecord>> {
        Box::pin(async move {
            let name = args.name.trim().to_string();
            validate_non_empty("name", &name).map_err(app_to_anyhow)?;

            let mode = match args
                .mode
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                None | Some("enabled") => RuleMode::Enabled,
                Some("shadow") => RuleMode::Shadow,
                Some("disabled") => RuleMode::Disabled,
                Some(other) => {
                    bail!("invalid rule mode `{other}` (expected enabled, shadow, or disabled)")
                }
            };

            let source_check = args.source.clone();
            tokio::task::spawn_blocking(move || validate_script(&source_check))
                .await
                .map_err(|e| anyhow!("rule validation panicked: {e}"))?
                .map_err(|e| anyhow!("Starlark syntax error: {e}"))?;

            let trigger_kind = match args.simulate_trigger_kind.as_deref().map(str::trim) {
                None | Some("") => None,
                Some("completed") => Some(SimulateTriggerKind::Completed),
                Some("skipped") => Some(SimulateTriggerKind::Skipped),
                Some("overdue") => Some(SimulateTriggerKind::Overdue),
                Some("day_tick") => Some(SimulateTriggerKind::DayTick),
                Some(other) => bail!("invalid simulate_trigger_kind `{other}`"),
            };
            let trigger_slug = match args.simulate_trigger_task.as_deref().map(str::trim) {
                Some(t) if !t.is_empty() => Some(resolve_task_fuzzy(self, t).await?.slug),
                _ => None,
            };

            let (_, tz) = self.household_with_tz().await.map_err(app_to_anyhow)?;
            let ctx = build_eval_context(&self.store, Utc::now(), tz)
                .await
                .map_err(app_to_anyhow)?;
            let sim_source = args.source.clone();
            let sim = tokio::task::spawn_blocking(move || {
                simulate_script(
                    &sim_source,
                    &ctx,
                    60,
                    trigger_slug.as_deref(),
                    trigger_kind,
                    tz,
                )
            })
            .await
            .map_err(|e| anyhow!("simulation task panicked: {e}"))?;

            if !sim.valid {
                bail!(
                    "60-day rule simulation failed: {}",
                    sim.error.as_deref().unwrap_or("unknown error")
                );
            }

            let existing_rule = if let Some(ref raw_id) = args.rule_id {
                let trimmed = raw_id.trim();
                if trimmed.is_empty() {
                    None
                } else {
                    Some(resolve_rule(self, trimmed).await?)
                }
            } else {
                None
            };

            let sim_actions: Vec<Value> = sim
                .timeline
                .iter()
                .take(15)
                .map(|a| {
                    json!({
                        "date": a.date,
                        "hook": a.hook,
                        "actionKind": a.action_kind,
                        "targetTask": a.target_task,
                        "detail": a.detail,
                    })
                })
                .collect();
            let sim_summary = if sim.timeline.is_empty() {
                "Simulated 60 days: valid Starlark, 0 actions fired in window.".to_string()
            } else {
                format!(
                    "Simulated 60 days: valid Starlark, {} action(s) projected.",
                    sim.timeline.len()
                )
            };

            let summary = args.summary.trim().to_string();
            let (kind, proposal_title, action, previous_source) = match existing_rule {
                Some(rule) => (
                    "update_rule",
                    format!("Update rule: {}", rule.name),
                    ProposalAction::UpdateRule {
                        rule_id: rule.id.clone(),
                        rule_name: name,
                        description: args.description,
                        mode: Some(mode),
                        source: Some(args.source.clone()),
                        summary: summary.clone(),
                    },
                    Some(rule.source),
                ),
                None => (
                    "create_rule",
                    format!("Create rule: {name}"),
                    ProposalAction::CreateRule {
                        name,
                        description: args.description.unwrap_or_default(),
                        mode,
                        source: args.source.clone(),
                    },
                    None,
                ),
            };

            let preview = json!({
                "mode": mode,
                "source": args.source,
                "previousSource": previous_source,
                "simulationDays": 60,
                "simulationSummary": sim_summary,
                "simulationActionCount": sim.timeline.len(),
                "simulationActions": sim_actions,
            });

            record_or_apply_proposal(
                self,
                session_id,
                actor_user_id,
                autonomy,
                kind,
                proposal_title,
                summary,
                action,
                Some(preview),
            )
            .await
        })
    }
}

/// Executes a validated [`ProposalAction`] against the live household store.
pub async fn apply_proposal_action(
    state: &AppState,
    actor_user_id: &str,
    action: &ProposalAction,
) -> AppResult<String> {
    match action {
        ProposalAction::CreateTask {
            title,
            notes,
            area_id,
            ownership,
            schedule,
            modifiers,
            paused,
        } => {
            validate_non_empty("title", title)?;
            validate_schedule(schedule)?;
            validate_modifiers(modifiers)?;
            validate_ownership(ownership)?;
            let task = state
                .store
                .create_task(NewTask {
                    slug: None,
                    title: title.trim().to_string(),
                    notes: notes.clone(),
                    area_id: area_id.clone(),
                    ownership: ownership.clone(),
                    schedule: schedule.clone(),
                    modifiers: modifiers.clone(),
                    paused: *paused,
                    due_override_at: None,
                })
                .await?;
            state
                .store
                .append_task_event(NewTaskEvent {
                    task_id: task.id.clone(),
                    task_title: task.title.clone(),
                    kind: TaskEventKind::Created,
                    actor_user_id: Some(actor_user_id.to_string()),
                    occurred_at: task.created_at,
                    for_occurrence_date: None,
                    note: None,
                })
                .await?;
            Ok(format!("Created task '{}' ({})", task.title, task.slug))
        }
        ProposalAction::BulkUpdateTasks { patches } => {
            if patches.is_empty() {
                return Err(AppError::bad_request(
                    "invalid_proposal",
                    "Proposal contains no task updates",
                ));
            }
            // Validate every patch up front before mutating any task.
            for patch in patches {
                if let Some(ref title) = patch.title {
                    validate_non_empty("title", title)?;
                }
                if let Some(ref sched) = patch.schedule {
                    validate_schedule(sched)?;
                }
                if let Some(ref mods) = patch.modifiers {
                    validate_modifiers(mods)?;
                }
                if let Some(ref own) = patch.ownership {
                    validate_ownership(own)?;
                }
                if state.store.get_task(&patch.task_id).await?.is_none() {
                    return Err(AppError::not_found(format!("task {}", patch.task_id)));
                }
            }
            let mut updated_titles = Vec::with_capacity(patches.len());
            for patch in patches {
                let updated = state
                    .store
                    .update_task(
                        &patch.task_id,
                        UpdateTask {
                            slug: None,
                            title: patch.title.clone(),
                            notes: patch.notes.clone(),
                            area_id: patch.area_id.clone(),
                            ownership: patch.ownership.clone(),
                            schedule: patch.schedule.clone(),
                            modifiers: patch.modifiers.clone(),
                            paused: patch.paused,
                            snoozed_until: None,
                            due_override_at: None,
                            archived_at: None,
                        },
                    )
                    .await?;
                updated_titles.push(updated.title);
            }
            Ok(format!(
                "Updated {} task(s): {}",
                updated_titles.len(),
                updated_titles.join(", ")
            ))
        }
        ProposalAction::CreateAwayPeriod {
            label,
            start_date,
            end_date,
        } => {
            validate_non_empty("label", label)?;
            validate_away_dates(*start_date, *end_date)?;
            let period = state
                .store
                .create_away_period(label.trim(), *start_date, *end_date)
                .await?;
            Ok(format!(
                "Added away period '{}' ({} to {})",
                period.label, period.start_date, period.end_date
            ))
        }
        ProposalAction::CreateRule {
            name,
            description,
            mode,
            source,
        } => {
            validate_non_empty("name", name)?;
            let source_to_check = source.clone();
            tokio::task::spawn_blocking(move || validate_script(&source_to_check))
                .await
                .map_err(|e| AppError::internal(format!("Rule validation task failed: {e}")))??;

            let (rule, _) = state
                .store
                .create_rule(NewRuleScript {
                    slug: None,
                    name: name.trim().to_string(),
                    description: description.clone(),
                    mode: *mode,
                    source: source.clone(),
                    summary: "Created via AI Steward".to_string(),
                    author_user_id: Some(actor_user_id.to_string()),
                })
                .await?;
            Ok(format!("Created rule '{}' ({:?})", rule.name, rule.mode))
        }
        ProposalAction::UpdateRule {
            rule_id,
            rule_name,
            description,
            mode,
            source,
            summary,
        } => {
            validate_non_empty("name", rule_name)?;
            if let Some(src) = source {
                let source_to_check = src.clone();
                tokio::task::spawn_blocking(move || validate_script(&source_to_check))
                    .await
                    .map_err(|e| {
                        AppError::internal(format!("Rule validation task failed: {e}"))
                    })??;
            }
            let (rule, _) = state
                .store
                .update_rule(
                    rule_id,
                    UpdateRuleScript {
                        name: Some(rule_name.trim().to_string()),
                        description: description.clone(),
                        mode: *mode,
                        source: source.clone(),
                        summary: Some(summary.clone()),
                        author_user_id: Some(actor_user_id.to_string()),
                    },
                )
                .await?;
            Ok(format!("Updated rule '{}'", rule.name))
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn record_or_apply_proposal(
    state: &AppState,
    session_id: String,
    actor_user_id: String,
    autonomy: AgentAutonomy,
    kind: &str,
    title: String,
    summary: String,
    action: ProposalAction,
    preview: Option<Value>,
) -> Result<AgentProposalRecord> {
    let action_json = serde_json::to_value(&action)?;
    match autonomy {
        AgentAutonomy::Propose => {
            let record = state
                .store
                .create_agent_proposal(NewAgentProposal {
                    session_id,
                    status: AgentProposalStatus::Pending,
                    kind: kind.to_string(),
                    title,
                    summary,
                    action: action_json,
                    preview,
                    result_summary: None,
                    applied_by_user_id: None,
                })
                .await?;
            Ok(record)
        }
        AgentAutonomy::Direct => {
            let result_summary = apply_proposal_action(state, &actor_user_id, &action)
                .await
                .map_err(app_to_anyhow)?;
            let record = state
                .store
                .create_agent_proposal(NewAgentProposal {
                    session_id,
                    status: AgentProposalStatus::Applied,
                    kind: kind.to_string(),
                    title,
                    summary,
                    action: action_json,
                    preview,
                    result_summary: Some(result_summary),
                    applied_by_user_id: Some(actor_user_id),
                })
                .await?;
            Ok(record)
        }
    }
}

async fn resolve_area_id(state: &AppState, raw: &str) -> Result<String> {
    let needle = raw.trim().to_lowercase();
    let areas = state.store.list_areas().await?;
    if let Some(a) = areas
        .iter()
        .find(|a| a.id == raw || a.slug.to_lowercase() == needle || a.name.to_lowercase() == needle)
    {
        return Ok(a.id.clone());
    }
    bail!("area `{raw}` not found")
}

async fn resolve_task_fuzzy(state: &AppState, raw: &str) -> Result<Task> {
    let needle = raw.trim().to_lowercase();
    let tasks = state.store.list_tasks(true).await?;
    if let Some(t) = tasks.iter().find(|t| {
        t.id == raw || t.slug.to_lowercase() == needle || t.title.to_lowercase() == needle
    }) {
        return Ok(t.clone());
    }
    let partial: Vec<&Task> = tasks
        .iter()
        .filter(|t| {
            t.title.to_lowercase().contains(&needle) || t.slug.to_lowercase().contains(&needle)
        })
        .collect();
    if partial.len() == 1 {
        return Ok(partial[0].clone());
    }
    bail!("task `{raw}` not found")
}

async fn resolve_rule(state: &AppState, raw: &str) -> Result<RuleScript> {
    let needle = raw.trim().to_lowercase();
    let rules = state.store.list_rules().await?;
    if let Some(r) = rules
        .iter()
        .find(|r| r.id == raw || r.slug.to_lowercase() == needle || r.name.to_lowercase() == needle)
    {
        return Ok(r.clone());
    }
    bail!("rule `{raw}` not found")
}

async fn resolve_ownership_json(state: &AppState, raw: Value) -> Result<Ownership> {
    let parsed: Ownership =
        serde_json::from_value(raw).map_err(|e| anyhow!("invalid ownership JSON: {e}"))?;
    let users = state.store.list_users().await?;
    let resolve_user = |token: &str| -> Result<String> {
        let needle = token.trim().to_lowercase();
        users
            .iter()
            .find(|u| {
                u.id == token
                    || u.username.to_lowercase() == needle
                    || u.display_name.to_lowercase() == needle
            })
            .map(|u| u.id.clone())
            .ok_or_else(|| anyhow!("user `{token}` not found"))
    };
    match parsed {
        Ownership::Unassigned => Ok(Ownership::Unassigned),
        Ownership::Fixed { user_id } => Ok(Ownership::Fixed {
            user_id: resolve_user(&user_id)?,
        }),
        Ownership::Rotating {
            user_ids,
            next_index,
        } => {
            let mut resolved = Vec::with_capacity(user_ids.len());
            for uid in &user_ids {
                resolved.push(resolve_user(uid)?);
            }
            Ok(Ownership::Rotating {
                user_ids: resolved,
                next_index,
            })
        }
    }
}

fn app_to_anyhow(err: AppError) -> anyhow::Error {
    anyhow!("{}", err.message)
}
