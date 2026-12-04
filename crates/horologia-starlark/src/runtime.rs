use std::sync::OnceLock;

use chrono::{DateTime, Duration, LocalResult, NaiveDate, NaiveTime, TimeZone, Timelike, Utc};
use chrono_tz::Tz;
use horologia_core::model::{Area, Task, User};
use starlark::PrintHandler;
use starlark::environment::{FrozenModule, Globals, GlobalsBuilder, LibraryExtension, Module};
use starlark::eval::Evaluator;
use starlark::starlark_module;
use starlark::syntax::{AstModule, Dialect};
use starlark::values::dict::AllocDict;
use starlark::values::list::ListRef;
use starlark::values::none::NoneOr;
use starlark::values::tuple::TupleRef;
use starlark::values::{Heap, OwnedFrozenValue, Value};

use crate::types::{
    EvalContext, RuleAction, RuleHook, RuleTriggerEvent, StarlarkError, validate_date_or_rfc3339,
};

const MAX_TICK_COUNT: u64 = 100_000;
const MAX_HEAP_BYTES: usize = 8 * 1024 * 1024;
const MAX_CALLSTACK_SIZE: usize = 32;

struct SilentPrintHandler;

impl PrintHandler for SilentPrintHandler {
    fn println(&self, _text: &str) -> starlark::Result<()> {
        Ok(())
    }
}

static SILENT_PRINT_HANDLER: SilentPrintHandler = SilentPrintHandler;

const HELPER_MODULE_SOURCE: &str = r#"
def make_ctx(
    tasks_by_slug,
    tasks_by_id,
    users_by_username,
    users_by_id,
    areas_by_slug,
    areas_by_id,
    completion_counts,
    away_starts,
    away_ends,
    today_str,
    now_str,
    tz_name,
):
    def task(slug):
        t = tasks_by_slug.get(slug)
        if t == None:
            t = tasks_by_id.get(slug)
        return dict(t) if t != None else None

    def user(username_or_id):
        u = users_by_username.get(username_or_id)
        if u == None:
            u = users_by_id.get(username_or_id)
        return dict(u) if u != None else None

    def area(slug_or_id):
        a = areas_by_slug.get(slug_or_id)
        if a == None:
            a = areas_by_id.get(slug_or_id)
        return dict(a) if a != None else None

    def completion_count(task_slug):
        if task_slug in completion_counts:
            return completion_counts[task_slug]
        t = tasks_by_id.get(task_slug)
        if t != None:
            return completion_counts.get(t["slug"], 0)
        return 0

    def today():
        return today_str

    def now():
        return now_str

    def is_away(date_str = None):
        target = today_str if date_str == None else date_str
        return _rt_is_away(target, away_starts, away_ends)

    def next_morning(date_str, hour = 9, minute = 0):
        return _rt_next_morning(tz_name, date_str, hour, minute)

    def add_hours(rfc3339_str, hours):
        return _rt_add_hours(tz_name, rfc3339_str, hours)

    def add_days(date_str, days):
        return _rt_add_days(date_str, days)

    return struct(
        task = task,
        user = user,
        area = area,
        completion_count = completion_count,
        today = today,
        now = now,
        is_away = is_away,
        next_morning = next_morning,
        add_hours = add_hours,
        add_days = add_days,
    )

def make_event(
    kind,
    task_id,
    task_slug,
    task_title,
    actor_user_id,
    occurred_at_utc,
    local_date,
    local_hour,
    local_minute,
    local_rfc3339,
    tz_name,
):
    def add_hours(hours):
        return _rt_add_hours(tz_name, local_rfc3339, hours)

    return struct(
        kind = kind,
        task = struct(
            id = task_id,
            slug = task_slug,
            title = task_title,
        ),
        actor_user_id = actor_user_id,
        occurred_at = occurred_at_utc,
        occurred_at_local = struct(
            date = local_date,
            hour = local_hour,
            minute = local_minute,
            rfc3339 = local_rfc3339,
            add_hours = add_hours,
        ),
    )
"#;

pub(crate) fn rule_dialect() -> Dialect {
    Dialect {
        enable_load: false,
        enable_load_reexport: false,
        enable_f_strings: true,
        ..Dialect::Standard
    }
}

fn opt_str_value<'v>(opt: Option<&str>, heap: Heap<'v>) -> Value<'v> {
    match opt {
        Some(s) => heap.alloc(s),
        None => Value::new_none(),
    }
}

#[starlark_module]
fn action_builder_globals(builder: &mut GlobalsBuilder) {
    fn schedule_task<'v>(
        task: &str,
        due_at: &str,
        #[starlark(default = NoneOr::None)] assignee: NoneOr<String>,
        #[starlark(default = "")] reason: &str,
        heap: Heap<'v>,
    ) -> starlark::Result<Value<'v>> {
        if task.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "schedule_task: `task` must not be empty".to_string(),
            )));
        }
        validate_date_or_rfc3339("due_at", due_at).map_err(starlark::Error::new_value)?;
        let dict = AllocDict([
            ("action", heap.alloc("schedule_task")),
            ("task", heap.alloc(task)),
            ("due_at", heap.alloc(due_at)),
            (
                "assignee",
                opt_str_value(assignee.into_option().as_deref(), heap),
            ),
            ("reason", heap.alloc(reason)),
        ]);
        Ok(heap.alloc(dict))
    }

    fn spawn_task<'v>(
        title: &str,
        #[starlark(default = NoneOr::None)] area: NoneOr<String>,
        #[starlark(default = NoneOr::None)] due_at: NoneOr<String>,
        #[starlark(default = NoneOr::None)] assignee: NoneOr<String>,
        #[starlark(default = "")] notes: &str,
        heap: Heap<'v>,
    ) -> starlark::Result<Value<'v>> {
        if title.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "spawn_task: `title` must not be empty".to_string(),
            )));
        }
        let due_opt = due_at.into_option();
        if let Some(ref d) = due_opt {
            validate_date_or_rfc3339("due_at", d).map_err(starlark::Error::new_value)?;
        }
        let dict = AllocDict([
            ("action", heap.alloc("spawn_task")),
            ("title", heap.alloc(title)),
            ("area", opt_str_value(area.into_option().as_deref(), heap)),
            ("due_at", opt_str_value(due_opt.as_deref(), heap)),
            (
                "assignee",
                opt_str_value(assignee.into_option().as_deref(), heap),
            ),
            ("notes", heap.alloc(notes)),
        ]);
        Ok(heap.alloc(dict))
    }

    fn snooze_task<'v>(
        task: &str,
        until: &str,
        #[starlark(default = "")] reason: &str,
        heap: Heap<'v>,
    ) -> starlark::Result<Value<'v>> {
        if task.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "snooze_task: `task` must not be empty".to_string(),
            )));
        }
        validate_date_or_rfc3339("until", until).map_err(starlark::Error::new_value)?;
        let dict = AllocDict([
            ("action", heap.alloc("snooze_task")),
            ("task", heap.alloc(task)),
            ("until", heap.alloc(until)),
            ("reason", heap.alloc(reason)),
        ]);
        Ok(heap.alloc(dict))
    }

    fn reassign_task<'v>(
        task: &str,
        user: &str,
        #[starlark(default = "")] reason: &str,
        heap: Heap<'v>,
    ) -> starlark::Result<Value<'v>> {
        if task.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "reassign_task: `task` must not be empty".to_string(),
            )));
        }
        if user.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "reassign_task: `user` must not be empty".to_string(),
            )));
        }
        let dict = AllocDict([
            ("action", heap.alloc("reassign_task")),
            ("task", heap.alloc(task)),
            ("user", heap.alloc(user)),
            ("reason", heap.alloc(reason)),
        ]);
        Ok(heap.alloc(dict))
    }

    fn complete_task<'v>(
        task: &str,
        #[starlark(default = "")] reason: &str,
        heap: Heap<'v>,
    ) -> starlark::Result<Value<'v>> {
        if task.trim().is_empty() {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                "complete_task: `task` must not be empty".to_string(),
            )));
        }
        let dict = AllocDict([
            ("action", heap.alloc("complete_task")),
            ("task", heap.alloc(task)),
            ("reason", heap.alloc(reason)),
        ]);
        Ok(heap.alloc(dict))
    }
}

#[starlark_module]
fn internal_runtime_helpers(builder: &mut GlobalsBuilder) {
    fn _rt_is_away<'v>(
        date_str: &str,
        away_starts: &'v ListRef<'v>,
        away_ends: &'v ListRef<'v>,
    ) -> starlark::Result<bool> {
        let target = parse_civil_date(date_str)?;
        for (start_v, end_v) in away_starts.iter().zip(away_ends.iter()) {
            let start_s = start_v.unpack_str().ok_or_else(|| {
                starlark::Error::new_value(StarlarkError::InvalidArgument(
                    "away start date must be a string".to_string(),
                ))
            })?;
            let end_s = end_v.unpack_str().ok_or_else(|| {
                starlark::Error::new_value(StarlarkError::InvalidArgument(
                    "away end date must be a string".to_string(),
                ))
            })?;
            let start = parse_civil_date(start_s)?;
            let end = parse_civil_date(end_s)?;
            if target >= start && target <= end {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn _rt_next_morning(
        tz_name: &str,
        date_str: &str,
        hour: i32,
        minute: i32,
    ) -> starlark::Result<String> {
        let tz = parse_tz(tz_name)?;
        let date = parse_civil_date(date_str)?;
        if !(0..=23).contains(&hour) {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                format!("hour must be in 0..=23, got {hour}"),
            )));
        }
        if !(0..=59).contains(&minute) {
            return Err(starlark::Error::new_value(StarlarkError::InvalidArgument(
                format!("minute must be in 0..=59, got {minute}"),
            )));
        }
        let next_day = date.succ_opt().ok_or_else(|| {
            starlark::Error::new_value(StarlarkError::InvalidArgument(format!(
                "date `{date_str}` overflowed"
            )))
        })?;
        let dt = resolve_local_datetime(next_day, hour as u32, minute as u32, 0, tz);
        Ok(dt.to_rfc3339())
    }

    fn _rt_add_hours(tz_name: &str, rfc3339_str: &str, hours: i32) -> starlark::Result<String> {
        let tz = parse_tz(tz_name)?;
        let dt = DateTime::parse_from_rfc3339(rfc3339_str).map_err(|e| {
            starlark::Error::new_value(StarlarkError::InvalidArgument(format!(
                "invalid RFC3339 timestamp `{rfc3339_str}`: {e}"
            )))
        })?;
        let updated =
            (dt.with_timezone(&Utc) + Duration::hours(i64::from(hours))).with_timezone(&tz);
        Ok(updated.to_rfc3339())
    }

    fn _rt_add_days(date_str: &str, days: i32) -> starlark::Result<String> {
        let date = parse_civil_date(date_str)?;
        let updated = date + Duration::days(i64::from(days));
        Ok(updated.format("%Y-%m-%d").to_string())
    }
}

fn parse_civil_date(input: &str) -> starlark::Result<NaiveDate> {
    NaiveDate::parse_from_str(input, "%Y-%m-%d").map_err(|e| {
        starlark::Error::new_value(StarlarkError::InvalidArgument(format!(
            "invalid YYYY-MM-DD date `{input}`: {e}"
        )))
    })
}

fn parse_tz(tz_name: &str) -> starlark::Result<Tz> {
    tz_name.parse::<Tz>().map_err(|e| {
        starlark::Error::new_value(StarlarkError::InvalidArgument(format!(
            "invalid timezone `{tz_name}`: {e}"
        )))
    })
}

/// Resolves a local civil date + wall-clock time in `tz`, handling DST gaps and folds safely.
pub(crate) fn resolve_local_datetime(
    date: NaiveDate,
    hour: u32,
    minute: u32,
    second: u32,
    tz: Tz,
) -> DateTime<Tz> {
    let base_time = NaiveTime::from_hms_opt(hour, minute, second)
        .unwrap_or_else(|| NaiveTime::from_hms_opt(0, 0, 0).expect("midnight is valid"));
    let naive = date.and_time(base_time);
    match tz.from_local_datetime(&naive) {
        LocalResult::Single(dt) => dt,
        LocalResult::Ambiguous(earliest, _) => earliest,
        LocalResult::None => {
            // Spring-forward DST gap: advance minute-by-minute to the first valid local instant.
            for offset_min in 1..=180 {
                let candidate = naive + Duration::minutes(offset_min);
                match tz.from_local_datetime(&candidate) {
                    LocalResult::Single(dt) => return dt,
                    LocalResult::Ambiguous(earliest, _) => return earliest,
                    LocalResult::None => {}
                }
            }
            Utc.from_utc_datetime(&naive).with_timezone(&tz)
        }
    }
}

fn user_globals() -> &'static Globals {
    static GLOBALS: OnceLock<Globals> = OnceLock::new();
    GLOBALS.get_or_init(|| {
        GlobalsBuilder::standard()
            .with(action_builder_globals)
            .build()
    })
}

struct HelperRuntime {
    module: FrozenModule,
    make_ctx: OwnedFrozenValue,
    make_event: OwnedFrozenValue,
}

fn helper_runtime() -> &'static HelperRuntime {
    static HELPER: OnceLock<HelperRuntime> = OnceLock::new();
    HELPER.get_or_init(|| {
        let globals = GlobalsBuilder::extended_by(&[LibraryExtension::StructType])
            .with(internal_runtime_helpers)
            .build();
        let ast = AstModule::parse(
            "horologia_internal.star",
            HELPER_MODULE_SOURCE.to_string(),
            &rule_dialect(),
        )
        .expect("internal Horologia Starlark helper must parse");
        let frozen = Module::with_temp_heap(|module| {
            {
                let mut eval = Evaluator::new(&module);
                eval.set_print_handler(&SILENT_PRINT_HANDLER);
                eval.eval_module(ast, &globals)
                    .expect("internal Horologia Starlark helper must evaluate");
            }
            module
                .freeze()
                .expect("internal Horologia Starlark helper must freeze")
        });
        let make_ctx = frozen
            .get("make_ctx")
            .expect("internal helper must define make_ctx");
        let make_event = frozen
            .get("make_event")
            .expect("internal helper must define make_event");
        HelperRuntime {
            module: frozen,
            make_ctx,
            make_event,
        }
    })
}

fn configure_evaluator(eval: &mut Evaluator<'_, '_, '_>) -> Result<(), StarlarkError> {
    eval.set_print_handler(&SILENT_PRINT_HANDLER);
    eval.set_max_tick_count(MAX_TICK_COUNT)
        .map_err(|e| StarlarkError::Runtime(e.to_string()))?;
    eval.set_max_heap_size(MAX_HEAP_BYTES)
        .map_err(|e| StarlarkError::Runtime(e.to_string()))?;
    eval.set_max_callstack_size(MAX_CALLSTACK_SIZE)
        .map_err(|e| StarlarkError::Runtime(e.to_string()))?;
    Ok(())
}

fn alloc_task_dict<'v>(task: &Task, heap: Heap<'v>) -> Value<'v> {
    heap.alloc(AllocDict([
        ("id", heap.alloc(task.id.as_str())),
        ("slug", heap.alloc(task.slug.as_str())),
        ("title", heap.alloc(task.title.as_str())),
        ("area_id", opt_str_value(task.area_id.as_deref(), heap)),
        ("paused", Value::new_bool(task.paused)),
    ]))
}

fn alloc_user_dict<'v>(user: &User, heap: Heap<'v>) -> Value<'v> {
    heap.alloc(AllocDict([
        ("id", heap.alloc(user.id.as_str())),
        ("username", heap.alloc(user.username.as_str())),
        ("display_name", heap.alloc(user.display_name.as_str())),
        ("accent_color", heap.alloc(user.accent_color.as_str())),
        ("is_admin", Value::new_bool(user.is_admin)),
    ]))
}

fn alloc_area_dict<'v>(area: &Area, heap: Heap<'v>) -> Value<'v> {
    heap.alloc(AllocDict([
        ("id", heap.alloc(area.id.as_str())),
        ("slug", heap.alloc(area.slug.as_str())),
        ("name", heap.alloc(area.name.as_str())),
        ("icon", heap.alloc(area.icon.as_str())),
        ("color", heap.alloc(area.color.as_str())),
        ("sort_order", heap.alloc(area.sort_order)),
    ]))
}

fn build_ctx_value<'v>(
    eval: &mut Evaluator<'v, '_, '_>,
    ctx: &EvalContext,
) -> Result<Value<'v>, StarlarkError> {
    let helper = helper_runtime();
    eval.module()
        .frozen_heap()
        .add_reference(helper.module.frozen_heap());

    let heap = eval.heap();

    let mut tasks_by_slug = Vec::with_capacity(ctx.tasks.len());
    let mut tasks_by_id = Vec::with_capacity(ctx.tasks.len());
    for task in &ctx.tasks {
        let dict = alloc_task_dict(task, heap);
        tasks_by_slug.push((task.slug.as_str(), dict));
        tasks_by_id.push((task.id.as_str(), dict));
    }

    let mut users_by_username = Vec::with_capacity(ctx.users.len());
    let mut users_by_id = Vec::with_capacity(ctx.users.len());
    for user in &ctx.users {
        let dict = alloc_user_dict(user, heap);
        users_by_username.push((user.username.as_str(), dict));
        users_by_id.push((user.id.as_str(), dict));
    }

    let mut areas_by_slug = Vec::with_capacity(ctx.areas.len());
    let mut areas_by_id = Vec::with_capacity(ctx.areas.len());
    for area in &ctx.areas {
        let dict = alloc_area_dict(area, heap);
        areas_by_slug.push((area.slug.as_str(), dict));
        areas_by_id.push((area.id.as_str(), dict));
    }

    let completion_counts: Vec<(&str, Value<'v>)> = ctx
        .completion_counts
        .iter()
        .map(|(k, &v)| (k.as_str(), heap.alloc(v)))
        .collect();

    let away_starts: Vec<String> = ctx
        .away_periods
        .iter()
        .map(|ap| ap.start_date.format("%Y-%m-%d").to_string())
        .collect();
    let away_ends: Vec<String> = ctx
        .away_periods
        .iter()
        .map(|ap| ap.end_date.format("%Y-%m-%d").to_string())
        .collect();

    let now_local = ctx.now.with_timezone(&ctx.tz);
    let today_str = now_local.date_naive().format("%Y-%m-%d").to_string();
    let now_str = now_local.to_rfc3339();
    let tz_name = ctx.tz.name();

    let args = [
        heap.alloc(AllocDict(tasks_by_slug)),
        heap.alloc(AllocDict(tasks_by_id)),
        heap.alloc(AllocDict(users_by_username)),
        heap.alloc(AllocDict(users_by_id)),
        heap.alloc(AllocDict(areas_by_slug)),
        heap.alloc(AllocDict(areas_by_id)),
        heap.alloc(AllocDict(completion_counts)),
        heap.alloc(away_starts),
        heap.alloc(away_ends),
        heap.alloc(today_str),
        heap.alloc(now_str),
        heap.alloc(tz_name),
    ];

    eval.eval_function(helper.make_ctx.value(), &args, &[])
        .map_err(|e| StarlarkError::Runtime(e.to_string()))
}

fn build_event_value<'v>(
    eval: &mut Evaluator<'v, '_, '_>,
    event: &RuleTriggerEvent,
    tz: Tz,
) -> Result<Value<'v>, StarlarkError> {
    let helper = helper_runtime();
    eval.module()
        .frozen_heap()
        .add_reference(helper.module.frozen_heap());

    let heap = eval.heap();
    let local = event.occurred_at.with_timezone(&tz);

    let args = [
        heap.alloc(event.kind_str()),
        heap.alloc(event.task_id.as_str()),
        heap.alloc(event.task_slug.as_str()),
        heap.alloc(event.task_title.as_str()),
        opt_str_value(event.actor_user_id.as_deref(), heap),
        heap.alloc(event.occurred_at.to_rfc3339()),
        heap.alloc(local.date_naive().format("%Y-%m-%d").to_string()),
        heap.alloc(local.hour() as i32),
        heap.alloc(local.minute() as i32),
        heap.alloc(local.to_rfc3339()),
        heap.alloc(tz.name()),
    ];

    eval.eval_function(helper.make_event.value(), &args, &[])
        .map_err(|e| StarlarkError::Runtime(e.to_string()))
}

fn parse_actions(value: Value<'_>) -> Result<Vec<RuleAction>, StarlarkError> {
    if value.is_none() {
        return Ok(Vec::new());
    }

    let items: Vec<Value<'_>> = if let Some(list) = ListRef::from_value(value) {
        list.iter().collect()
    } else if let Some(tuple) = TupleRef::from_value(value) {
        tuple.iter().collect()
    } else {
        return Err(StarlarkError::InvalidReturn(format!(
            "hook must return a list of actions (or None), got `{}`",
            value.get_type()
        )));
    };

    let mut actions = Vec::with_capacity(items.len());
    for item in items {
        let json = item.to_json().map_err(|e| {
            StarlarkError::InvalidReturn(format!("action is not JSON-serializable: {e}"))
        })?;
        let action: RuleAction = serde_json::from_str(&json).map_err(|e| {
            StarlarkError::InvalidReturn(format!("invalid action payload `{json}`: {e}"))
        })?;
        action.validate()?;
        actions.push(action);
    }

    Ok(actions)
}

/// Validates Starlark rule syntax and top-level definitions, returning all discovered hooks.
pub fn validate_script(source: &str) -> Result<Vec<RuleHook>, StarlarkError> {
    let ast = AstModule::parse("rule.star", source.to_owned(), &rule_dialect())
        .map_err(|e| StarlarkError::Syntax(e.to_string()))?;

    Module::with_temp_heap(|module| {
        let mut eval = Evaluator::new(&module);
        configure_evaluator(&mut eval)?;
        eval.eval_module(ast, user_globals())
            .map_err(|e| StarlarkError::Runtime(e.to_string()))?;

        let mut hooks = Vec::new();
        for hook in RuleHook::ALL {
            if let Some(val) = module.get(hook.fn_name()) {
                if val.get_type() != "function" {
                    return Err(StarlarkError::InvalidReturn(format!(
                        "hook `{}` must be a function, got `{}`",
                        hook.fn_name(),
                        val.get_type()
                    )));
                }
                hooks.push(hook);
            }
        }
        Ok(hooks)
    })
}

/// Evaluates a single Starlark rule hook inside a strict sandbox (no IO, no network, bounded ticks/heap).
///
/// If the script does not define `hook`, returns `Ok(vec![])`.
pub fn evaluate_hook(
    source: &str,
    hook: RuleHook,
    ctx: &EvalContext,
    event: Option<&RuleTriggerEvent>,
) -> Result<Vec<RuleAction>, StarlarkError> {
    let ast = AstModule::parse("rule.star", source.to_owned(), &rule_dialect())
        .map_err(|e| StarlarkError::Syntax(e.to_string()))?;

    Module::with_temp_heap(|module| {
        let mut eval = Evaluator::new(&module);
        configure_evaluator(&mut eval)?;
        eval.eval_module(ast, user_globals())
            .map_err(|e| StarlarkError::Runtime(e.to_string()))?;

        let Some(hook_fn) = module.get(hook.fn_name()) else {
            return Ok(Vec::new());
        };
        if hook_fn.get_type() != "function" {
            return Err(StarlarkError::InvalidReturn(format!(
                "hook `{}` must be a function, got `{}`",
                hook.fn_name(),
                hook_fn.get_type()
            )));
        }

        let ctx_val = build_ctx_value(&mut eval, ctx)?;
        let result = match hook {
            RuleHook::OnDayTick => {
                let date_str = ctx
                    .now
                    .with_timezone(&ctx.tz)
                    .date_naive()
                    .format("%Y-%m-%d")
                    .to_string();
                let date_val = eval.heap().alloc(date_str);
                eval.eval_function(hook_fn, &[ctx_val, date_val], &[])
            }
            RuleHook::OnComplete | RuleHook::OnSkip | RuleHook::OnOverdue => {
                let ev = event.ok_or(StarlarkError::MissingEvent(hook))?;
                let ev_val = build_event_value(&mut eval, ev, ctx.tz)?;
                eval.eval_function(hook_fn, &[ctx_val, ev_val], &[])
            }
        }
        .map_err(|e| StarlarkError::Runtime(e.to_string()))?;

        parse_actions(result)
    })
}
