use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use chrono::Utc;
use chrono_tz::Tz;
use clap::{Parser, Subcommand, ValueEnum};
use horologia_core::model::{
    RuleExecutionRecord, RuleSimulateResponse, SimulateTriggerKind, TaskEvent, TaskStatusBucket,
    TaskWithProjection,
};
use horologia_starlark::{EvalContext, RuleHook, simulate_script, validate_script};
use reqwest::header::{AUTHORIZATION, HeaderMap, HeaderValue};
use serde::{Deserialize, Serialize};

#[derive(Debug, Parser)]
#[command(
    name = "horoctl",
    version,
    about = "CLI for Horologia household tasks and Starlark automation rules"
)]
struct Cli {
    /// Horologia server base URL
    #[arg(
        long,
        env = "HOROLOGIA_URL",
        default_value = "http://127.0.0.1:8080",
        global = true
    )]
    url: String,

    /// Personal bearer token for API authentication
    #[arg(long, env = "HOROLOGIA_TOKEN", global = true)]
    token: Option<String>,

    /// Emit machine-readable JSON output
    #[arg(long, global = true)]
    json: bool,

    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Check Horologia server health
    Health,

    /// Manage household tasks
    Tasks {
        #[command(subcommand)]
        command: TasksCommand,
    },

    /// Validate Starlark automation rules offline
    Rules {
        #[command(subcommand)]
        command: RulesCommand,
    },

    /// Simulate a Starlark rule script offline over multiple days
    Simulate {
        /// Path to the .star rule file
        file: PathBuf,

        /// Number of days to simulate (clamped to 1..=365)
        #[arg(long, default_value_t = 30)]
        days: i32,

        /// Optional task slug to trigger on day 0
        #[arg(long)]
        trigger_task: Option<String>,

        /// Optional trigger event kind on day 0
        #[arg(long, value_enum)]
        trigger: Option<TriggerArg>,

        /// IANA timezone used for simulation (e.g. America/Los_Angeles)
        #[arg(long, default_value = "America/Los_Angeles")]
        tz: String,
    },
}

#[derive(Debug, Subcommand)]
enum TasksCommand {
    /// List household tasks
    List {
        /// Filter tasks by area ID
        #[arg(long)]
        area: Option<String>,
    },

    /// Mark a task as completed
    Complete {
        /// Task ID to complete
        id: String,

        /// Optional completion note
        #[arg(long)]
        note: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
enum RulesCommand {
    /// Validate Starlark rule syntax and report defined hooks
    Check {
        /// Path to the .star rule file
        file: PathBuf,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
enum TriggerArg {
    #[value(name = "completed")]
    Completed,
    #[value(name = "skipped")]
    Skipped,
    #[value(name = "overdue")]
    Overdue,
    #[value(name = "day_tick", alias = "day-tick")]
    DayTick,
}

impl From<TriggerArg> for SimulateTriggerKind {
    fn from(arg: TriggerArg) -> Self {
        match arg {
            TriggerArg::Completed => Self::Completed,
            TriggerArg::Skipped => Self::Skipped,
            TriggerArg::Overdue => Self::Overdue,
            TriggerArg::DayTick => Self::DayTick,
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    status: String,
    version: String,
    timezone: String,
}

#[derive(Debug, Deserialize)]
struct ApiErrorResponse {
    error: String,
    code: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompleteTaskRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskActionResponse {
    task: TaskWithProjection,
    event: TaskEvent,
    triggered_rules: Vec<RuleExecutionRecord>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuleCheckOutput {
    file: String,
    valid: bool,
    hooks: Vec<String>,
    error: Option<String>,
}

struct ApiClient {
    base_url: String,
    http: reqwest::Client,
}

impl ApiClient {
    fn new(url: &str, token: Option<&str>) -> Result<Self> {
        let mut headers = HeaderMap::new();
        if let Some(tok) = token {
            let value = HeaderValue::from_str(&format!("Bearer {tok}"))
                .context("invalid bearer token header value")?;
            headers.insert(AUTHORIZATION, value);
        }
        let http = reqwest::Client::builder()
            .default_headers(headers)
            .build()
            .context("failed to build HTTP client")?;
        Ok(Self {
            base_url: url.trim_end_matches('/').to_string(),
            http,
        })
    }

    async fn get_health(&self) -> Result<HealthResponse> {
        let endpoint = format!("{}/api/v1/health", self.base_url);
        let resp = self
            .http
            .get(&endpoint)
            .send()
            .await
            .with_context(|| format!("request to {endpoint} failed"))?;
        decode_response(resp).await
    }

    async fn list_tasks(&self, area: Option<&str>) -> Result<Vec<TaskWithProjection>> {
        let mut endpoint = reqwest::Url::parse(&format!("{}/api/v1/tasks", self.base_url))
            .context("invalid server URL")?;
        if let Some(area_id) = area {
            endpoint.query_pairs_mut().append_pair("areaId", area_id);
        }
        let resp = self
            .http
            .get(endpoint.clone())
            .send()
            .await
            .with_context(|| format!("request to {endpoint} failed"))?;
        decode_response(resp).await
    }

    async fn complete_task(&self, id: &str, note: Option<String>) -> Result<TaskActionResponse> {
        let mut endpoint = reqwest::Url::parse(&format!("{}/api/v1/tasks", self.base_url))
            .context("invalid server URL")?;
        endpoint
            .path_segments_mut()
            .map_err(|()| anyhow::anyhow!("server URL cannot be a base"))?
            .push(id)
            .push("complete");
        let resp = self
            .http
            .post(endpoint.clone())
            .json(&CompleteTaskRequest { note })
            .send()
            .await
            .with_context(|| format!("request to {endpoint} failed"))?;
        decode_response(resp).await
    }
}

async fn decode_response<T: for<'de> Deserialize<'de>>(resp: reqwest::Response) -> Result<T> {
    let status = resp.status();
    let body = resp
        .text()
        .await
        .context("failed to read HTTP response body")?;
    if !status.is_success() {
        if let Ok(api_err) = serde_json::from_str::<ApiErrorResponse>(&body) {
            bail!(
                "API error ({} {}): {}",
                status.as_u16(),
                api_err.code,
                api_err.error
            );
        }
        bail!("HTTP error {}: {}", status.as_u16(), body.trim());
    }
    serde_json::from_str(&body).context("failed to decode JSON response")
}

fn format_bucket(bucket: TaskStatusBucket) -> &'static str {
    match bucket {
        TaskStatusBucket::Overdue => "overdue",
        TaskStatusBucket::DueToday => "due_today",
        TaskStatusBucket::Upcoming => "upcoming",
        TaskStatusBucket::Anytime => "anytime",
        TaskStatusBucket::Scheduled => "scheduled",
        TaskStatusBucket::Fresh => "fresh",
        TaskStatusBucket::Snoozed => "snoozed",
        TaskStatusBucket::Paused => "paused",
        TaskStatusBucket::DormantSeason => "dormant_season",
        TaskStatusBucket::PausedAway => "paused_away",
        TaskStatusBucket::Completed => "completed",
    }
}

fn format_table(headers: &[&str], rows: &[Vec<String>]) -> String {
    let mut widths: Vec<usize> = headers.iter().map(|h| h.len()).collect();
    for row in rows {
        for (idx, cell) in row.iter().enumerate() {
            if let Some(w) = widths.get_mut(idx) {
                *w = (*w).max(cell.len());
            }
        }
    }

    let mut out = String::new();
    let format_line = |cells: &[String], widths: &[usize]| -> String {
        cells
            .iter()
            .enumerate()
            .map(|(i, cell)| {
                if i + 1 == cells.len() {
                    cell.clone()
                } else {
                    format!("{cell:<width$}", width = widths[i])
                }
            })
            .collect::<Vec<_>>()
            .join("  ")
    };

    let header_cells: Vec<String> = headers.iter().map(|h| (*h).to_string()).collect();
    out.push_str(&format_line(&header_cells, &widths));
    out.push('\n');

    let sep_cells: Vec<String> = widths.iter().map(|&w| "-".repeat(w)).collect();
    out.push_str(&format_line(&sep_cells, &widths));
    for row in rows {
        out.push('\n');
        out.push_str(&format_line(row, &widths));
    }
    out
}

fn format_tasks_table(tasks: &[TaskWithProjection]) -> String {
    if tasks.is_empty() {
        return "No tasks found.".to_string();
    }
    let rows: Vec<Vec<String>> = tasks
        .iter()
        .map(|item| {
            let due = item
                .projection
                .next_due_date
                .map(|d| d.format("%Y-%m-%d").to_string())
                .unwrap_or_else(|| "-".to_string());
            let dueness = item
                .projection
                .dueness
                .map(|d| format!("{d:.2}"))
                .unwrap_or_else(|| "-".to_string());
            vec![
                item.task.id.clone(),
                item.task.slug.clone(),
                item.task.title.clone(),
                format_bucket(item.projection.bucket).to_string(),
                due,
                dueness,
            ]
        })
        .collect();
    format_table(&["ID", "SLUG", "TITLE", "STATUS", "DUE", "DUENESS"], &rows)
}

fn format_simulation_table(res: &RuleSimulateResponse, days: i32) -> String {
    if res.timeline.is_empty() {
        return format!("No rule actions triggered over {days} day(s).");
    }
    let rows: Vec<Vec<String>> = res
        .timeline
        .iter()
        .map(|item| {
            vec![
                format!("+{}", item.day_offset),
                item.date.format("%Y-%m-%d").to_string(),
                item.hook.clone(),
                item.action_kind.clone(),
                item.target_task.clone(),
                item.detail.clone(),
            ]
        })
        .collect();
    format_table(
        &["DAY", "DATE", "HOOK", "ACTION", "TARGET", "DETAIL"],
        &rows,
    )
}

fn check_rule_source(file_label: &str, source: &str) -> RuleCheckOutput {
    match validate_script(source) {
        Ok(hooks) => RuleCheckOutput {
            file: file_label.to_string(),
            valid: true,
            hooks: hooks
                .into_iter()
                .map(|h: RuleHook| h.fn_name().to_string())
                .collect(),
            error: None,
        },
        Err(err) => RuleCheckOutput {
            file: file_label.to_string(),
            valid: false,
            hooks: Vec::new(),
            error: Some(err.to_string()),
        },
    }
}

fn run_offline_simulation(
    source: &str,
    days: i32,
    trigger_task: Option<&str>,
    trigger: Option<TriggerArg>,
    tz_str: &str,
) -> Result<RuleSimulateResponse> {
    let tz: Tz = tz_str
        .parse()
        .map_err(|_| anyhow::anyhow!("invalid IANA timezone `{tz_str}`"))?;
    let snapshot = EvalContext::new(Utc::now(), tz);
    Ok(simulate_script(
        source,
        &snapshot,
        days,
        trigger_task,
        trigger.map(Into::into),
        tz,
    ))
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Command::Health => {
            let client = ApiClient::new(&cli.url, cli.token.as_deref())?;
            let health = client.get_health().await?;
            if cli.json {
                println!("{}", serde_json::to_string_pretty(&health)?);
            } else {
                println!(
                    "status={} version={} timezone={}",
                    health.status, health.version, health.timezone
                );
            }
        }
        Command::Tasks { command } => {
            let client = ApiClient::new(&cli.url, cli.token.as_deref())?;
            match command {
                TasksCommand::List { area } => {
                    let tasks = client.list_tasks(area.as_deref()).await?;
                    if cli.json {
                        println!("{}", serde_json::to_string_pretty(&tasks)?);
                    } else {
                        println!("{}", format_tasks_table(&tasks));
                    }
                }
                TasksCommand::Complete { id, note } => {
                    let res = client.complete_task(&id, note).await?;
                    if cli.json {
                        println!("{}", serde_json::to_string_pretty(&res)?);
                    } else {
                        let next_due = res
                            .task
                            .projection
                            .next_due_date
                            .map(|d| d.format("%Y-%m-%d").to_string())
                            .unwrap_or_else(|| "none".to_string());
                        println!(
                            "Completed `{}` ({}) — next due: {} ({} rule run(s))",
                            res.task.task.title,
                            res.task.task.slug,
                            next_due,
                            res.triggered_rules.len()
                        );
                    }
                }
            }
        }
        Command::Rules { command } => match command {
            RulesCommand::Check { file } => {
                let source = std::fs::read_to_string(&file)
                    .with_context(|| format!("failed to read `{}`", file.display()))?;
                let out = check_rule_source(&file.display().to_string(), &source);
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&out)?);
                    if !out.valid {
                        bail!(
                            "rule validation failed: {}",
                            out.error.as_deref().unwrap_or("unknown error")
                        );
                    }
                } else if out.valid {
                    let hooks_display = if out.hooks.is_empty() {
                        "(none)".to_string()
                    } else {
                        out.hooks.join(", ")
                    };
                    println!("OK {} — hooks: {}", out.file, hooks_display);
                } else {
                    bail!(
                        "INVALID {} — {}",
                        out.file,
                        out.error.as_deref().unwrap_or("unknown error")
                    );
                }
            }
        },
        Command::Simulate {
            file,
            days,
            trigger_task,
            trigger,
            tz,
        } => {
            let source = std::fs::read_to_string(&file)
                .with_context(|| format!("failed to read `{}`", file.display()))?;
            let effective_days = if days == 0 { 30 } else { days.clamp(1, 365) };
            let res = run_offline_simulation(&source, days, trigger_task.as_deref(), trigger, &tz)?;
            if cli.json {
                println!("{}", serde_json::to_string_pretty(&res)?);
                if !res.valid {
                    bail!(
                        "simulation failed: {}",
                        res.error.as_deref().unwrap_or("unknown error")
                    );
                }
            } else if res.valid {
                println!("{}", format_simulation_table(&res, effective_days));
            } else {
                bail!(
                    "simulation failed: {}",
                    res.error.as_deref().unwrap_or("unknown error")
                );
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_parses_all_subcommands_and_global_flags() {
        let cli = Cli::try_parse_from(["horoctl", "--json", "health"]).unwrap();
        assert!(cli.json);
        assert_eq!(cli.url, "http://127.0.0.1:8080");
        assert!(matches!(cli.command, Command::Health));

        let cli = Cli::try_parse_from([
            "horoctl",
            "--url",
            "http://localhost:9000",
            "--token",
            "tok_123",
            "tasks",
            "list",
            "--area",
            "area-1",
        ])
        .unwrap();
        assert_eq!(cli.url, "http://localhost:9000");
        assert_eq!(cli.token.as_deref(), Some("tok_123"));
        assert!(matches!(
            cli.command,
            Command::Tasks {
                command: TasksCommand::List { area: Some(ref a) }
            } if a == "area-1"
        ));

        let cli = Cli::try_parse_from([
            "horoctl",
            "simulate",
            "rules/laundry.star",
            "--days",
            "60",
            "--trigger-task",
            "wash-bedsheets",
            "--trigger",
            "day_tick",
            "--tz",
            "America/New_York",
            "--json",
        ])
        .unwrap();
        assert!(cli.json);
        assert!(matches!(
            cli.command,
            Command::Simulate {
                days: 60,
                trigger_task: Some(ref slug),
                trigger: Some(TriggerArg::DayTick),
                ref tz,
                ..
            } if slug == "wash-bedsheets" && tz == "America/New_York"
        ));
    }

    #[test]
    fn offline_rule_check_and_simulate() {
        let valid_rule = r#"
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []
    return [schedule_task(task="put-fresh-sheets-on-bed", due_at=event.occurred_at_local.add_hours(2), reason="washed")]
"#;
        let check = check_rule_source("laundry.star", valid_rule);
        assert!(check.valid);
        assert_eq!(check.hooks, vec!["on_complete"]);

        let sim = run_offline_simulation(
            valid_rule,
            7,
            Some("wash-bedsheets"),
            Some(TriggerArg::Completed),
            "America/Los_Angeles",
        )
        .unwrap();
        assert!(sim.valid);
        assert_eq!(sim.timeline.len(), 1);
        assert_eq!(sim.timeline[0].target_task, "put-fresh-sheets-on-bed");
        let table = format_simulation_table(&sim, 7);
        assert!(table.contains("put-fresh-sheets-on-bed"));
        assert!(table.contains("schedule_task"));

        let bad = check_rule_source("bad.star", "def broken(");
        assert!(!bad.valid);
        assert!(bad.error.is_some());
    }
}
