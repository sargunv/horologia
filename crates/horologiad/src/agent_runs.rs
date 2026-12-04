use std::collections::HashMap;
use std::sync::{Arc, Mutex as StdMutex};

use chrono::Utc;
use horologia_agent::{
    ActiveAgentRun, ActiveToolCall, ActiveToolStatus, AgentConfig, AgentRunOptions,
    AgentStreamEvent, StewardBackend, run_agent_turn_stream,
};
use horologia_store::{AgentMessagePart, AgentMessageRecord, Store, ToolPartStatus};
use tokio::sync::{Mutex as AsyncMutex, broadcast};
use tokio::task::JoinHandle;
use tracing::warn;

const BROADCAST_CAP: usize = 256;

struct LiveRunChannel {
    state: StdMutex<LiveRunState>,
    tx: broadcast::Sender<AgentStreamEvent>,
}

struct LiveRunState {
    run_id: u64,
    active_run: Option<ActiveAgentRun>,
    last_error: Option<String>,
    handle: Option<JoinHandle<()>>,
}

impl LiveRunChannel {
    fn new() -> Self {
        let (tx, _) = broadcast::channel(BROADCAST_CAP);
        Self {
            state: StdMutex::new(LiveRunState {
                run_id: 0,
                active_run: None,
                last_error: None,
                handle: None,
            }),
            tx,
        }
    }

    fn snapshot_and_subscribe(&self) -> (AgentStreamEvent, broadcast::Receiver<AgentStreamEvent>) {
        let g = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let rx = self.tx.subscribe();
        let snap = AgentStreamEvent::Snapshot {
            running: g.active_run.is_some(),
            active_run: g.active_run.clone(),
            last_error: g.last_error.clone(),
        };
        (snap, rx)
    }

    fn snapshot(&self) -> (bool, Option<ActiveAgentRun>, Option<String>) {
        let g = self.state.lock().unwrap_or_else(|e| e.into_inner());
        (
            g.active_run.is_some(),
            g.active_run.clone(),
            g.last_error.clone(),
        )
    }

    fn is_running(&self) -> bool {
        let g = self.state.lock().unwrap_or_else(|e| e.into_inner());
        g.active_run.is_some()
    }
}

/// Manages detached background agent turns per session, broadcasting live deltas to SSE subscribers.
pub struct AgentRunRegistry {
    channels: StdMutex<HashMap<String, Arc<LiveRunChannel>>>,
    session_locks: StdMutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

impl Default for AgentRunRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl AgentRunRegistry {
    pub fn new() -> Self {
        Self {
            channels: StdMutex::new(HashMap::new()),
            session_locks: StdMutex::new(HashMap::new()),
        }
    }

    /// Returns a per-session async mutex to serialize message starts and session deletions.
    pub fn session_lock(&self, session_id: &str) -> Arc<AsyncMutex<()>> {
        let mut map = self.session_locks.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(session_id.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    fn channel(&self, session_id: &str) -> Arc<LiveRunChannel> {
        let mut map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(session_id.to_string())
            .or_insert_with(|| Arc::new(LiveRunChannel::new()))
            .clone()
    }

    pub fn is_running(&self, session_id: &str) -> bool {
        let map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
        map.get(session_id).is_some_and(|ch| ch.is_running())
    }

    pub fn snapshot(&self, session_id: &str) -> (bool, Option<ActiveAgentRun>, Option<String>) {
        let map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
        match map.get(session_id) {
            Some(ch) => ch.snapshot(),
            None => (false, None, None),
        }
    }

    pub fn subscribe(
        &self,
        session_id: &str,
    ) -> (AgentStreamEvent, broadcast::Receiver<AgentStreamEvent>) {
        self.channel(session_id).snapshot_and_subscribe()
    }

    /// Starts a detached background run for `session_id`. Returns `false` if already running.
    /// Caller must hold `session_lock(session_id)`.
    #[allow(clippy::too_many_arguments)]
    pub fn start_run_locked(
        &self,
        session_id: String,
        actor_user_id: String,
        cfg: AgentConfig,
        store: Store,
        backend: Arc<dyn StewardBackend>,
        prior_messages: Vec<AgentMessageRecord>,
        user_prompt: String,
        options: AgentRunOptions,
    ) -> bool {
        let ch = self.channel(&session_id);
        let started_at = Utc::now();
        let run_id = {
            let mut g = ch.state.lock().unwrap_or_else(|e| e.into_inner());
            if g.active_run.is_some() {
                return false;
            }
            g.run_id = g.run_id.wrapping_add(1);
            g.last_error = None;
            g.active_run = Some(ActiveAgentRun {
                session_id: session_id.clone(),
                started_at,
                thinking: String::new(),
                text: String::new(),
                tool_calls: Vec::new(),
                parts: Vec::new(),
            });
            let _ = ch.tx.send(AgentStreamEvent::RunStarted {
                session_id: session_id.clone(),
                started_at,
            });
            g.run_id
        };

        let ch_task = ch.clone();
        let sid = session_id.clone();
        let handle = tokio::spawn(async move {
            let ch_cb = ch_task.clone();
            let result = run_agent_turn_stream(
                &cfg,
                backend,
                &sid,
                &actor_user_id,
                &prior_messages,
                &user_prompt,
                &options,
                move |ev| {
                    apply_event_to_channel(&ch_cb, run_id, ev);
                },
            )
            .await;

            match result {
                Ok(turn) => {
                    let stored = store
                        .append_agent_message(
                            &sid,
                            "assistant",
                            &turn.reply,
                            &turn.thinking,
                            &turn.tool_calls,
                            &turn.parts,
                        )
                        .await;
                    let mut g = ch_task.state.lock().unwrap_or_else(|e| e.into_inner());
                    if g.run_id != run_id {
                        return;
                    }
                    g.active_run = None;
                    g.handle = None;
                    match stored {
                        Ok(message) => {
                            let _ = ch_task.tx.send(AgentStreamEvent::RunCompleted { message });
                        }
                        Err(e) => {
                            let msg = format!("Failed to persist Steward reply: {e}");
                            warn!(session_id = %sid, error = %msg, "agent reply persistence failed");
                            g.last_error = Some(msg.clone());
                            let _ = ch_task.tx.send(AgentStreamEvent::RunFailed { error: msg });
                        }
                    }
                }
                Err(e) => {
                    let msg = e.to_string();
                    warn!(session_id = %sid, error = %msg, "agent run failed");
                    let mut g = ch_task.state.lock().unwrap_or_else(|e| e.into_inner());
                    if g.run_id != run_id {
                        return;
                    }
                    g.active_run = None;
                    g.handle = None;
                    g.last_error = Some(msg.clone());
                    let _ = ch_task.tx.send(AgentStreamEvent::RunFailed { error: msg });
                }
            }
        });

        let mut g = ch.state.lock().unwrap_or_else(|e| e.into_inner());
        if g.run_id == run_id && g.active_run.is_some() {
            g.handle = Some(handle);
        }
        true
    }

    pub fn cancel_run(&self, session_id: &str) -> bool {
        let ch = {
            let map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
            match map.get(session_id) {
                Some(ch) => ch.clone(),
                None => return false,
            }
        };
        let mut g = ch.state.lock().unwrap_or_else(|e| e.into_inner());
        if g.active_run.is_none() {
            return false;
        }
        g.run_id = g.run_id.wrapping_add(1);
        if let Some(handle) = g.handle.take() {
            handle.abort();
        }
        g.active_run = None;
        g.last_error = None;
        let _ = ch.tx.send(AgentStreamEvent::RunCancelled);
        true
    }

    /// Aborts any running task and drops channel state for a deleted session.
    /// Caller must hold `session_lock(session_id)`.
    pub fn abort_for_delete_locked(&self, session_id: &str) {
        let removed = {
            let mut map = self.channels.lock().unwrap_or_else(|e| e.into_inner());
            map.remove(session_id)
        };
        if let Some(ch) = removed {
            let mut g = ch.state.lock().unwrap_or_else(|e| e.into_inner());
            g.run_id = g.run_id.wrapping_add(1);
            if let Some(handle) = g.handle.take() {
                handle.abort();
            }
            g.active_run = None;
            let _ = ch.tx.send(AgentStreamEvent::RunCancelled);
        }
    }
}

fn apply_event_to_channel(ch: &LiveRunChannel, run_id: u64, ev: AgentStreamEvent) {
    let mut g = ch.state.lock().unwrap_or_else(|e| e.into_inner());
    if g.run_id != run_id {
        return;
    }
    if let Some(ref mut run) = g.active_run {
        match &ev {
            AgentStreamEvent::ThinkingDelta { text } => {
                run.thinking.push_str(text);
                if let Some(AgentMessagePart::Reasoning { text: buf }) = run.parts.last_mut() {
                    buf.push_str(text);
                } else {
                    run.parts
                        .push(AgentMessagePart::Reasoning { text: text.clone() });
                }
            }
            AgentStreamEvent::TextDelta { text } => {
                run.text.push_str(text);
                if let Some(AgentMessagePart::Text { text: buf }) = run.parts.last_mut() {
                    buf.push_str(text);
                } else {
                    run.parts
                        .push(AgentMessagePart::Text { text: text.clone() });
                }
            }
            AgentStreamEvent::ToolCallStarted {
                id,
                tool,
                arguments,
            } => {
                run.tool_calls.push(ActiveToolCall {
                    id: id.clone(),
                    tool: tool.clone(),
                    arguments: arguments.clone(),
                    status: ActiveToolStatus::Running,
                    result: None,
                });
                run.parts.push(AgentMessagePart::ToolCall {
                    id: id.clone(),
                    tool: tool.clone(),
                    arguments: arguments.clone(),
                    status: ToolPartStatus::Running,
                    result: None,
                });
            }
            AgentStreamEvent::ToolCallFinished {
                id,
                tool,
                ok,
                result,
            } => {
                let status = if *ok {
                    ActiveToolStatus::Ok
                } else {
                    ActiveToolStatus::Error
                };
                if let Some(tc) = run.tool_calls.iter_mut().rev().find(|t| t.id == *id) {
                    tc.status = status;
                    tc.result = Some(result.clone());
                } else {
                    run.tool_calls.push(ActiveToolCall {
                        id: id.clone(),
                        tool: tool.clone(),
                        arguments: serde_json::json!({}),
                        status,
                        result: Some(result.clone()),
                    });
                }
                let p_status = if *ok {
                    ToolPartStatus::Ok
                } else {
                    ToolPartStatus::Error
                };
                if let Some(AgentMessagePart::ToolCall {
                    status: ps,
                    result: pr,
                    ..
                }) =
                    run.parts.iter_mut().rev().find(
                        |p| matches!(p, AgentMessagePart::ToolCall { id: pid, .. } if pid == id),
                    )
                {
                    *ps = p_status;
                    *pr = Some(result.clone());
                } else {
                    run.parts.push(AgentMessagePart::ToolCall {
                        id: id.clone(),
                        tool: tool.clone(),
                        arguments: serde_json::json!({}),
                        status: p_status,
                        result: Some(result.clone()),
                    });
                }
            }
            AgentStreamEvent::ProposalCreated { .. } => {}
            _ => {}
        }
    }
    let _ = ch.tx.send(ev);
}
