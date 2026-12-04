pub mod analysis;
pub mod catalog;
pub mod protocol;

use std::collections::HashMap;

use axum::extract::State;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tracing::{debug, warn};

use crate::auth::{AuthUser, verify_trusted_origin};
use crate::error::AppResult;
use crate::lsp::analysis::{
    WorkspaceSnapshot, compute_completions, compute_diagnostics, compute_hover,
};
use crate::lsp::protocol::{
    DidChangeTextDocumentParams, DidCloseTextDocumentParams, DidOpenTextDocumentParams,
    JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, PublishDiagnosticsParams,
    TextDocumentPositionParams,
};
use crate::state::AppState;

/// Authenticated WebSocket endpoint (`GET /api/v1/rules/lsp`) speaking JSON-RPC 2.0 LSP
/// for Horologia Starlark rule scripts.
pub async fn ws_handler(
    _auth: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> AppResult<impl IntoResponse> {
    verify_trusted_origin(&state, &headers, true)?;
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state)))
}

async fn handle_socket(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let mut session = LspSession::new();

    while let Some(msg_res) = receiver.next().await {
        let msg = match msg_res {
            Ok(m) => m,
            Err(err) => {
                debug!(error = %err, "LSP WebSocket receive error");
                break;
            }
        };

        let text = match msg {
            Message::Text(t) => t.to_string(),
            Message::Binary(b) => match String::from_utf8(b.to_vec()) {
                Ok(s) => s,
                Err(_) => continue,
            },
            Message::Ping(payload) => {
                if sender.send(Message::Pong(payload)).await.is_err() {
                    break;
                }
                continue;
            }
            Message::Pong(_) => continue,
            Message::Close(_) => break,
        };

        let snapshot = match WorkspaceSnapshot::load(&state.store).await {
            Ok(s) => s,
            Err(err) => {
                warn!(error = %err, "Failed loading workspace snapshot for Starlark LSP");
                WorkspaceSnapshot::default()
            }
        };

        let (outbound, should_exit) = session.handle_message(&text, &snapshot);
        for payload in outbound {
            if sender.send(Message::Text(payload.into())).await.is_err() {
                return;
            }
        }
        if should_exit {
            let _ = sender.send(Message::Close(None)).await;
            break;
        }
    }
}

/// Stateful per-connection JSON-RPC 2.0 LSP session.
#[derive(Debug, Default)]
pub struct LspSession {
    documents: HashMap<String, String>,
    shutdown_requested: bool,
}

impl LspSession {
    pub fn new() -> Self {
        Self::default()
    }

    /// Processes a single JSON-RPC 2.0 message and returns `(outbound_json_frames, should_exit)`.
    pub fn handle_message(
        &mut self,
        raw: &str,
        snapshot: &WorkspaceSnapshot,
    ) -> (Vec<String>, bool) {
        let req: JsonRpcRequest = match serde_json::from_str(raw) {
            Ok(r) => r,
            Err(err) => {
                let resp = JsonRpcResponse::err(Value::Null, -32700, format!("Parse error: {err}"));
                return (serde_json::to_string(&resp).into_iter().collect(), false);
            }
        };

        let mut outbound = Vec::new();
        let mut should_exit = false;

        match req.method.as_str() {
            "initialize" => {
                if let Some(id) = req.id {
                    let result = json!({
                        "capabilities": {
                            "textDocumentSync": 1,
                            "completionProvider": {
                                "triggerCharacters": [".", "\"", "'"]
                            },
                            "hoverProvider": true
                        },
                        "serverInfo": {
                            "name": "horologia-starlark-lsp",
                            "version": env!("CARGO_PKG_VERSION")
                        }
                    });
                    push_response(&mut outbound, JsonRpcResponse::ok(id, result));
                }
            }
            "initialized" => {}
            "shutdown" => {
                self.shutdown_requested = true;
                if let Some(id) = req.id {
                    push_response(&mut outbound, JsonRpcResponse::ok(id, Value::Null));
                }
            }
            "exit" => {
                should_exit = true;
            }
            "textDocument/didOpen" => {
                if let Ok(params) = serde_json::from_value::<DidOpenTextDocumentParams>(req.params)
                {
                    let uri = params.text_document.uri;
                    let text = params.text_document.text;
                    let diagnostics = compute_diagnostics(&text, snapshot);
                    self.documents.insert(uri.clone(), text);
                    push_diagnostics(&mut outbound, uri, diagnostics);
                }
            }
            "textDocument/didChange" => {
                if let Ok(params) =
                    serde_json::from_value::<DidChangeTextDocumentParams>(req.params)
                    && let Some(last_change) = params.content_changes.into_iter().last()
                {
                    let uri = params.text_document.uri;
                    let diagnostics = compute_diagnostics(&last_change.text, snapshot);
                    self.documents.insert(uri.clone(), last_change.text);
                    push_diagnostics(&mut outbound, uri, diagnostics);
                }
            }
            "textDocument/didClose" => {
                if let Ok(params) = serde_json::from_value::<DidCloseTextDocumentParams>(req.params)
                {
                    self.documents.remove(&params.text_document.uri);
                    push_diagnostics(&mut outbound, params.text_document.uri, Vec::new());
                }
            }
            "textDocument/completion" => {
                if let Some(id) = req.id {
                    match serde_json::from_value::<TextDocumentPositionParams>(req.params) {
                        Ok(params) => {
                            let items = self
                                .documents
                                .get(&params.text_document.uri)
                                .map(|src| compute_completions(src, params.position, snapshot))
                                .unwrap_or_default();
                            push_response(
                                &mut outbound,
                                JsonRpcResponse::ok(
                                    id,
                                    serde_json::to_value(items).unwrap_or(Value::Array(vec![])),
                                ),
                            );
                        }
                        Err(err) => {
                            push_response(
                                &mut outbound,
                                JsonRpcResponse::err(id, -32602, format!("Invalid params: {err}")),
                            );
                        }
                    }
                }
            }
            "textDocument/hover" => {
                if let Some(id) = req.id {
                    match serde_json::from_value::<TextDocumentPositionParams>(req.params) {
                        Ok(params) => {
                            let hover = self
                                .documents
                                .get(&params.text_document.uri)
                                .and_then(|src| compute_hover(src, params.position, snapshot));
                            let value = match hover {
                                Some(h) => serde_json::to_value(h).unwrap_or(Value::Null),
                                None => Value::Null,
                            };
                            push_response(&mut outbound, JsonRpcResponse::ok(id, value));
                        }
                        Err(err) => {
                            push_response(
                                &mut outbound,
                                JsonRpcResponse::err(id, -32602, format!("Invalid params: {err}")),
                            );
                        }
                    }
                }
            }
            other => {
                if let Some(id) = req.id {
                    push_response(
                        &mut outbound,
                        JsonRpcResponse::err(id, -32601, format!("Method not found: {other}")),
                    );
                }
            }
        }

        (outbound, should_exit)
    }
}

fn push_response(outbound: &mut Vec<String>, resp: JsonRpcResponse) {
    if let Ok(encoded) = serde_json::to_string(&resp) {
        outbound.push(encoded);
    }
}

fn push_diagnostics(
    outbound: &mut Vec<String>,
    uri: String,
    diagnostics: Vec<crate::lsp::protocol::Diagnostic>,
) {
    let notif = JsonRpcNotification::new(
        "textDocument/publishDiagnostics",
        serde_json::to_value(PublishDiagnosticsParams { uri, diagnostics }).unwrap_or(Value::Null),
    );
    if let Ok(encoded) = serde_json::to_string(&notif) {
        outbound.push(encoded);
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use horologia_core::{
        Area, CalendarDuration, DurationUnit, Ownership, Schedule, Task, TaskModifiers, User,
    };

    use super::*;
    use crate::lsp::protocol::{CompletionItem, Hover, Position};

    fn sample_snapshot() -> WorkspaceSnapshot {
        let now = Utc::now();
        let kitchen = Area {
            id: "area-kitchen".into(),
            slug: "kitchen".into(),
            name: "Kitchen".into(),
            icon: "utensils".into(),
            color: "#C47D3B".into(),
            sort_order: 1,
            created_at: now,
        };
        let bedroom = Area {
            id: "area-bedroom".into(),
            slug: "bedroom".into(),
            name: "Bedroom".into(),
            icon: "bed".into(),
            color: "#3B6B8C".into(),
            sort_order: 2,
            created_at: now,
        };
        let wash = Task {
            id: "task-wash".into(),
            slug: "wash-bedsheets".into(),
            title: "Wash bedsheets".into(),
            notes: "Hot cycle".into(),
            area_id: Some(bedroom.id.clone()),
            ownership: Ownership::Unassigned,
            schedule: Schedule::AfterCompletion {
                interval: CalendarDuration {
                    count: 14,
                    unit: DurationUnit::Days,
                },
            },
            modifiers: TaskModifiers::default(),
            paused: false,
            snoozed_until: None,
            due_override_at: None,
            due_override: None,
            ownership_anchor_event_id: None,
            archived_at: None,
            created_at: now,
            updated_at: now,
        };
        let fresh = Task {
            id: "task-fresh".into(),
            slug: "put-fresh-sheets-on-bed".into(),
            title: "Put fresh sheets on bed".into(),
            notes: String::new(),
            area_id: Some(bedroom.id.clone()),
            ownership: Ownership::Unassigned,
            schedule: Schedule::Once { due: None },
            modifiers: TaskModifiers::default(),
            paused: false,
            snoozed_until: None,
            due_override_at: None,
            due_override: None,
            ownership_anchor_event_id: None,
            archived_at: None,
            created_at: now,
            updated_at: now,
        };
        let alice = User {
            id: "user-alice".into(),
            username: "alice".into(),
            display_name: "Alice".into(),
            email: Some("alice@home.local".into()),
            accent_color: "#2F6F4E".into(),
            is_admin: true,
            disabled: false,
            created_at: now,
        };
        WorkspaceSnapshot {
            tasks: vec![wash, fresh],
            areas: vec![kitchen, bedroom],
            users: vec![alice],
        }
    }

    #[test]
    fn diagnostics_catch_syntax_errors_unknown_hooks_and_unknown_slugs() {
        let snap = sample_snapshot();

        // 1. Valid script referencing real entities -> zero diagnostics
        let valid = r#"
def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []
    _u = ctx.user("alice")
    _a = ctx.area("kitchen")
    _c = ctx.completion_count("wash-bedsheets")
    return [
        schedule_task(task="put-fresh-sheets-on-bed", due_at=ctx.today(), assignee="alice"),
        spawn_task(title="Check soap", area="kitchen"),
    ]
"#;
        let diags = compute_diagnostics(valid, &snap);
        assert!(diags.is_empty(), "expected no diagnostics, got: {diags:?}");

        // 2. Syntax error has severity 1 and accurate line/column range
        let broken = "def on_complete(ctx, event):\n    return 1 == == 2\n";
        let diags = compute_diagnostics(broken, &snap);
        let syntax_diag = diags.iter().find(|d| d.severity == 1).unwrap();
        assert_eq!(syntax_diag.range.start.line, 1);
        assert!(
            syntax_diag.range.start.character >= 12
                && syntax_diag.range.end.character > syntax_diag.range.start.character,
            "expected accurate column span on line 1, got: {syntax_diag:?}"
        );

        // 3. Unknown hook + unknown task/area/user slugs -> severity 2 warnings
        let warnings_src = r#"def on_completed(ctx, event):
    if event.task.slug == "missing-slug":
        return []
    _a = ctx.area("missing-area")
    _u = ctx.user("ghost")
    return [
        reassign_task(task="nope-task", user="nobody"),
        spawn_task(title="X", area="no-room"),
    ]
"#;
        let diags = compute_diagnostics(warnings_src, &snap);
        assert!(diags.iter().all(|d| d.severity == 2), "got: {diags:?}");
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown hook `on_completed`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown task slug `missing-slug`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown task slug `nope-task`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown area slug `missing-area`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown area slug `no-room`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown user `ghost`"))
        );
        assert!(
            diags
                .iter()
                .any(|d| d.message.contains("Unknown user `nobody`"))
        );
    }

    #[test]
    fn completions_cover_ctx_event_nested_members_slugs_and_general_context() {
        let snap = sample_snapshot();

        // ctx.
        let items = compute_completions(
            "ctx.",
            Position {
                line: 0,
                character: 4,
            },
            &snap,
        );
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&"task"));
        assert!(labels.contains(&"completion_count"));
        assert!(labels.contains(&"next_morning"));
        assert!(labels.contains(&"add_days"));

        // event.
        let items = compute_completions(
            "event.",
            Position {
                line: 0,
                character: 6,
            },
            &snap,
        );
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&"kind"));
        assert!(labels.contains(&"task"));
        assert!(labels.contains(&"occurred_at_local"));

        // event.task.
        let items = compute_completions(
            "event.task.",
            Position {
                line: 0,
                character: 11,
            },
            &snap,
        );
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, vec!["id", "slug", "title"]);

        // event.occurred_at_local.
        let items = compute_completions(
            "event.occurred_at_local.",
            Position {
                line: 0,
                character: 24,
            },
            &snap,
        );
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(
            labels,
            vec!["date", "hour", "minute", "rfc3339", "add_hours"]
        );

        // Task slugs inside task="..."
        let src = "schedule_task(task=\"\")";
        let items = compute_completions(
            src,
            Position {
                line: 0,
                character: 20,
            },
            &snap,
        );
        let wash_item = items.iter().find(|i| i.label == "wash-bedsheets").unwrap();
        assert_eq!(wash_item.detail.as_deref(), Some("Wash bedsheets"));

        // Area slugs inside ctx.area("...")
        let src = "ctx.area(\"\")";
        let items = compute_completions(
            src,
            Position {
                line: 0,
                character: 10,
            },
            &snap,
        );
        assert!(
            items
                .iter()
                .any(|i| i.label == "kitchen" && i.detail.as_deref() == Some("Kitchen"))
        );

        // Usernames inside reassign_task(user="...")
        let src = "reassign_task(task=\"wash-bedsheets\", user=\"\")";
        let items = compute_completions(
            src,
            Position {
                line: 0,
                character: 43,
            },
            &snap,
        );
        assert!(
            items
                .iter()
                .any(|i| i.label == "alice" && i.detail.as_deref() == Some("Alice"))
        );

        // General identifier context
        let items = compute_completions(
            "",
            Position {
                line: 0,
                character: 0,
            },
            &snap,
        );
        let labels: Vec<&str> = items.iter().map(|i| i.label.as_str()).collect();
        assert!(labels.contains(&"on_complete"));
        assert!(labels.contains(&"schedule_task"));
        assert!(labels.contains(&"complete_task"));
    }

    #[test]
    fn hover_documents_hooks_ctx_event_actions_and_live_task_slugs() {
        let snap = sample_snapshot();
        let src = r#"def on_complete(ctx, event):
    if event.task.slug != "wash-bedsheets":
        return []
    due = ctx.next_morning(event.occurred_at_local.date)
    return [schedule_task(task="put-fresh-sheets-on-bed", due_at=due)]
"#;

        // Hover on hook `on_complete`
        let h = compute_hover(
            src,
            Position {
                line: 0,
                character: 6,
            },
            &snap,
        )
        .unwrap();
        assert!(h.contents.value.contains("on_complete"));

        // Hover on task slug `"wash-bedsheets"`
        let h = compute_hover(
            src,
            Position {
                line: 1,
                character: 30,
            },
            &snap,
        )
        .unwrap();
        assert!(h.contents.value.contains("Wash bedsheets"));
        assert!(h.contents.value.contains("Bedroom"));
        assert!(h.contents.value.contains("14 days"));

        // Hover on `ctx.next_morning`
        let h = compute_hover(
            src,
            Position {
                line: 3,
                character: 18,
            },
            &snap,
        )
        .unwrap();
        assert!(h.contents.value.contains("ctx.next_morning"));

        // Hover on `event.occurred_at_local.date`
        let h = compute_hover(
            src,
            Position {
                line: 3,
                character: 52,
            },
            &snap,
        )
        .unwrap();
        assert!(h.contents.value.contains("event.occurred_at_local.date"));

        // Hover on `schedule_task`
        let h = compute_hover(
            src,
            Position {
                line: 4,
                character: 15,
            },
            &snap,
        )
        .unwrap();
        assert!(h.contents.value.contains("schedule_task"));
    }

    #[test]
    fn lsp_session_handles_full_json_rpc_lifecycle() {
        let snap = sample_snapshot();
        let mut session = LspSession::new();

        // initialize
        let (out, exit) = session.handle_message(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
            &snap,
        );
        assert!(!exit);
        assert_eq!(out.len(), 1);
        let init_resp: JsonRpcResponse = serde_json::from_str(&out[0]).unwrap();
        let caps = &init_resp.result.unwrap()["capabilities"];
        assert_eq!(caps["textDocumentSync"], 1);
        assert_eq!(caps["hoverProvider"], true);
        assert_eq!(
            caps["completionProvider"]["triggerCharacters"],
            json!([".", "\"", "'"])
        );

        // didOpen -> publishes diagnostics immediately
        let (out, _) = session.handle_message(
            &serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didOpen",
                "params": {
                    "textDocument": {
                        "uri": "file:///rule.star",
                        "text": "def on_complete(ctx, event):\n    return [complete_task(task=\"wash-bedsheets\")]\n"
                    }
                }
            }))
            .unwrap(),
            &snap,
        );
        assert_eq!(out.len(), 1);
        let diag_notif: JsonRpcNotification = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(diag_notif.method, "textDocument/publishDiagnostics");
        assert_eq!(diag_notif.params["diagnostics"], json!([]));

        // hover request
        let (out, _) = session.handle_message(
            &serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "textDocument/hover",
                "params": {
                    "textDocument": { "uri": "file:///rule.star" },
                    "position": { "line": 1, "character": 35 }
                }
            }))
            .unwrap(),
            &snap,
        );
        let hover_resp: JsonRpcResponse = serde_json::from_str(&out[0]).unwrap();
        let hover: Hover = serde_json::from_value(hover_resp.result.unwrap()).unwrap();
        assert!(hover.contents.value.contains("Wash bedsheets"));

        // didChange -> syntax error diagnostic
        let (out, _) = session.handle_message(
            &serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didChange",
                "params": {
                    "textDocument": { "uri": "file:///rule.star" },
                    "contentChanges": [{ "text": "ctx." }]
                }
            }))
            .unwrap(),
            &snap,
        );
        let diag_notif: JsonRpcNotification = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(diag_notif.method, "textDocument/publishDiagnostics");
        assert!(
            !diag_notif.params["diagnostics"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        // completion request after `ctx.`
        let (out, _) = session.handle_message(
            &serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "textDocument/completion",
                "params": {
                    "textDocument": { "uri": "file:///rule.star" },
                    "position": { "line": 0, "character": 4 }
                }
            }))
            .unwrap(),
            &snap,
        );
        let comp_resp: JsonRpcResponse = serde_json::from_str(&out[0]).unwrap();
        let items: Vec<CompletionItem> = serde_json::from_value(comp_resp.result.unwrap()).unwrap();
        assert!(items.iter().any(|i| i.label == "task"));

        // didClose -> clears diagnostics
        let (out, _) = session.handle_message(
            &serde_json::to_string(&json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didClose",
                "params": { "textDocument": { "uri": "file:///rule.star" } }
            }))
            .unwrap(),
            &snap,
        );
        let close_notif: JsonRpcNotification = serde_json::from_str(&out[0]).unwrap();
        assert_eq!(close_notif.params["diagnostics"], json!([]));

        // shutdown + exit
        let (out, exit) = session.handle_message(
            r#"{"jsonrpc":"2.0","id":4,"method":"shutdown","params":null}"#,
            &snap,
        );
        assert!(!exit);
        assert_eq!(out.len(), 1);
        let (_, exit) = session.handle_message(r#"{"jsonrpc":"2.0","method":"exit"}"#, &snap);
        assert!(exit);
    }
}
