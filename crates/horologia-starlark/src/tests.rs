use chrono::{NaiveDate, TimeZone, Utc};
use chrono_tz::America::Los_Angeles;
use chrono_tz::UTC;
use horologia_core::model::{
    Area, AwayPeriod, Ownership, Schedule, SimulateTriggerKind, Task, TaskEvent, TaskEventKind,
    TaskModifiers, User,
};

use crate::{
    CascadeGuard, EvalContext, MAX_CASCADE_DEPTH, RuleAction, RuleHook, RuleTriggerEvent,
    StarlarkError, evaluate_hook, simulate_script, validate_script,
};

const VISION_BEDSHEETS_RULE: &str = r#"
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []

    # Prompt putting fresh sheets on 2 hours later, or 9:00 AM next morning
    # if finishing late at night.
    local = event.occurred_at_local
    if local.hour >= 21:
        due = ctx.next_morning(local.date, hour=9, minute=0)
    else:
        due = local.add_hours(2)

    return [
        schedule_task(
            task="put-fresh-sheets-on-bed",
            due_at=due,
            reason="bedsheets washed",
        ),
    ]
"#;

const VISION_ESPRESSO_RULE: &str = r#"
def on_complete(ctx, event):
    if event.task.slug != "clean-espresso-grouphead":
        return []

    count = ctx.completion_count("clean-espresso-grouphead")
    if count > 0 and count % 4 == 0:
        return [
            schedule_task(
                task="descale-espresso-machine",
                due_at=ctx.today(),
                reason="every 4th grouphead clean",
            ),
        ]
    return []
"#;

fn make_task(id: &str, slug: &str, title: &str, area_id: Option<&str>) -> Task {
    let ts = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    Task {
        id: id.to_string(),
        slug: slug.to_string(),
        title: title.to_string(),
        notes: String::new(),
        area_id: area_id.map(ToString::to_string),
        ownership: Ownership::Unassigned,
        schedule: Schedule::Once { due: None },
        modifiers: TaskModifiers::default(),
        paused: false,
        snoozed_until: None,
        due_override_at: None,
        due_override: None,
        ownership_anchor_event_id: None,
        archived_at: None,
        created_at: ts,
        updated_at: ts,
    }
}

fn make_user(id: &str, username: &str, display_name: &str) -> User {
    User {
        id: id.to_string(),
        username: username.to_string(),
        display_name: display_name.to_string(),
        email: None,
        accent_color: "#3b82f6".to_string(),
        is_admin: true,
        disabled: false,
        created_at: Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap(),
    }
}

fn make_area(id: &str, slug: &str, name: &str) -> Area {
    Area {
        id: id.to_string(),
        slug: slug.to_string(),
        name: name.to_string(),
        icon: "utensils".to_string(),
        color: "#10b981".to_string(),
        sort_order: 1,
        created_at: Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap(),
    }
}

#[test]
fn vision_bedsheets_before_9pm_schedules_two_hours_later() {
    // 2026-06-15 15:30 PDT (-07:00) == 2026-06-15 22:30 UTC
    let occurred = Los_Angeles
        .with_ymd_and_hms(2026, 6, 15, 15, 30, 0)
        .unwrap()
        .with_timezone(&Utc);
    let ctx = EvalContext::new(occurred, Los_Angeles);
    let event = RuleTriggerEvent::new(
        SimulateTriggerKind::Completed,
        "task-1",
        "wash-bedsheets",
        "Wash bedsheets",
        Some("user-1".to_string()),
        occurred,
    );

    let hooks = validate_script(VISION_BEDSHEETS_RULE).expect("script must be valid");
    assert_eq!(hooks, vec![RuleHook::OnComplete]);

    let actions = evaluate_hook(
        VISION_BEDSHEETS_RULE,
        RuleHook::OnComplete,
        &ctx,
        Some(&event),
    )
    .unwrap();
    assert_eq!(
        actions,
        vec![RuleAction::ScheduleTask {
            task: "put-fresh-sheets-on-bed".to_string(),
            due_at: "2026-06-15T17:30:00-07:00".to_string(),
            assignee: None,
            reason: "bedsheets washed".to_string(),
        }]
    );
}

#[test]
fn vision_bedsheets_at_2200_schedules_9am_next_morning() {
    // 2026-06-15 22:00 PDT (-07:00)
    let occurred = Los_Angeles
        .with_ymd_and_hms(2026, 6, 15, 22, 0, 0)
        .unwrap()
        .with_timezone(&Utc);
    let ctx = EvalContext::new(occurred, Los_Angeles);
    let event = RuleTriggerEvent::new(
        SimulateTriggerKind::Completed,
        "task-1",
        "wash-bedsheets",
        "Wash bedsheets",
        None,
        occurred,
    );

    let actions = evaluate_hook(
        VISION_BEDSHEETS_RULE,
        RuleHook::OnComplete,
        &ctx,
        Some(&event),
    )
    .unwrap();
    assert_eq!(
        actions,
        vec![RuleAction::ScheduleTask {
            task: "put-fresh-sheets-on-bed".to_string(),
            due_at: "2026-06-16T09:00:00-07:00".to_string(),
            assignee: None,
            reason: "bedsheets washed".to_string(),
        }]
    );
}

#[test]
fn vision_espresso_3rd_noop_and_4th_schedules_descale() {
    let now = Los_Angeles
        .with_ymd_and_hms(2026, 6, 15, 10, 0, 0)
        .unwrap()
        .with_timezone(&Utc);
    let task = make_task(
        "t-esp",
        "clean-espresso-grouphead",
        "Clean espresso grouphead",
        Some("area-kitchen"),
    );
    let event = RuleTriggerEvent::from_task(SimulateTriggerKind::Completed, &task, None, now);

    // 3rd clean -> no-op
    let ctx_3 = EvalContext::new(now, Los_Angeles)
        .with_tasks(vec![task.clone()])
        .with_completion_count("clean-espresso-grouphead", 3);
    let actions_3 = evaluate_hook(
        VISION_ESPRESSO_RULE,
        RuleHook::OnComplete,
        &ctx_3,
        Some(&event),
    )
    .unwrap();
    assert!(actions_3.is_empty());

    // 4th clean -> schedules descale today
    let events: Vec<TaskEvent> = (0..4)
        .map(|i| TaskEvent {
            id: format!("ev-{i}"),
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Completed,
            actor_user_id: None,
            occurred_at: now,
            for_occurrence_date: None,
            note: None,
            undone_at: None,
        })
        .chain(std::iter::once(TaskEvent {
            id: "ev-undone".to_string(),
            task_id: task.id.clone(),
            task_title: task.title.clone(),
            kind: TaskEventKind::Completed,
            actor_user_id: None,
            occurred_at: now,
            for_occurrence_date: None,
            note: None,
            undone_at: Some(now),
        }))
        .collect();
    let ctx_4 = EvalContext::from_events(
        vec![task],
        vec![],
        vec![],
        vec![],
        &events,
        now,
        Los_Angeles,
    );
    let actions_4 = evaluate_hook(
        VISION_ESPRESSO_RULE,
        RuleHook::OnComplete,
        &ctx_4,
        Some(&event),
    )
    .unwrap();
    assert_eq!(
        actions_4,
        vec![RuleAction::ScheduleTask {
            task: "descale-espresso-machine".to_string(),
            due_at: "2026-06-15".to_string(),
            assignee: None,
            reason: "every 4th grouphead clean".to_string(),
        }]
    );
}

#[test]
fn hooks_on_skip_on_overdue_on_day_tick_and_is_away() {
    let script = r#"
def on_skip(ctx, event):
    next_day = ctx.add_days(event.occurred_at_local.date, 2)
    return [
        snooze_task(
            task=event.task.slug,
            until=next_day,
            reason="skipped " + event.task.title,
        ),
    ]

def on_overdue(ctx, event):
    partner = ctx.user("alex")
    if partner == None:
        return []
    return [
        reassign_task(
            task=event.task.slug,
            user=partner["id"],
            reason="overdue handoff",
        ),
    ]

def on_day_tick(ctx, date):
    if ctx.is_away(date):
        return []
    kitchen = ctx.area("kitchen")
    t = ctx.task("water-plants")
    if t != None and not t["paused"]:
        return [
            spawn_task(
                title="Check plants " + date,
                area=kitchen["id"] if kitchen != None else None,
                due_at=date,
                assignee="u-alex",
                notes="daily tick at " + ctx.now(),
            ),
        ]
    return []
"#;

    let hooks = validate_script(script).unwrap();
    assert_eq!(
        hooks,
        vec![RuleHook::OnSkip, RuleHook::OnOverdue, RuleHook::OnDayTick]
    );

    let now_active = Utc.with_ymd_and_hms(2026, 7, 10, 16, 0, 0).unwrap();
    let now_away = Utc.with_ymd_and_hms(2026, 7, 15, 16, 0, 0).unwrap();
    let task = make_task(
        "t-plants",
        "water-plants",
        "Water plants",
        Some("a-kitchen"),
    );
    let user = make_user("u-alex", "alex", "Alex");
    let area = make_area("a-kitchen", "kitchen", "Kitchen");
    let away = AwayPeriod {
        id: "away-1".to_string(),
        label: "Summer trip".to_string(),
        start_date: NaiveDate::from_ymd_opt(2026, 7, 14).unwrap(),
        end_date: NaiveDate::from_ymd_opt(2026, 7, 18).unwrap(),
        created_at: now_active,
    };

    let ctx_active = EvalContext::new(now_active, Los_Angeles)
        .with_tasks(vec![task.clone()])
        .with_users(vec![user])
        .with_areas(vec![area])
        .with_away_periods(vec![away]);

    // on_skip
    let skip_event =
        RuleTriggerEvent::from_task(SimulateTriggerKind::Skipped, &task, None, now_active);
    let skip_actions =
        evaluate_hook(script, RuleHook::OnSkip, &ctx_active, Some(&skip_event)).unwrap();
    assert_eq!(
        skip_actions,
        vec![RuleAction::SnoozeTask {
            task: "water-plants".to_string(),
            until: "2026-07-12".to_string(),
            reason: "skipped Water plants".to_string(),
        }]
    );

    // on_overdue
    let overdue_event =
        RuleTriggerEvent::from_task(SimulateTriggerKind::Overdue, &task, None, now_active);
    let overdue_actions = evaluate_hook(
        script,
        RuleHook::OnOverdue,
        &ctx_active,
        Some(&overdue_event),
    )
    .unwrap();
    assert_eq!(
        overdue_actions,
        vec![RuleAction::ReassignTask {
            task: "water-plants".to_string(),
            user: "u-alex".to_string(),
            reason: "overdue handoff".to_string(),
        }]
    );

    // on_day_tick when NOT away
    let tick_active = evaluate_hook(script, RuleHook::OnDayTick, &ctx_active, None).unwrap();
    assert_eq!(tick_active.len(), 1);
    assert!(matches!(
        &tick_active[0],
        RuleAction::SpawnTask {
            title,
            area: Some(a),
            due_at: Some(d),
            assignee: Some(u),
            ..
        } if title == "Check plants 2026-07-10" && a == "a-kitchen" && d == "2026-07-10" && u == "u-alex"
    ));

    // on_day_tick when away
    let ctx_away = ctx_active.with_now(now_away);
    let tick_away = evaluate_hook(script, RuleHook::OnDayTick, &ctx_away, None).unwrap();
    assert!(tick_away.is_empty());
}

#[test]
fn ctx_default_is_away_and_add_hours_and_read_only_snapshot() {
    let script = r#"
def on_day_tick(ctx, date):
    # Mutating the returned dict must not mutate the underlying snapshot
    t = ctx.task("chore-a")
    t["paused"] = True
    t2 = ctx.task("chore-a")
    if t2["paused"]:
        fail("snapshot was mutated!")

    if ctx.is_away():
        return []

    later = ctx.add_hours(ctx.now(), 3)
    return [schedule_task(task="chore-a", due_at=later, reason="shifted")]
"#;

    let now = Utc.with_ymd_and_hms(2026, 6, 1, 10, 0, 0).unwrap();
    let ctx =
        EvalContext::new(now, UTC).with_tasks(vec![make_task("1", "chore-a", "Chore A", None)]);
    let actions = evaluate_hook(script, RuleHook::OnDayTick, &ctx, None).unwrap();
    assert_eq!(
        actions,
        vec![RuleAction::ScheduleTask {
            task: "chore-a".to_string(),
            due_at: "2026-06-01T13:00:00+00:00".to_string(),
            assignee: None,
            reason: "shifted".to_string(),
        }]
    );
}

#[test]
fn syntax_and_runtime_errors_return_structured_errors_without_panics() {
    let now = Utc.with_ymd_and_hms(2026, 6, 1, 10, 0, 0).unwrap();
    let ctx = EvalContext::new(now, UTC);

    // Syntax error
    let err = validate_script("def on_complete(ctx, event:\n    return []").unwrap_err();
    assert!(matches!(err, StarlarkError::Syntax(_)));

    // Disallowed load statement
    let err = validate_script("load('other.star', 'foo')\ndef on_day_tick(ctx, d): return []")
        .unwrap_err();
    assert!(matches!(err, StarlarkError::Syntax(_)));

    // Runtime error (division by zero)
    let div_zero = "def on_day_tick(ctx, d):\n    x = 1 // 0\n    return []";
    let err = evaluate_hook(div_zero, RuleHook::OnDayTick, &ctx, None).unwrap_err();
    assert!(matches!(err, StarlarkError::Runtime(_)));

    // Tick limit prevents runaway loops
    let runaway = r#"
def on_day_tick(ctx, d):
    total = 0
    for i in range(100000):
        for j in range(100000):
            total += i + j
    return []
"#;
    let err = evaluate_hook(runaway, RuleHook::OnDayTick, &ctx, None).unwrap_err();
    assert!(matches!(err, StarlarkError::Runtime(_)));

    // Invalid return value
    let bad_ret = "def on_day_tick(ctx, d):\n    return 42";
    let err = evaluate_hook(bad_ret, RuleHook::OnDayTick, &ctx, None).unwrap_err();
    assert!(matches!(err, StarlarkError::InvalidReturn(_)));

    // Missing event for event hook
    let err = evaluate_hook(VISION_BEDSHEETS_RULE, RuleHook::OnComplete, &ctx, None).unwrap_err();
    assert_eq!(err, StarlarkError::MissingEvent(RuleHook::OnComplete));

    // Undefined hook returns empty vec cleanly
    let ok = evaluate_hook(VISION_BEDSHEETS_RULE, RuleHook::OnDayTick, &ctx, None).unwrap();
    assert!(ok.is_empty());
}

#[test]
fn cascade_guard_enforces_max_depth_and_cycle_detection_and_idempotency() {
    assert_eq!(MAX_CASCADE_DEPTH, 4);

    // Depth cap of 4
    let mut guard = CascadeGuard::new();
    for i in 0..4 {
        guard
            .enter("rule-1", format!("task-{i}"), RuleHook::OnComplete)
            .expect("within depth 4");
    }
    assert_eq!(guard.depth(), 4);
    let err = guard
        .enter("rule-1", "task-4", RuleHook::OnComplete)
        .unwrap_err();
    assert_eq!(err, StarlarkError::CascadeLimitExceeded { max_depth: 4 });

    // Cycle detection
    let mut cycle_guard = CascadeGuard::new();
    cycle_guard
        .enter("rule-1", "task-a", RuleHook::OnComplete)
        .unwrap();
    cycle_guard
        .enter("rule-1", "task-b", RuleHook::OnComplete)
        .unwrap();
    let err = cycle_guard
        .enter("rule-1", "task-a", RuleHook::OnComplete)
        .unwrap_err();
    assert_eq!(
        err,
        StarlarkError::CycleDetected {
            rule_id: "rule-1".to_string(),
            task_slug: "task-a".to_string(),
            hook: RuleHook::OnComplete,
        }
    );

    // Deterministic idempotency keys
    let action = RuleAction::CompleteTask {
        task: "task-b".to_string(),
        reason: "chained".to_string(),
    };
    let k1 = CascadeGuard::idempotency_key("rule-1", RuleHook::OnComplete, "evt-123", &action);
    let k2 = CascadeGuard::idempotency_key("rule-1", RuleHook::OnComplete, "evt-123", &action);
    let k3 = CascadeGuard::idempotency_key("rule-1", RuleHook::OnComplete, "evt-124", &action);
    assert_eq!(k1, k2);
    assert_ne!(k1, k3);
}

#[test]
fn simulate_stops_infinite_cascade_and_cycles_cleanly() {
    let now = Utc.with_ymd_and_hms(2026, 6, 1, 12, 0, 0).unwrap();
    let ctx = EvalContext::new(now, UTC);

    // Infinite chain: step-0 -> step-1 -> step-2 -> step-3 -> step-4 -> ...
    let chain_script = r#"
def on_complete(ctx, event):
    idx = int(event.task.slug.split("-")[1])
    return [complete_task(task="step-" + str(idx + 1), reason="chain")]
"#;
    let res = simulate_script(
        chain_script,
        &ctx,
        1,
        Some("step-0"),
        Some(SimulateTriggerKind::Completed),
        UTC,
    );
    assert!(res.valid, "chain simulation must succeed: {:?}", res.error);
    // Depth 1 (step-0 -> step-1), Depth 2 (step-1 -> step-2), Depth 3 (step-2 -> step-3),
    // Depth 4 (step-3 -> step-4), Depth 5 blocked!
    assert_eq!(res.timeline.len(), MAX_CASCADE_DEPTH);
    let targets: Vec<&str> = res
        .timeline
        .iter()
        .map(|a| a.target_task.as_str())
        .collect();
    assert_eq!(targets, vec!["step-1", "step-2", "step-3", "step-4"]);

    // 2-node cycle: ping <-> pong
    let cycle_script = r#"
def on_complete(ctx, event):
    if event.task.slug == "ping":
        return [complete_task(task="pong", reason="ping->pong")]
    if event.task.slug == "pong":
        return [complete_task(task="ping", reason="pong->ping")]
    return []
"#;
    let res = simulate_script(
        cycle_script,
        &ctx,
        1,
        Some("ping"),
        Some(SimulateTriggerKind::Completed),
        UTC,
    );
    assert!(res.valid, "cycle simulation must succeed: {:?}", res.error);
    let targets: Vec<&str> = res
        .timeline
        .iter()
        .map(|a| a.target_task.as_str())
        .collect();
    assert_eq!(targets, vec!["pong", "ping"]);
}

#[test]
fn simulate_multi_day_timeline_with_away_period_and_invalid_script() {
    let script = r#"
def on_complete(ctx, event):
    if event.task.slug == "wash-bedsheets":
        return [schedule_task(task="put-fresh-sheets-on-bed", due_at=event.occurred_at_local.add_hours(2), reason="fresh")]
    return []

def on_day_tick(ctx, date):
    if ctx.is_away(date):
        return []
    # Trigger on 1st and 5th of the month
    if date.endswith("-01") or date.endswith("-05") or date.endswith("-08"):
        return [spawn_task(title="Check mail", due_at=date, notes="scheduled check")]
    return []
"#;

    let start = Los_Angeles
        .with_ymd_and_hms(2026, 6, 1, 14, 0, 0)
        .unwrap()
        .with_timezone(&Utc);
    let away = AwayPeriod {
        id: "away-1".to_string(),
        label: "Weekend".to_string(),
        start_date: NaiveDate::from_ymd_opt(2026, 6, 4).unwrap(),
        end_date: NaiveDate::from_ymd_opt(2026, 6, 6).unwrap(),
        created_at: start,
    };
    let snapshot = EvalContext::new(start, Los_Angeles).with_away_periods(vec![away]);

    let res = simulate_script(
        script,
        &snapshot,
        10,
        Some("wash-bedsheets"),
        Some(SimulateTriggerKind::Completed),
        Los_Angeles,
    );
    assert!(res.valid);
    assert!(res.error.is_none());
    // Expected:
    // Day 0 (Jun 1): on_complete -> schedule_task put-fresh-sheets-on-bed
    // Day 0 (Jun 1): on_day_tick -> spawn_task Check mail
    // Day 4 (Jun 5): away -> skipped!
    // Day 7 (Jun 8): on_day_tick -> spawn_task Check mail
    assert_eq!(res.timeline.len(), 3);
    assert_eq!(res.timeline[0].day_offset, 0);
    assert_eq!(res.timeline[0].hook, "on_complete");
    assert_eq!(res.timeline[0].action_kind, "schedule_task");
    assert_eq!(res.timeline[1].day_offset, 0);
    assert_eq!(res.timeline[1].hook, "on_day_tick");
    assert_eq!(
        res.timeline[1].date,
        NaiveDate::from_ymd_opt(2026, 6, 1).unwrap()
    );
    assert_eq!(res.timeline[2].day_offset, 7);
    assert_eq!(res.timeline[2].hook, "on_day_tick");
    assert_eq!(
        res.timeline[2].date,
        NaiveDate::from_ymd_opt(2026, 6, 8).unwrap()
    );

    // Invalid script returns valid = false, error = Some, empty timeline
    let bad = simulate_script("def broken(", &snapshot, 10, None, None, Los_Angeles);
    assert!(!bad.valid);
    assert!(bad.error.is_some());
    assert!(bad.timeline.is_empty());
}

#[test]
fn rule_action_serde_tag_format() {
    let action = RuleAction::ScheduleTask {
        task: "descale-espresso-machine".to_string(),
        due_at: "2026-06-15".to_string(),
        assignee: Some("u-1".to_string()),
        reason: "every 4th".to_string(),
    };
    let json = serde_json::to_value(&action).unwrap();
    assert_eq!(json["action"], "schedule_task");
    assert_eq!(json["task"], "descale-espresso-machine");
    let roundtrip: RuleAction = serde_json::from_value(json).unwrap();
    assert_eq!(roundtrip, action);
}

#[test]
fn simulate_initial_completion_increments_completion_count_before_hook() {
    let script = r#"
def on_complete(ctx, event):
    if event.task.slug != "clean-espresso-grouphead":
        return []
    count = ctx.completion_count("clean-espresso-grouphead")
    if count > 0 and count % 4 == 0:
        return [schedule_task(task="descale-espresso-machine", due_at=ctx.today(), reason="every 4th")]
    return []
"#;
    let now = Utc.with_ymd_and_hms(2026, 6, 1, 10, 0, 0).unwrap();
    let snapshot = EvalContext::new(now, UTC)
        .with_tasks(vec![make_task(
            "1",
            "clean-espresso-grouphead",
            "Clean espresso grouphead",
            None,
        )])
        .with_completion_count("clean-espresso-grouphead", 3);

    let res = simulate_script(
        script,
        &snapshot,
        1,
        Some("clean-espresso-grouphead"),
        Some(SimulateTriggerKind::Completed),
        UTC,
    );
    assert!(res.valid);
    assert_eq!(res.timeline.len(), 1);
    assert_eq!(res.timeline[0].action_kind, "schedule_task");
    assert_eq!(res.timeline[0].target_task, "descale-espresso-machine");
}
