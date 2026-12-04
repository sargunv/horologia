use chrono::Utc;
use sqlx::Row;
use sqlx::sqlite::SqliteRow;

use crate::error::map_sqlx_error;
use crate::{
    AgentMessagePart, AgentMessageRecord, AgentProposalRecord, AgentProposalStatus,
    AgentSessionRecord, AgentSessionSummaryRecord, AgentToolCallRecord, NewAgentProposal, Store,
    StoreError, StoreResult, fmt_dt, new_id, parse_dt,
};

impl Store {
    // -------------------------------------------------------------------------
    // Embedded AI Steward Sessions, Messages & Proposals
    // -------------------------------------------------------------------------

    pub async fn list_agent_sessions(
        &self,
        limit: i64,
    ) -> StoreResult<Vec<AgentSessionSummaryRecord>> {
        let rows = sqlx::query(
            "SELECT s.id, s.title, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id) AS message_count,
                    (SELECT COUNT(*) FROM agent_proposals p WHERE p.session_id = s.id AND p.status = 'pending') AS pending_proposal_count
             FROM agent_sessions s
             ORDER BY s.updated_at DESC, s.id DESC
             LIMIT ?",
        )
        .bind(limit.clamp(1, 200))
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_session_summary_row).collect()
    }

    pub async fn create_agent_session(
        &self,
        title: &str,
        created_by_user_id: Option<&str>,
    ) -> StoreResult<AgentSessionRecord> {
        let id = new_id();
        let now = Utc::now();
        let now_str = fmt_dt(now);
        sqlx::query(
            "INSERT INTO agent_sessions (id, title, created_by_user_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(title)
        .bind(created_by_user_id)
        .bind(&now_str)
        .bind(&now_str)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(AgentSessionRecord {
            id,
            title: title.to_string(),
            created_at: now,
            updated_at: now,
            messages: Vec::new(),
            proposals: Vec::new(),
        })
    }

    pub async fn get_agent_session(&self, id: &str) -> StoreResult<Option<AgentSessionRecord>> {
        let row = sqlx::query(
            "SELECT id, title, created_at, updated_at
             FROM agent_sessions
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        let Some(row) = row else {
            return Ok(None);
        };

        let created_raw: String = row.try_get("created_at")?;
        let updated_raw: String = row.try_get("updated_at")?;

        let msg_rows = sqlx::query(
            "SELECT id, session_id, role, content, thinking, tool_calls_json, parts_json, created_at
             FROM agent_messages
             WHERE session_id = ?
             ORDER BY created_at ASC, id ASC",
        )
        .bind(id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;
        let messages = msg_rows
            .iter()
            .map(parse_agent_message_row)
            .collect::<StoreResult<Vec<_>>>()?;

        let proposals = self.list_agent_proposals_for_session(id).await?;

        Ok(Some(AgentSessionRecord {
            id: row.try_get("id")?,
            title: row.try_get("title")?,
            created_at: parse_dt(&created_raw)?,
            updated_at: parse_dt(&updated_raw)?,
            messages,
            proposals,
        }))
    }

    pub async fn rename_agent_session(
        &self,
        id: &str,
        title: &str,
    ) -> StoreResult<Option<AgentSessionSummaryRecord>> {
        let now = fmt_dt(Utc::now());
        let res = sqlx::query("UPDATE agent_sessions SET title = ?, updated_at = ? WHERE id = ?")
            .bind(title)
            .bind(&now)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        if res.rows_affected() == 0 {
            return Ok(None);
        }
        let row = sqlx::query(
            "SELECT s.id, s.title, s.created_at, s.updated_at,
                    (SELECT COUNT(*) FROM agent_messages m WHERE m.session_id = s.id) AS message_count,
                    (SELECT COUNT(*) FROM agent_proposals p WHERE p.session_id = s.id AND p.status = 'pending') AS pending_proposal_count
             FROM agent_sessions s
             WHERE s.id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;
        row.as_ref().map(parse_session_summary_row).transpose()
    }

    pub async fn rename_agent_session_if_title(
        &self,
        id: &str,
        expected_title: &str,
        new_title: &str,
    ) -> StoreResult<bool> {
        let now = fmt_dt(Utc::now());
        let res = sqlx::query(
            "UPDATE agent_sessions SET title = ?, updated_at = ? WHERE id = ? AND title = ?",
        )
        .bind(new_title)
        .bind(&now)
        .bind(id)
        .bind(expected_title)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn delete_agent_session(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM agent_sessions WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn append_agent_message(
        &self,
        session_id: &str,
        role: &str,
        content: &str,
        thinking: &str,
        tool_calls: &[AgentToolCallRecord],
        parts: &[AgentMessagePart],
    ) -> StoreResult<AgentMessageRecord> {
        let id = new_id();
        let now = Utc::now();
        let now_str = fmt_dt(now);
        let tool_calls_json = serde_json::to_string(tool_calls)?;
        let parts_json = serde_json::to_string(parts)?;

        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO agent_messages (
                id, session_id, role, content, thinking, tool_calls_json, parts_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(session_id)
        .bind(role)
        .bind(content)
        .bind(thinking)
        .bind(&tool_calls_json)
        .bind(&parts_json)
        .bind(&now_str)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query("UPDATE agent_sessions SET updated_at = ? WHERE id = ?")
            .bind(&now_str)
            .bind(session_id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        Ok(AgentMessageRecord {
            id,
            session_id: session_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            thinking: thinking.to_string(),
            tool_calls: tool_calls.to_vec(),
            parts: parts.to_vec(),
            created_at: now,
        })
    }

    pub async fn create_agent_proposal(
        &self,
        input: NewAgentProposal,
    ) -> StoreResult<AgentProposalRecord> {
        let id = new_id();
        let now = Utc::now();
        let now_str = fmt_dt(now);
        let resolved_at = match input.status {
            AgentProposalStatus::Pending => None,
            AgentProposalStatus::Applied | AgentProposalStatus::Dismissed => Some(now),
        };
        let action_json = serde_json::to_string(&input.action)?;
        let preview_json = input
            .preview
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO agent_proposals (
                id, session_id, status, kind, title, summary, action_json, preview_json,
                result_summary, applied_by_user_id, created_at, resolved_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.session_id)
        .bind(proposal_status_to_str(input.status))
        .bind(&input.kind)
        .bind(&input.title)
        .bind(&input.summary)
        .bind(&action_json)
        .bind(&preview_json)
        .bind(&input.result_summary)
        .bind(&input.applied_by_user_id)
        .bind(&now_str)
        .bind(resolved_at.map(fmt_dt))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query("UPDATE agent_sessions SET updated_at = ? WHERE id = ?")
            .bind(&now_str)
            .bind(&input.session_id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        Ok(AgentProposalRecord {
            id,
            session_id: input.session_id,
            status: input.status,
            kind: input.kind,
            title: input.title,
            summary: input.summary,
            action: input.action,
            preview: input.preview,
            result_summary: input.result_summary,
            applied_by_user_id: input.applied_by_user_id,
            created_at: now,
            resolved_at,
        })
    }

    pub async fn list_agent_proposals_for_session(
        &self,
        session_id: &str,
    ) -> StoreResult<Vec<AgentProposalRecord>> {
        let rows = sqlx::query(
            "SELECT id, session_id, status, kind, title, summary, action_json, preview_json,
                    result_summary, applied_by_user_id, created_at, resolved_at
             FROM agent_proposals
             WHERE session_id = ?
             ORDER BY created_at ASC, id ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_agent_proposal_row).collect()
    }

    pub async fn get_agent_proposal(&self, id: &str) -> StoreResult<Option<AgentProposalRecord>> {
        let row = sqlx::query(
            "SELECT id, session_id, status, kind, title, summary, action_json, preview_json,
                    result_summary, applied_by_user_id, created_at, resolved_at
             FROM agent_proposals
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_agent_proposal_row).transpose()
    }

    /// Atomically transitions a `pending` proposal to `applying` so concurrent approval clicks
    /// can never double-apply the same proposal.
    pub async fn claim_pending_agent_proposal(&self, id: &str) -> StoreResult<AgentProposalRecord> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT id, session_id, status, kind, title, summary, action_json, preview_json,
                    result_summary, applied_by_user_id, created_at, resolved_at
             FROM agent_proposals
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let Some(row) = row else {
            return Err(StoreError::NotFound(format!("agent_proposal {id}")));
        };
        let status_raw: String = row.try_get("status")?;
        if status_raw != "pending" {
            return Err(StoreError::Conflict(format!(
                "proposal is already {status_raw}"
            )));
        }

        sqlx::query(
            "UPDATE agent_proposals SET status = 'applying' WHERE id = ? AND status = 'pending'",
        )
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let proposal = parse_agent_proposal_row(&row)?;
        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(proposal)
    }

    /// Reverts an `applying` proposal back to `pending` if execution failed before completion.
    pub async fn release_applying_agent_proposal(&self, id: &str) -> StoreResult<()> {
        sqlx::query(
            "UPDATE agent_proposals SET status = 'pending' WHERE id = ? AND status = 'applying'",
        )
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;
        Ok(())
    }

    /// Marks an `applying` proposal as `applied` with its execution summary.
    pub async fn finalize_agent_proposal(
        &self,
        id: &str,
        applied_by_user_id: &str,
        result_summary: &str,
    ) -> StoreResult<AgentProposalRecord> {
        let now = fmt_dt(Utc::now());
        sqlx::query(
            "UPDATE agent_proposals
             SET status = 'applied', applied_by_user_id = ?, result_summary = ?, resolved_at = ?
             WHERE id = ?",
        )
        .bind(applied_by_user_id)
        .bind(result_summary)
        .bind(&now)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        self.get_agent_proposal(id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("agent_proposal {id}")))
    }

    /// Atomically transitions a `pending` proposal to `dismissed`.
    pub async fn dismiss_agent_proposal(
        &self,
        id: &str,
        dismissed_by_user_id: &str,
    ) -> StoreResult<AgentProposalRecord> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query("SELECT status FROM agent_proposals WHERE id = ?")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
        let Some(row) = row else {
            return Err(StoreError::NotFound(format!("agent_proposal {id}")));
        };
        let status_raw: String = row.try_get("status")?;
        if status_raw != "pending" {
            return Err(StoreError::Conflict(format!(
                "proposal is already {status_raw}"
            )));
        }

        let now = fmt_dt(Utc::now());
        sqlx::query(
            "UPDATE agent_proposals
             SET status = 'dismissed', applied_by_user_id = ?, resolved_at = ?
             WHERE id = ? AND status = 'pending'",
        )
        .bind(dismissed_by_user_id)
        .bind(&now)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        self.get_agent_proposal(id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("agent_proposal {id}")))
    }
}

fn proposal_status_to_str(status: AgentProposalStatus) -> &'static str {
    match status {
        AgentProposalStatus::Pending => "pending",
        AgentProposalStatus::Applied => "applied",
        AgentProposalStatus::Dismissed => "dismissed",
    }
}

fn str_to_proposal_status(raw: &str) -> StoreResult<AgentProposalStatus> {
    match raw {
        "pending" | "applying" => Ok(AgentProposalStatus::Pending),
        "applied" => Ok(AgentProposalStatus::Applied),
        "dismissed" => Ok(AgentProposalStatus::Dismissed),
        other => Err(StoreError::InvalidInput(format!(
            "unknown agent proposal status `{other}`"
        ))),
    }
}

fn parse_session_summary_row(row: &SqliteRow) -> StoreResult<AgentSessionSummaryRecord> {
    let created_raw: String = row.try_get("created_at")?;
    let updated_raw: String = row.try_get("updated_at")?;
    Ok(AgentSessionSummaryRecord {
        id: row.try_get("id")?,
        title: row.try_get("title")?,
        created_at: parse_dt(&created_raw)?,
        updated_at: parse_dt(&updated_raw)?,
        message_count: row.try_get::<i64, _>("message_count")? as i32,
        pending_proposal_count: row.try_get::<i64, _>("pending_proposal_count")? as i32,
    })
}

fn parse_agent_message_row(row: &SqliteRow) -> StoreResult<AgentMessageRecord> {
    let created_raw: String = row.try_get("created_at")?;
    let tool_calls_raw: String = row.try_get("tool_calls_json")?;
    let parts_raw: String = row.try_get("parts_json")?;
    Ok(AgentMessageRecord {
        id: row.try_get("id")?,
        session_id: row.try_get("session_id")?,
        role: row.try_get("role")?,
        content: row.try_get("content")?,
        thinking: row.try_get("thinking")?,
        tool_calls: serde_json::from_str(&tool_calls_raw).unwrap_or_default(),
        parts: serde_json::from_str(&parts_raw).unwrap_or_default(),
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_agent_proposal_row(row: &SqliteRow) -> StoreResult<AgentProposalRecord> {
    let status_raw: String = row.try_get("status")?;
    let action_raw: String = row.try_get("action_json")?;
    let preview_raw: Option<String> = row.try_get("preview_json")?;
    let created_raw: String = row.try_get("created_at")?;
    let resolved_raw: Option<String> = row.try_get("resolved_at")?;
    Ok(AgentProposalRecord {
        id: row.try_get("id")?,
        session_id: row.try_get("session_id")?,
        status: str_to_proposal_status(&status_raw)?,
        kind: row.try_get("kind")?,
        title: row.try_get("title")?,
        summary: row.try_get("summary")?,
        action: serde_json::from_str(&action_raw)?,
        preview: preview_raw
            .as_deref()
            .map(serde_json::from_str)
            .transpose()?,
        result_summary: row.try_get("result_summary")?,
        applied_by_user_id: row.try_get("applied_by_user_id")?,
        created_at: parse_dt(&created_raw)?,
        resolved_at: resolved_raw.as_deref().map(parse_dt).transpose()?,
    })
}
