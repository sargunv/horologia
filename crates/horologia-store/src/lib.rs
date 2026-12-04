//! SQLite WAL persistence layer for Horologia.

pub mod error;
pub mod types;

mod agent;

use std::str::FromStr;
use std::time::Duration;

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Tz;
use horologia_core::{
    ApiToken, Area, AwayPeriod, DueOverride, HouseholdSettings, Ownership, RuleExecutionRecord,
    RuleMode, RuleRevision, RuleScript, Schedule, Task, TaskEvent, TaskEventKind, User,
    local_date_in_tz, project_task, slugify,
};
use sqlx::Row;
use sqlx::sqlite::{
    SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions, SqliteRow,
    SqliteSynchronous,
};
use uuid::Uuid;

pub use error::{StoreError, StoreResult};
pub use types::*;

use crate::error::map_sqlx_error;

static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

#[derive(Debug, Clone)]
pub struct Store {
    pool: SqlitePool,
}

impl Store {
    /// Connects to a SQLite database at `db_url`, enables WAL mode and foreign keys,
    /// and applies embedded migrations.
    pub async fn connect(db_url: &str) -> StoreResult<Self> {
        let is_memory =
            db_url == ":memory:" || db_url == "sqlite::memory:" || db_url.contains("mode=memory");

        let mut opts = SqliteConnectOptions::from_str(db_url)?
            .create_if_missing(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5))
            .synchronous(SqliteSynchronous::Normal);

        if !is_memory {
            opts = opts.journal_mode(SqliteJournalMode::Wal);
        }

        let max_conns = if is_memory { 1 } else { 8 };
        let pool = SqlitePoolOptions::new()
            .max_connections(max_conns)
            .connect_with(opts)
            .await?;

        MIGRATOR.run(&pool).await?;

        Ok(Self { pool })
    }

    /// Creates an isolated in-memory SQLite store with foreign keys enabled and migrations applied.
    pub async fn connect_in_memory() -> StoreResult<Self> {
        Self::connect("sqlite::memory:").await
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    // -------------------------------------------------------------------------
    // Household Settings
    // -------------------------------------------------------------------------

    pub async fn get_household_settings(&self) -> StoreResult<HouseholdSettings> {
        let row = sqlx::query("SELECT name, timezone FROM household_settings WHERE id = 1")
            .fetch_one(&self.pool)
            .await
            .map_err(map_sqlx_error)?;

        Ok(HouseholdSettings {
            name: row.try_get("name")?,
            timezone: row.try_get("timezone")?,
        })
    }

    pub async fn update_household_settings(
        &self,
        name: Option<&str>,
        timezone: Option<&str>,
    ) -> StoreResult<HouseholdSettings> {
        let current = self.get_household_settings().await?;
        let new_name = name.unwrap_or(&current.name);
        let new_tz = timezone.unwrap_or(&current.timezone);

        sqlx::query("UPDATE household_settings SET name = ?, timezone = ? WHERE id = 1")
            .bind(new_name)
            .bind(new_tz)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;

        Ok(HouseholdSettings {
            name: new_name.to_string(),
            timezone: new_tz.to_string(),
        })
    }

    // -------------------------------------------------------------------------
    // Users
    // -------------------------------------------------------------------------

    pub async fn count_users(&self) -> StoreResult<i64> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(count)
    }

    pub async fn list_users(&self) -> StoreResult<Vec<User>> {
        let rows = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users
             ORDER BY created_at ASC, username ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter()
            .map(|r| Ok(parse_user_record(r)?.user))
            .collect()
    }

    pub async fn get_user(&self, id: &str) -> StoreResult<Option<User>> {
        Ok(self.get_user_record(id).await?.map(|r| r.user))
    }

    pub async fn get_user_record(&self, id: &str) -> StoreResult<Option<UserRecord>> {
        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_user_record).transpose()
    }

    pub async fn get_user_by_username(&self, username: &str) -> StoreResult<Option<UserRecord>> {
        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users
             WHERE username = ?",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_user_record).transpose()
    }

    pub async fn get_user_by_email(&self, email: &str) -> StoreResult<Option<UserRecord>> {
        let trimmed = email.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users
             WHERE LOWER(email) = LOWER(?)",
        )
        .bind(trimmed)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_user_record).transpose()
    }

    pub async fn get_user_by_oidc_sub(&self, oidc_sub: &str) -> StoreResult<Option<UserRecord>> {
        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users
             WHERE oidc_sub = ?",
        )
        .bind(oidc_sub)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_user_record).transpose()
    }

    pub async fn create_user(&self, input: NewUser) -> StoreResult<User> {
        let id = new_id();
        let now = Utc::now();
        let email = normalize_email(input.email);
        sqlx::query(
            "INSERT INTO users (id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
        )
        .bind(&id)
        .bind(&input.username)
        .bind(&input.display_name)
        .bind(&email)
        .bind(&input.password_hash)
        .bind(&input.oidc_sub)
        .bind(&input.accent_color)
        .bind(bool_to_int(input.is_admin))
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(User {
            id,
            username: input.username,
            display_name: input.display_name,
            email,
            accent_color: input.accent_color,
            is_admin: input.is_admin,
            disabled: false,
            created_at: now,
        })
    }

    /// Atomically creates the initial household admin only if no users exist yet.
    pub async fn create_first_user(&self, input: NewUser) -> StoreResult<User> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
        if count > 0 {
            return Err(StoreError::Conflict("setup_already_completed".to_string()));
        }

        let id = new_id();
        let now = Utc::now();
        let email = normalize_email(input.email);
        sqlx::query(
            "INSERT INTO users (id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)",
        )
        .bind(&id)
        .bind(&input.username)
        .bind(&input.display_name)
        .bind(&email)
        .bind(&input.password_hash)
        .bind(&input.oidc_sub)
        .bind(&input.accent_color)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(User {
            id,
            username: input.username,
            display_name: input.display_name,
            email,
            accent_color: input.accent_color,
            is_admin: true,
            disabled: false,
            created_at: now,
        })
    }

    /// Atomically creates an OIDC user: the first household user becomes admin; subsequent
    /// users are created as regular members only when `allow_auto_register` is true.
    pub async fn create_oidc_user_atomic(
        &self,
        input: NewUser,
        allow_auto_register: bool,
    ) -> StoreResult<Option<User>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
        let is_admin = count == 0;
        if !is_admin && !allow_auto_register {
            return Ok(None);
        }

        let id = new_id();
        let now = Utc::now();
        let email = normalize_email(input.email);
        sqlx::query(
            "INSERT INTO users (id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
        )
        .bind(&id)
        .bind(&input.username)
        .bind(&input.display_name)
        .bind(&email)
        .bind(&input.password_hash)
        .bind(&input.oidc_sub)
        .bind(&input.accent_color)
        .bind(bool_to_int(is_admin))
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(Some(User {
            id,
            username: input.username,
            display_name: input.display_name,
            email,
            accent_color: input.accent_color,
            is_admin,
            disabled: false,
            created_at: now,
        }))
    }

    pub async fn update_user(&self, id: &str, input: UpdateUser) -> StoreResult<User> {
        let current = self
            .get_user_record(id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("user {id}")))?;

        let username = input.username.unwrap_or(current.user.username);
        let display_name = input.display_name.unwrap_or(current.user.display_name);
        let email = match input.email {
            Some(opt) => normalize_email(opt),
            None => current.user.email,
        };
        let accent_color = input.accent_color.unwrap_or(current.user.accent_color);
        let password_hash = input.password_hash.unwrap_or(current.password_hash);
        let oidc_sub = input.oidc_sub.unwrap_or(current.oidc_sub);
        let is_admin = input.is_admin.unwrap_or(current.user.is_admin);
        let disabled = input.disabled.unwrap_or(current.user.disabled);

        sqlx::query(
            "UPDATE users
             SET username = ?, display_name = ?, email = ?, accent_color = ?, password_hash = ?, oidc_sub = ?, is_admin = ?, disabled = ?
             WHERE id = ?",
        )
        .bind(&username)
        .bind(&display_name)
        .bind(&email)
        .bind(&accent_color)
        .bind(&password_hash)
        .bind(&oidc_sub)
        .bind(bool_to_int(is_admin))
        .bind(bool_to_int(disabled))
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(User {
            id: current.user.id,
            username,
            display_name,
            email,
            accent_color,
            is_admin,
            disabled,
            created_at: current.user.created_at,
        })
    }

    /// Atomically updates a user while enforcing that the last active household admin cannot be disabled.
    pub async fn update_user_guarded(&self, id: &str, input: UpdateUser) -> StoreResult<User> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let current = match row {
            Some(ref r) => parse_user_record(r)?,
            None => return Err(StoreError::NotFound(format!("user {id}"))),
        };

        let disabled = input.disabled.unwrap_or(current.user.disabled);
        let is_admin = input.is_admin.unwrap_or(current.user.is_admin);
        if current.user.is_admin && !current.user.disabled && (disabled || !is_admin) {
            let other_enabled_admins: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM users WHERE id != ? AND is_admin = 1 AND disabled = 0",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            if other_enabled_admins == 0 {
                return Err(StoreError::InvalidInput(
                    "cannot_disable_last_admin".to_string(),
                ));
            }
        }

        let username = input.username.unwrap_or(current.user.username);
        let display_name = input.display_name.unwrap_or(current.user.display_name);
        let email = match input.email {
            Some(opt) => normalize_email(opt),
            None => current.user.email,
        };
        let accent_color = input.accent_color.unwrap_or(current.user.accent_color);
        let password_hash = input.password_hash.unwrap_or(current.password_hash);
        let oidc_sub = input.oidc_sub.unwrap_or(current.oidc_sub);

        sqlx::query(
            "UPDATE users
             SET username = ?, display_name = ?, email = ?, accent_color = ?, password_hash = ?, oidc_sub = ?, is_admin = ?, disabled = ?
             WHERE id = ?",
        )
        .bind(&username)
        .bind(&display_name)
        .bind(&email)
        .bind(&accent_color)
        .bind(&password_hash)
        .bind(&oidc_sub)
        .bind(bool_to_int(is_admin))
        .bind(bool_to_int(disabled))
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(User {
            id: current.user.id,
            username,
            display_name,
            email,
            accent_color,
            is_admin,
            disabled,
            created_at: current.user.created_at,
        })
    }

    /// Atomically links a pre-created passwordless, enabled account iff its stored email still
    /// matches `expected_email` and it has no `oidc_sub` yet.
    pub async fn link_precreated_oidc_user(
        &self,
        user_id: &str,
        expected_email: &str,
        oidc_sub: &str,
        display_name: Option<&str>,
    ) -> StoreResult<Option<User>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users WHERE id = ?",
        )
        .bind(user_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let Some(current) = row.as_ref().map(parse_user_record).transpose()? else {
            return Ok(None);
        };

        let next_display_name = if current.user.display_name == current.user.username {
            display_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| current.user.display_name.clone())
        } else {
            current.user.display_name.clone()
        };

        let res = sqlx::query(
            "UPDATE users
             SET oidc_sub = ?, display_name = ?
             WHERE id = ?
               AND oidc_sub IS NULL
               AND password_hash IS NULL
               AND disabled = 0
               AND lower(email) = lower(?)",
        )
        .bind(oidc_sub)
        .bind(&next_display_name)
        .bind(user_id)
        .bind(expected_email)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        if res.rows_affected() == 0 {
            return Ok(None);
        }

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(Some(User {
            display_name: next_display_name,
            ..current.user
        }))
    }

    /// Atomically deletes a user while refusing to delete the last user or last active admin.
    pub async fn delete_user_guarded(&self, id: &str) -> StoreResult<()> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT id, username, display_name, email, password_hash, oidc_sub, accent_color, is_admin, disabled, created_at
             FROM users WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let target = match row {
            Some(ref r) => parse_user_record(r)?,
            None => return Err(StoreError::NotFound(format!("user {id}"))),
        };

        let total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
        if total <= 1 {
            return Err(StoreError::InvalidInput(
                "cannot_delete_last_user".to_string(),
            ));
        }

        if target.user.is_admin && !target.user.disabled {
            let other_enabled_admins: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM users WHERE id != ? AND is_admin = 1 AND disabled = 0",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            if other_enabled_admins == 0 {
                return Err(StoreError::InvalidInput(
                    "cannot_delete_last_admin".to_string(),
                ));
            }
        }

        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(())
    }

    /// Binds an OIDC subject to an existing user and optionally heals username, display name, or email.
    pub async fn link_oidc_profile(
        &self,
        user_id: &str,
        oidc_sub: &str,
        username: Option<&str>,
        display_name: Option<&str>,
        email: Option<&str>,
    ) -> StoreResult<User> {
        let current = self
            .get_user_record(user_id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("user {user_id}")))?;

        let next_username = username
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or(current.user.username);
        let next_display_name = display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or(current.user.display_name);
        let next_email = match email {
            Some(raw) => normalize_email(Some(raw.to_string())).or(current.user.email),
            None => current.user.email,
        };

        let res = sqlx::query(
            "UPDATE users
             SET oidc_sub = ?, username = ?, display_name = ?, email = ?
             WHERE id = ? AND (oidc_sub IS NULL OR oidc_sub = ?)",
        )
        .bind(oidc_sub)
        .bind(&next_username)
        .bind(&next_display_name)
        .bind(&next_email)
        .bind(user_id)
        .bind(oidc_sub)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        if res.rows_affected() == 0 {
            return Err(StoreError::Conflict(
                "user is already linked to a different OIDC subject".to_string(),
            ));
        }

        Ok(User {
            id: current.user.id,
            username: next_username,
            display_name: next_display_name,
            email: next_email,
            accent_color: current.user.accent_color,
            is_admin: current.user.is_admin,
            disabled: current.user.disabled,
            created_at: current.user.created_at,
        })
    }

    pub async fn delete_user(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    // -------------------------------------------------------------------------
    // Sessions
    // -------------------------------------------------------------------------

    pub async fn create_session(
        &self,
        user_id: &str,
        token_hash: &str,
        expires_at: DateTime<Utc>,
    ) -> StoreResult<SessionRecord> {
        let id = new_id();
        let now = Utc::now();
        sqlx::query(
            "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(user_id)
        .bind(token_hash)
        .bind(fmt_dt(expires_at))
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(SessionRecord {
            id,
            user_id: user_id.to_string(),
            token_hash: token_hash.to_string(),
            expires_at,
            created_at: now,
        })
    }

    pub async fn get_session_by_token_hash(
        &self,
        token_hash: &str,
    ) -> StoreResult<Option<SessionRecord>> {
        let row = sqlx::query(
            "SELECT id, user_id, token_hash, expires_at, created_at
             FROM sessions
             WHERE token_hash = ?",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_session_row).transpose()
    }

    pub async fn get_user_by_session_token_hash(
        &self,
        token_hash: &str,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<User>> {
        let row = sqlx::query(
            "SELECT u.id, u.username, u.display_name, u.email, u.password_hash, u.oidc_sub, u.accent_color, u.is_admin, u.disabled, u.created_at
             FROM sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0",
        )
        .bind(token_hash)
        .bind(fmt_dt(now))
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref()
            .map(|r| Ok(parse_user_record(r)?.user))
            .transpose()
    }

    pub async fn delete_session_by_token_hash(&self, token_hash: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
            .bind(token_hash)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn delete_expired_sessions(&self, now: DateTime<Utc>) -> StoreResult<u64> {
        let res = sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
            .bind(fmt_dt(now))
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected())
    }

    // -------------------------------------------------------------------------
    // API Tokens
    // -------------------------------------------------------------------------

    pub async fn list_api_tokens(&self, user_id: &str) -> StoreResult<Vec<ApiToken>> {
        let rows = sqlx::query(
            "SELECT id, user_id, name, prefix, last_used_at, created_at
             FROM api_tokens
             WHERE user_id = ?
             ORDER BY created_at DESC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_api_token_row).collect()
    }

    pub async fn create_api_token(
        &self,
        user_id: &str,
        name: &str,
        prefix: &str,
        token_hash: &str,
    ) -> StoreResult<ApiToken> {
        let id = new_id();
        let now = Utc::now();
        sqlx::query(
            "INSERT INTO api_tokens (id, user_id, name, prefix, token_hash, last_used_at, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?)",
        )
        .bind(&id)
        .bind(user_id)
        .bind(name)
        .bind(prefix)
        .bind(token_hash)
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(ApiToken {
            id,
            user_id: user_id.to_string(),
            name: name.to_string(),
            prefix: prefix.to_string(),
            last_used_at: None,
            created_at: now,
        })
    }

    pub async fn get_user_by_api_token_hash(
        &self,
        token_hash: &str,
    ) -> StoreResult<Option<(User, ApiToken)>> {
        let row = sqlx::query(
            "SELECT
                u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
                u.email AS u_email, u.accent_color AS u_accent_color, u.is_admin AS u_is_admin,
                u.disabled AS u_disabled, u.created_at AS u_created_at,
                t.id AS t_id, t.user_id AS t_user_id, t.name AS t_name, t.prefix AS t_prefix,
                t.last_used_at AS t_last_used_at, t.created_at AS t_created_at
             FROM api_tokens t
             INNER JOIN users u ON u.id = t.user_id
             WHERE t.token_hash = ? AND u.disabled = 0",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        let Some(r) = row else {
            return Ok(None);
        };

        let user = User {
            id: r.try_get("u_id")?,
            username: r.try_get("u_username")?,
            display_name: r.try_get("u_display_name")?,
            email: r.try_get("u_email")?,
            accent_color: r.try_get("u_accent_color")?,
            is_admin: r.try_get::<i64, _>("u_is_admin")? != 0,
            disabled: r.try_get::<i64, _>("u_disabled")? != 0,
            created_at: parse_dt(&r.try_get::<String, _>("u_created_at")?)?,
        };
        let last_used_raw: Option<String> = r.try_get("t_last_used_at")?;
        let token = ApiToken {
            id: r.try_get("t_id")?,
            user_id: r.try_get("t_user_id")?,
            name: r.try_get("t_name")?,
            prefix: r.try_get("t_prefix")?,
            last_used_at: last_used_raw.as_deref().map(parse_dt).transpose()?,
            created_at: parse_dt(&r.try_get::<String, _>("t_created_at")?)?,
        };
        Ok(Some((user, token)))
    }

    pub async fn touch_api_token_last_used(
        &self,
        token_id: &str,
        used_at: DateTime<Utc>,
    ) -> StoreResult<()> {
        sqlx::query("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
            .bind(fmt_dt(used_at))
            .bind(token_id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(())
    }

    pub async fn delete_api_token(&self, id: &str, user_id: Option<&str>) -> StoreResult<bool> {
        let res = match user_id {
            Some(uid) => sqlx::query("DELETE FROM api_tokens WHERE id = ? AND user_id = ?")
                .bind(id)
                .bind(uid)
                .execute(&self.pool)
                .await
                .map_err(map_sqlx_error)?,
            None => sqlx::query("DELETE FROM api_tokens WHERE id = ?")
                .bind(id)
                .execute(&self.pool)
                .await
                .map_err(map_sqlx_error)?,
        };
        Ok(res.rows_affected() > 0)
    }

    // -------------------------------------------------------------------------
    // Areas
    // -------------------------------------------------------------------------

    pub async fn list_areas(&self) -> StoreResult<Vec<Area>> {
        let rows = sqlx::query(
            "SELECT id, slug, name, icon, color, sort_order, created_at
             FROM areas
             ORDER BY sort_order ASC, name ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_area_row).collect()
    }

    pub async fn get_area(&self, id: &str) -> StoreResult<Option<Area>> {
        let row = sqlx::query(
            "SELECT id, slug, name, icon, color, sort_order, created_at
             FROM areas
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_area_row).transpose()
    }

    pub async fn get_area_by_slug(&self, slug: &str) -> StoreResult<Option<Area>> {
        let row = sqlx::query(
            "SELECT id, slug, name, icon, color, sort_order, created_at
             FROM areas
             WHERE slug = ?",
        )
        .bind(slug)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_area_row).transpose()
    }

    pub async fn create_area(&self, input: NewArea) -> StoreResult<Area> {
        let id = new_id();
        let now = Utc::now();
        let slug = match input.slug {
            Some(s) => slugify(&s),
            None => self.unique_slug("areas", &slugify(&input.name)).await?,
        };

        sqlx::query(
            "INSERT INTO areas (id, slug, name, icon, color, sort_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&slug)
        .bind(&input.name)
        .bind(&input.icon)
        .bind(&input.color)
        .bind(input.sort_order)
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(Area {
            id,
            slug,
            name: input.name,
            icon: input.icon,
            color: input.color,
            sort_order: input.sort_order,
            created_at: now,
        })
    }

    pub async fn update_area(&self, id: &str, input: UpdateArea) -> StoreResult<Area> {
        let current = self
            .get_area(id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("area {id}")))?;

        let slug = input.slug.map(|s| slugify(&s)).unwrap_or(current.slug);
        let name = input.name.unwrap_or(current.name);
        let icon = input.icon.unwrap_or(current.icon);
        let color = input.color.unwrap_or(current.color);
        let sort_order = input.sort_order.unwrap_or(current.sort_order);

        sqlx::query(
            "UPDATE areas SET slug = ?, name = ?, icon = ?, color = ?, sort_order = ? WHERE id = ?",
        )
        .bind(&slug)
        .bind(&name)
        .bind(&icon)
        .bind(&color)
        .bind(sort_order)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(Area {
            id: current.id,
            slug,
            name,
            icon,
            color,
            sort_order,
            created_at: current.created_at,
        })
    }

    pub async fn delete_area(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM areas WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    // -------------------------------------------------------------------------
    // Tasks
    // -------------------------------------------------------------------------

    pub async fn list_tasks(&self, include_archived: bool) -> StoreResult<Vec<Task>> {
        let sql = if include_archived {
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks
             ORDER BY created_at ASC"
        } else {
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks
             WHERE archived_at IS NULL
             ORDER BY created_at ASC"
        };

        let rows = sqlx::query(sql)
            .fetch_all(&self.pool)
            .await
            .map_err(map_sqlx_error)?;

        rows.iter().map(parse_task_row).collect()
    }

    pub async fn get_task(&self, id: &str) -> StoreResult<Option<Task>> {
        let row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_task_row).transpose()
    }

    pub async fn get_task_by_slug(&self, slug: &str) -> StoreResult<Option<Task>> {
        let row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks
             WHERE slug = ?",
        )
        .bind(slug)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_task_row).transpose()
    }

    pub async fn create_task(&self, input: NewTask) -> StoreResult<Task> {
        let id = new_id();
        let now = Utc::now();
        let slug = match input.slug {
            Some(s) => slugify(&s),
            None => self.unique_slug("tasks", &slugify(&input.title)).await?,
        };

        let ownership_json = serde_json::to_string(&input.ownership)?;
        let schedule_json = serde_json::to_string(&input.schedule)?;
        let modifiers_json = serde_json::to_string(&input.modifiers)?;

        let due_override = input.due_override_at.map(|at| DueOverride::At { at });
        let due_override_json = due_override
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        sqlx::query(
            "INSERT INTO tasks (
                id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                archived_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, ?, ?)",
        )
        .bind(&id)
        .bind(&slug)
        .bind(&input.title)
        .bind(&input.notes)
        .bind(&input.area_id)
        .bind(&ownership_json)
        .bind(&schedule_json)
        .bind(&modifiers_json)
        .bind(bool_to_int(input.paused))
        .bind(input.due_override_at.map(fmt_dt))
        .bind(&due_override_json)
        .bind(fmt_dt(now))
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(Task {
            id,
            slug,
            title: input.title,
            notes: input.notes,
            area_id: input.area_id,
            ownership: input.ownership,
            schedule: input.schedule,
            modifiers: input.modifiers,
            paused: input.paused,
            snoozed_until: None,
            due_override_at: input.due_override_at,
            due_override,
            ownership_anchor_event_id: None,
            archived_at: None,
            created_at: now,
            updated_at: now,
        })
    }

    pub async fn update_task(&self, id: &str, input: UpdateTask) -> StoreResult<Task> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                    archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let current = match row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {id}"))),
        };

        let now = Utc::now();
        let slug = input.slug.map(|s| slugify(&s)).unwrap_or(current.slug);
        let title = input.title.unwrap_or(current.title);
        let notes = input.notes.unwrap_or(current.notes);
        let area_id = input.area_id.unwrap_or(current.area_id);
        let ownership_changed = input.ownership.is_some();
        let ownership = input.ownership.unwrap_or(current.ownership);
        let ownership_anchor_event_id = if ownership_changed {
            sqlx::query_scalar::<_, Option<String>>(
                "SELECT MAX(id) FROM task_events WHERE task_id = ?",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?
        } else {
            current.ownership_anchor_event_id
        };
        let schedule = input.schedule.unwrap_or(current.schedule);
        let modifiers = input.modifiers.unwrap_or(current.modifiers);
        let paused = input.paused.unwrap_or(current.paused);
        let snoozed_until = input.snoozed_until.unwrap_or(current.snoozed_until);
        let (due_override_at, due_override) = match input.due_override_at {
            Some(ov) => (ov, ov.map(|at| DueOverride::At { at })),
            None => (current.due_override_at, current.due_override),
        };
        let due_override_json = due_override
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let archived_at = input.archived_at.unwrap_or(current.archived_at);

        let ownership_json = serde_json::to_string(&ownership)?;
        let schedule_json = serde_json::to_string(&schedule)?;
        let modifiers_json = serde_json::to_string(&modifiers)?;

        sqlx::query(
            "UPDATE tasks
             SET slug = ?, title = ?, notes = ?, area_id = ?, ownership_json = ?, schedule_json = ?,
                 modifiers_json = ?, paused = ?, snoozed_until = ?, due_override_at = ?,
                 due_override_json = ?, ownership_anchor_event_id = ?, archived_at = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&slug)
        .bind(&title)
        .bind(&notes)
        .bind(&area_id)
        .bind(&ownership_json)
        .bind(&schedule_json)
        .bind(&modifiers_json)
        .bind(bool_to_int(paused))
        .bind(snoozed_until.map(fmt_dt))
        .bind(due_override_at.map(fmt_dt))
        .bind(&due_override_json)
        .bind(&ownership_anchor_event_id)
        .bind(archived_at.map(fmt_dt))
        .bind(fmt_dt(now))
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        Ok(Task {
            id: current.id,
            slug,
            title,
            notes,
            area_id,
            ownership,
            schedule,
            modifiers,
            paused,
            snoozed_until,
            due_override_at,
            due_override,
            ownership_anchor_event_id,
            archived_at,
            created_at: current.created_at,
            updated_at: now,
        })
    }

    pub async fn set_task_snooze(
        &self,
        id: &str,
        snoozed_until: Option<DateTime<Utc>>,
    ) -> StoreResult<Task> {
        self.update_task(
            id,
            UpdateTask {
                snoozed_until: Some(snoozed_until),
                ..Default::default()
            },
        )
        .await
    }

    pub async fn set_task_due_override(
        &self,
        id: &str,
        due_override_at: Option<DateTime<Utc>>,
    ) -> StoreResult<Task> {
        self.update_task(
            id,
            UpdateTask {
                due_override_at: Some(due_override_at),
                ..Default::default()
            },
        )
        .await
    }

    pub async fn set_task_ownership(&self, id: &str, ownership: &Ownership) -> StoreResult<Task> {
        self.update_task(
            id,
            UpdateTask {
                ownership: Some(ownership.clone()),
                ..Default::default()
            },
        )
        .await
    }

    pub async fn delete_task(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM tasks WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    // -------------------------------------------------------------------------
    // Task Events
    // -------------------------------------------------------------------------

    pub async fn append_task_event(&self, input: NewTaskEvent) -> StoreResult<TaskEvent> {
        let id = new_id();
        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        )
        .bind(&id)
        .bind(&input.task_id)
        .bind(&input.task_title)
        .bind(event_kind_to_str(input.kind))
        .bind(&input.actor_user_id)
        .bind(fmt_dt(input.occurred_at))
        .bind(input.for_occurrence_date.map(fmt_date))
        .bind(&input.note)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(TaskEvent {
            id,
            task_id: input.task_id,
            task_title: input.task_title,
            kind: input.kind,
            actor_user_id: input.actor_user_id,
            occurred_at: input.occurred_at,
            for_occurrence_date: input.for_occurrence_date,
            note: input.note,
            undone_at: None,
        })
    }

    pub async fn get_task_event(&self, id: &str) -> StoreResult<Option<TaskEvent>> {
        let row = sqlx::query(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_task_event_row).transpose()
    }

    pub async fn list_task_events(&self, filter: TaskEventFilter) -> StoreResult<Vec<TaskEvent>> {
        let mut qb = sqlx::QueryBuilder::new(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events
             WHERE 1 = 1",
        );

        if let Some(ref task_id) = filter.task_id {
            qb.push(" AND task_id = ").push_bind(task_id);
        }
        if let Some(ref user_id) = filter.user_id {
            qb.push(" AND actor_user_id = ").push_bind(user_id);
        }
        if !filter.include_undone {
            qb.push(" AND undone_at IS NULL");
        }
        qb.push(" ORDER BY occurred_at DESC, id DESC");
        if let Some(limit) = filter.limit {
            qb.push(" LIMIT ").push_bind(limit.max(1));
        }

        let rows = qb
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(map_sqlx_error)?;

        rows.iter().map(parse_task_event_row).collect()
    }

    pub async fn list_events_for_task(&self, task_id: &str) -> StoreResult<Vec<TaskEvent>> {
        let rows = sqlx::query(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events
             WHERE task_id = ?
             ORDER BY occurred_at ASC, id ASC",
        )
        .bind(task_id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_task_event_row).collect()
    }

    pub async fn list_all_active_events(&self) -> StoreResult<Vec<TaskEvent>> {
        let rows = sqlx::query(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events
             WHERE undone_at IS NULL
             ORDER BY occurred_at ASC, id ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_task_event_row).collect()
    }

    pub async fn undo_task_event(
        &self,
        event_id: &str,
        undone_at: DateTime<Utc>,
    ) -> StoreResult<TaskEvent> {
        let res = sqlx::query(
            "UPDATE task_events
             SET undone_at = ?
             WHERE id = ? AND undone_at IS NULL",
        )
        .bind(fmt_dt(undone_at))
        .bind(event_id)
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        if res.rows_affected() == 0 {
            let existing = self
                .get_task_event(event_id)
                .await?
                .ok_or_else(|| StoreError::NotFound(format!("task_event {event_id}")))?;
            return Ok(existing);
        }

        self.get_task_event(event_id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("task_event {event_id}")))
    }

    /// Atomically projects the current occurrence, checks duplicate completion on one-off tasks,
    /// records a `Completed` or `Skipped` event with undo metadata, and updates task state
    /// (rotation, snooze, due override) in a single `BEGIN IMMEDIATE` transaction.
    ///
    /// When `action_idempotency_key` is provided and was already applied, returns `Ok(None)`.
    #[allow(clippy::too_many_arguments)]
    pub async fn complete_or_skip_task_atomic(
        &self,
        task_id: &str,
        kind: TaskEventKind,
        actor_user_id: Option<String>,
        occurred_at: DateTime<Utc>,
        note: Option<String>,
        tz: Tz,
        action_idempotency_key: Option<&str>,
    ) -> StoreResult<Option<(Task, TaskEvent)>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        if let Some(key) = action_idempotency_key {
            let existing_event_id: Option<Option<String>> = sqlx::query_scalar(
                "SELECT result_event_id FROM rule_action_idempotency WHERE action_key = ?",
            )
            .bind(key)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            if let Some(maybe_ev_id) = existing_event_id {
                if let Some(ev_id) = maybe_ev_id {
                    let task_row = sqlx::query(
                        "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                                paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
                         FROM tasks WHERE id = ?",
                    )
                    .bind(task_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    let ev_row = sqlx::query(
                        "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                                for_occurrence_date, note, undone_at
                         FROM task_events WHERE id = ?",
                    )
                    .bind(&ev_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(map_sqlx_error)?;
                    tx.commit().await.map_err(map_sqlx_error)?;
                    if let (Some(tr), Some(er)) = (task_row, ev_row) {
                        return Ok(Some((parse_task_row(&tr)?, parse_task_event_row(&er)?)));
                    }
                    return Ok(None);
                }
                tx.commit().await.map_err(map_sqlx_error)?;
                return Ok(None);
            }
        }

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let event_rows = sqlx::query(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events
             WHERE task_id = ?
             ORDER BY occurred_at ASC, id ASC",
        )
        .bind(task_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let events: Vec<TaskEvent> = event_rows
            .iter()
            .map(parse_task_event_row)
            .collect::<StoreResult<Vec<_>>>()?;

        let away_rows = sqlx::query(
            "SELECT id, label, start_date, end_date, created_at
             FROM away_periods
             ORDER BY start_date ASC, id ASC",
        )
        .fetch_all(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let away: Vec<AwayPeriod> = away_rows
            .iter()
            .map(parse_away_period_row)
            .collect::<StoreResult<Vec<_>>>()?;

        if task.archived_at.is_some() {
            return Err(StoreError::Conflict("already_completed".to_string()));
        }

        let active_override = task
            .due_override
            .or_else(|| task.due_override_at.map(|at| DueOverride::At { at }));

        if matches!(task.schedule, Schedule::Once { .. }) {
            let has_active_action = events.iter().any(|e| {
                e.undone_at.is_none()
                    && matches!(e.kind, TaskEventKind::Completed | TaskEventKind::Skipped)
            });
            let has_unsatisfied_override = active_override.is_some_and(|ov| {
                !events.iter().any(|e| {
                    e.undone_at.is_none()
                        && matches!(e.kind, TaskEventKind::Completed | TaskEventKind::Skipped)
                        && match ov {
                            DueOverride::Date { date } => {
                                local_date_in_tz(e.occurred_at, tz) >= date
                            }
                            DueOverride::At { at } => e.occurred_at >= at,
                        }
                })
            });
            if has_active_action && !has_unsatisfied_override {
                return Err(StoreError::Conflict("already_completed".to_string()));
            }
        }

        let current_proj = project_task(&task, &events, &away, occurred_at, tz);

        let for_occurrence_date =
            if matches!(task.schedule, Schedule::Calendar { .. }) && active_override.is_none() {
                current_proj
                    .open_occurrence_dates
                    .first()
                    .copied()
                    .or(current_proj.next_due_date)
            } else {
                None
            };

        let override_satisfied = active_override.is_some_and(|ov| match ov {
            DueOverride::Date { date } => local_date_in_tz(occurred_at, tz) >= date,
            DueOverride::At { at } => occurred_at >= at,
        });
        let (next_due_override, next_due_override_at) = if override_satisfied {
            (None, None)
        } else {
            (active_override, task.due_override_at)
        };
        let next_due_override_json = next_due_override
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        let event_id = new_id();
        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
        )
        .bind(&event_id)
        .bind(&task.id)
        .bind(&task.title)
        .bind(event_kind_to_str(kind))
        .bind(&actor_user_id)
        .bind(fmt_dt(occurred_at))
        .bind(for_occurrence_date.map(fmt_date))
        .bind(&note)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let updated_at = Utc::now();
        sqlx::query(
            "UPDATE tasks
             SET snoozed_until = NULL, due_override_at = ?, due_override_json = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(next_due_override_at.map(fmt_dt))
        .bind(&next_due_override_json)
        .bind(fmt_dt(updated_at))
        .bind(&task.id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        if let Some(key) = action_idempotency_key {
            sqlx::query(
                "INSERT INTO rule_action_idempotency (action_key, applied_at, result_event_id)
                 VALUES (?, ?, ?)",
            )
            .bind(key)
            .bind(fmt_dt(occurred_at))
            .bind(&event_id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
        }

        tx.commit().await.map_err(map_sqlx_error)?;

        let updated_task = Task {
            snoozed_until: None,
            due_override_at: next_due_override_at,
            due_override: next_due_override,
            updated_at,
            ..task
        };
        let event = TaskEvent {
            id: event_id,
            task_id: updated_task.id.clone(),
            task_title: updated_task.title.clone(),
            kind,
            actor_user_id,
            occurred_at,
            for_occurrence_date,
            note,
            undone_at: None,
        };
        Ok(Some((updated_task, event)))
    }

    /// Atomically snoozes a task and records a `Snoozed` event with prior/applied snooze bounds.
    ///
    /// When `action_idempotency_key` is provided and was already applied, returns `Ok(None)`.
    pub async fn snooze_task_atomic(
        &self,
        task_id: &str,
        actor_user_id: Option<String>,
        until: DateTime<Utc>,
        occurred_at: DateTime<Utc>,
        note: Option<String>,
        action_idempotency_key: Option<&str>,
    ) -> StoreResult<Option<(Task, TaskEvent)>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        if let Some(key) = action_idempotency_key {
            let claimed = sqlx::query(
                "INSERT OR IGNORE INTO rule_action_idempotency (action_key, applied_at)
                 VALUES (?, ?)",
            )
            .bind(key)
            .bind(fmt_dt(occurred_at))
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            if claimed.rows_affected() == 0 {
                tx.commit().await.map_err(map_sqlx_error)?;
                return Ok(None);
            }
        }

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id, archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let applied_snoozed_until = fmt_dt(until);
        let event_id = new_id();
        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at, snooze_until
             ) VALUES (?, ?, ?, 'snoozed', ?, ?, NULL, ?, NULL, ?)",
        )
        .bind(&event_id)
        .bind(&task.id)
        .bind(&task.title)
        .bind(&actor_user_id)
        .bind(fmt_dt(occurred_at))
        .bind(&note)
        .bind(&applied_snoozed_until)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let updated_at = Utc::now();
        sqlx::query("UPDATE tasks SET snoozed_until = ?, updated_at = ? WHERE id = ?")
            .bind(&applied_snoozed_until)
            .bind(fmt_dt(updated_at))
            .bind(&task.id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        let updated_task = Task {
            snoozed_until: Some(until),
            updated_at,
            ..task
        };
        let event = TaskEvent {
            id: event_id,
            task_id: updated_task.id.clone(),
            task_title: updated_task.title.clone(),
            kind: TaskEventKind::Snoozed,
            actor_user_id,
            occurred_at,
            for_occurrence_date: None,
            note,
            undone_at: None,
        };
        Ok(Some((updated_task, event)))
    }

    /// Atomically clears a task's snooze and appends an `Unsnoozed` event.
    pub async fn unsnooze_task_atomic(
        &self,
        task_id: &str,
        actor_user_id: Option<String>,
        occurred_at: DateTime<Utc>,
    ) -> StoreResult<Task> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                    archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let event_id = new_id();
        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at
             ) VALUES (?, ?, ?, 'unsnoozed', ?, ?, NULL, NULL, NULL)",
        )
        .bind(&event_id)
        .bind(&task.id)
        .bind(&task.title)
        .bind(&actor_user_id)
        .bind(fmt_dt(occurred_at))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let updated_at = Utc::now();
        sqlx::query("UPDATE tasks SET snoozed_until = NULL, updated_at = ? WHERE id = ?")
            .bind(fmt_dt(updated_at))
            .bind(&task.id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        Ok(Task {
            snoozed_until: None,
            updated_at,
            ..task
        })
    }

    /// Atomically marks a task event undone and recomputes event-derived task state
    /// (`snoozed_until` and `due_override`) directly from the remaining active events.
    ///
    /// Rotating ownership is derived purely by `horologia_core::effective_ownership` from
    /// active `Completed` events after `ownership_anchor_event_id`, so undo never needs
    /// to reverse-patch stored ownership snapshots.
    pub async fn undo_task_event_atomic(
        &self,
        task_id: &str,
        event_id: &str,
        undone_at: DateTime<Utc>,
    ) -> StoreResult<(Task, TaskEvent)> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                    archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let mut task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let ev_row = sqlx::query(
            "SELECT id, task_id, task_title, kind, actor_user_id, occurred_at,
                    for_occurrence_date, note, undone_at
             FROM task_events WHERE id = ?",
        )
        .bind(event_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let ev_row =
            ev_row.ok_or_else(|| StoreError::NotFound(format!("task_event {event_id}")))?;
        let mut event = parse_task_event_row(&ev_row)?;
        if event.task_id != task_id {
            return Err(StoreError::InvalidInput("event_task_mismatch".to_string()));
        }

        if event.undone_at.is_none() {
            sqlx::query("UPDATE task_events SET undone_at = ? WHERE id = ? AND undone_at IS NULL")
                .bind(fmt_dt(undone_at))
                .bind(event_id)
                .execute(&mut *tx)
                .await
                .map_err(map_sqlx_error)?;
            event.undone_at = Some(undone_at);

            // Recompute active snooze from the latest active snooze-affecting event.
            let latest_snooze_row = sqlx::query(
                "SELECT kind, snooze_until
                 FROM task_events
                 WHERE task_id = ? AND undone_at IS NULL
                   AND kind IN ('snoozed', 'unsnoozed', 'completed', 'skipped')
                 ORDER BY id DESC
                 LIMIT 1",
            )
            .bind(task_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            let recomputed_snooze = match latest_snooze_row {
                Some(ref r) if r.try_get::<String, _>("kind")? == "snoozed" => {
                    let raw: Option<String> = r.try_get("snooze_until")?;
                    raw.as_deref().map(parse_dt).transpose()?
                }
                _ => None,
            };

            // Recompute active due override from the latest active override or action event.
            let latest_override_row = sqlx::query(
                "SELECT due_override_json
                 FROM task_events
                 WHERE task_id = ? AND undone_at IS NULL
                   AND (due_override_json IS NOT NULL OR kind IN ('completed', 'skipped'))
                 ORDER BY id DESC
                 LIMIT 1",
            )
            .bind(task_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            let recomputed_override: Option<DueOverride> = match latest_override_row {
                Some(ref r) => {
                    let raw: Option<String> = r.try_get("due_override_json")?;
                    raw.as_deref().map(serde_json::from_str).transpose()?
                }
                None => None,
            };
            let recomputed_override_at = match recomputed_override {
                Some(DueOverride::At { at }) => Some(at),
                _ => None,
            };
            let recomputed_override_json = recomputed_override
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?;

            let updated_at = Utc::now();
            sqlx::query(
                "UPDATE tasks
                 SET snoozed_until = ?, due_override_at = ?, due_override_json = ?, updated_at = ?
                 WHERE id = ?",
            )
            .bind(recomputed_snooze.map(fmt_dt))
            .bind(recomputed_override_at.map(fmt_dt))
            .bind(&recomputed_override_json)
            .bind(fmt_dt(updated_at))
            .bind(&task.id)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;

            task.snoozed_until = recomputed_snooze;
            task.due_override_at = recomputed_override_at;
            task.due_override = recomputed_override;
            task.updated_at = updated_at;
        }

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok((task, event))
    }

    /// Atomically spawns a task and claims `action_key` in the same SQLite transaction.
    /// Returns `Ok(None)` if `action_key` was already applied.
    pub async fn spawn_task_with_idempotency(
        &self,
        action_key: &str,
        input: NewTask,
        note: Option<String>,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<Task>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let claimed = sqlx::query(
            "INSERT OR IGNORE INTO rule_action_idempotency (action_key, applied_at)
             VALUES (?, ?)",
        )
        .bind(action_key)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        if claimed.rows_affected() == 0 {
            tx.commit().await.map_err(map_sqlx_error)?;
            return Ok(None);
        }

        let base = input
            .slug
            .as_deref()
            .map(slugify)
            .unwrap_or_else(|| slugify(&input.title));
        let mut slug = base.clone();
        for suffix in 2..=1000 {
            let exists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tasks WHERE slug = ?")
                .bind(&slug)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_sqlx_error)?;
            if exists == 0 {
                break;
            }
            slug = format!("{base}-{suffix}");
        }

        let id = new_id();
        let ownership_json = serde_json::to_string(&input.ownership)?;
        let schedule_json = serde_json::to_string(&input.schedule)?;
        let modifiers_json = serde_json::to_string(&input.modifiers)?;

        let due_override = input.due_override_at.map(|at| DueOverride::At { at });
        let due_override_json = due_override
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;

        sqlx::query(
            "INSERT INTO tasks (
                id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                archived_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, ?, ?)",
        )
        .bind(&id)
        .bind(&slug)
        .bind(&input.title)
        .bind(&input.notes)
        .bind(&input.area_id)
        .bind(&ownership_json)
        .bind(&schedule_json)
        .bind(&modifiers_json)
        .bind(bool_to_int(input.paused))
        .bind(input.due_override_at.map(fmt_dt))
        .bind(&due_override_json)
        .bind(fmt_dt(now))
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let event_id = new_id();
        let event_note = note.unwrap_or_else(|| "Spawned by rule".to_string());
        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at, due_override_json
             ) VALUES (?, ?, ?, 'rule_triggered', NULL, ?, NULL, ?, NULL, ?)",
        )
        .bind(&event_id)
        .bind(&id)
        .bind(&input.title)
        .bind(fmt_dt(now))
        .bind(&event_note)
        .bind(&due_override_json)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(Some(Task {
            id,
            slug,
            title: input.title,
            notes: input.notes,
            area_id: input.area_id,
            ownership: input.ownership,
            schedule: input.schedule,
            modifiers: input.modifiers,
            paused: input.paused,
            snoozed_until: None,
            due_override_at: input.due_override_at,
            due_override,
            ownership_anchor_event_id: None,
            archived_at: None,
            created_at: now,
            updated_at: now,
        }))
    }

    /// Atomically applies a rule's `schedule_task` mutation and claims `action_key`,
    /// preserving any existing user snooze.
    pub async fn schedule_task_with_idempotency(
        &self,
        action_key: &str,
        task_id: &str,
        due_override: DueOverride,
        assignee: Option<Ownership>,
        note: Option<String>,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<Task>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let claimed = sqlx::query(
            "INSERT OR IGNORE INTO rule_action_idempotency (action_key, applied_at)
             VALUES (?, ?)",
        )
        .bind(action_key)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        if claimed.rows_affected() == 0 {
            tx.commit().await.map_err(map_sqlx_error)?;
            return Ok(None);
        }

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                    archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let mut task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let event_id = new_id();
        if let Some(ownership) = assignee {
            task.ownership = ownership;
            task.ownership_anchor_event_id = Some(event_id.clone());
        }
        let due_override_at = match due_override {
            DueOverride::At { at } => Some(at),
            DueOverride::Date { .. } => None,
        };
        let due_override_json = serde_json::to_string(&due_override)?;
        task.due_override_at = due_override_at;
        task.due_override = Some(due_override);
        task.updated_at = now;

        let ownership_json = serde_json::to_string(&task.ownership)?;
        sqlx::query(
            "UPDATE tasks
             SET ownership_json = ?, ownership_anchor_event_id = ?,
                 due_override_at = ?, due_override_json = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&ownership_json)
        .bind(&task.ownership_anchor_event_id)
        .bind(due_override_at.map(fmt_dt))
        .bind(&due_override_json)
        .bind(fmt_dt(now))
        .bind(&task.id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at, due_override_json
             ) VALUES (?, ?, ?, 'rule_triggered', NULL, ?, NULL, ?, NULL, ?)",
        )
        .bind(&event_id)
        .bind(&task.id)
        .bind(&task.title)
        .bind(fmt_dt(now))
        .bind(&note)
        .bind(&due_override_json)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(Some(task))
    }

    /// Atomically applies a rule's `reassign_task` mutation and claims `action_key`.
    pub async fn reassign_task_with_idempotency(
        &self,
        action_key: &str,
        task_id: &str,
        ownership: Ownership,
        note: Option<String>,
        now: DateTime<Utc>,
    ) -> StoreResult<Option<Task>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let claimed = sqlx::query(
            "INSERT OR IGNORE INTO rule_action_idempotency (action_key, applied_at)
             VALUES (?, ?)",
        )
        .bind(action_key)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        if claimed.rows_affected() == 0 {
            tx.commit().await.map_err(map_sqlx_error)?;
            return Ok(None);
        }

        let task_row = sqlx::query(
            "SELECT id, slug, title, notes, area_id, ownership_json, schedule_json, modifiers_json,
                    paused, snoozed_until, due_override_at, due_override_json, ownership_anchor_event_id,
                    archived_at, created_at, updated_at
             FROM tasks WHERE id = ?",
        )
        .bind(task_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;
        let mut task = match task_row {
            Some(ref r) => parse_task_row(r)?,
            None => return Err(StoreError::NotFound(format!("task {task_id}"))),
        };

        let event_id = new_id();
        task.ownership = ownership;
        task.ownership_anchor_event_id = Some(event_id.clone());
        task.updated_at = now;
        let ownership_json = serde_json::to_string(&task.ownership)?;
        sqlx::query(
            "UPDATE tasks
             SET ownership_json = ?, ownership_anchor_event_id = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&ownership_json)
        .bind(&task.ownership_anchor_event_id)
        .bind(fmt_dt(now))
        .bind(&task.id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO task_events (
                id, task_id, task_title, kind, actor_user_id, occurred_at,
                for_occurrence_date, note, undone_at
             ) VALUES (?, ?, ?, 'rule_triggered', NULL, ?, NULL, ?, NULL)",
        )
        .bind(&event_id)
        .bind(&task.id)
        .bind(&task.title)
        .bind(fmt_dt(now))
        .bind(&note)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(Some(task))
    }

    // -------------------------------------------------------------------------
    // Away Periods
    // -------------------------------------------------------------------------

    pub async fn list_away_periods(&self) -> StoreResult<Vec<AwayPeriod>> {
        let rows = sqlx::query(
            "SELECT id, label, start_date, end_date, created_at
             FROM away_periods
             ORDER BY start_date ASC, end_date ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_away_period_row).collect()
    }

    pub async fn get_away_period(&self, id: &str) -> StoreResult<Option<AwayPeriod>> {
        let row = sqlx::query(
            "SELECT id, label, start_date, end_date, created_at
             FROM away_periods
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_away_period_row).transpose()
    }

    pub async fn create_away_period(
        &self,
        label: &str,
        start_date: NaiveDate,
        end_date: NaiveDate,
    ) -> StoreResult<AwayPeriod> {
        if end_date < start_date {
            return Err(StoreError::InvalidInput(
                "end_date must be on or after start_date".to_string(),
            ));
        }

        let id = new_id();
        let now = Utc::now();
        sqlx::query(
            "INSERT INTO away_periods (id, label, start_date, end_date, created_at)
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(label)
        .bind(fmt_date(start_date))
        .bind(fmt_date(end_date))
        .bind(fmt_dt(now))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(AwayPeriod {
            id,
            label: label.to_string(),
            start_date,
            end_date,
            created_at: now,
        })
    }

    pub async fn update_away_period(
        &self,
        id: &str,
        input: UpdateAwayPeriod,
    ) -> StoreResult<AwayPeriod> {
        let current = self
            .get_away_period(id)
            .await?
            .ok_or_else(|| StoreError::NotFound(format!("away_period {id}")))?;

        let label = input.label.unwrap_or(current.label);
        let start_date = input.start_date.unwrap_or(current.start_date);
        let end_date = input.end_date.unwrap_or(current.end_date);

        if end_date < start_date {
            return Err(StoreError::InvalidInput(
                "end_date must be on or after start_date".to_string(),
            ));
        }

        sqlx::query("UPDATE away_periods SET label = ?, start_date = ?, end_date = ? WHERE id = ?")
            .bind(&label)
            .bind(fmt_date(start_date))
            .bind(fmt_date(end_date))
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;

        Ok(AwayPeriod {
            id: current.id,
            label,
            start_date,
            end_date,
            created_at: current.created_at,
        })
    }

    pub async fn delete_away_period(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM away_periods WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    // -------------------------------------------------------------------------
    // Rule Scripts, Revisions & Rollback
    // -------------------------------------------------------------------------

    pub async fn list_rules(&self) -> StoreResult<Vec<RuleScript>> {
        let rows = sqlx::query(
            "SELECT id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             FROM rule_scripts
             ORDER BY name ASC, created_at ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_rule_script_row).collect()
    }

    pub async fn get_rule(&self, id: &str) -> StoreResult<Option<RuleScript>> {
        let row = sqlx::query(
            "SELECT id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             FROM rule_scripts
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_rule_script_row).transpose()
    }

    pub async fn get_rule_by_slug(&self, slug: &str) -> StoreResult<Option<RuleScript>> {
        let row = sqlx::query(
            "SELECT id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             FROM rule_scripts
             WHERE slug = ?",
        )
        .bind(slug)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_rule_script_row).transpose()
    }

    pub async fn create_rule(
        &self,
        input: NewRuleScript,
    ) -> StoreResult<(RuleScript, RuleRevision)> {
        let rule_id = new_id();
        let rev_id = new_id();
        let now = Utc::now();
        let slug = match input.slug {
            Some(s) => slugify(&s),
            None => {
                self.unique_slug("rule_scripts", &slugify(&input.name))
                    .await?
            }
        };
        let summary = if input.summary.trim().is_empty() {
            "Initial revision".to_string()
        } else {
            input.summary
        };

        let mut tx = self.pool.begin().await.map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO rule_scripts (
                id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&rule_id)
        .bind(&slug)
        .bind(&input.name)
        .bind(&input.description)
        .bind(rule_mode_to_str(input.mode))
        .bind(&input.source)
        .bind(&rev_id)
        .bind(fmt_dt(now))
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT INTO rule_revisions (
                id, rule_id, revision_number, source, summary, author_user_id, created_at
             ) VALUES (?, ?, 1, ?, ?, ?, ?)",
        )
        .bind(&rev_id)
        .bind(&rule_id)
        .bind(&input.source)
        .bind(&summary)
        .bind(&input.author_user_id)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        let rule = RuleScript {
            id: rule_id.clone(),
            slug,
            name: input.name,
            description: input.description,
            mode: input.mode,
            source: input.source.clone(),
            current_revision_id: rev_id.clone(),
            created_at: now,
            updated_at: now,
        };
        let revision = RuleRevision {
            id: rev_id,
            rule_id,
            revision_number: 1,
            source: input.source,
            summary,
            author_user_id: input.author_user_id,
            created_at: now,
        };

        Ok((rule, revision))
    }

    pub async fn update_rule(
        &self,
        id: &str,
        input: UpdateRuleScript,
    ) -> StoreResult<(RuleScript, Option<RuleRevision>)> {
        let mut tx = self.pool.begin().await.map_err(map_sqlx_error)?;

        let current_row = sqlx::query(
            "SELECT id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             FROM rule_scripts
             WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?
        .ok_or_else(|| StoreError::NotFound(format!("rule_script {id}")))?;
        let current = parse_rule_script_row(&current_row)?;

        let now = Utc::now();
        let name = input.name.unwrap_or(current.name);
        let description = input.description.unwrap_or(current.description);
        let mode = input.mode.unwrap_or(current.mode);

        let (source, current_revision_id, new_revision) = match input.source {
            Some(new_src) if new_src != current.source => {
                let max_rev: i32 = sqlx::query_scalar(
                    "SELECT COALESCE(MAX(revision_number), 0) FROM rule_revisions WHERE rule_id = ?",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(map_sqlx_error)?;

                let next_rev_num = max_rev + 1;
                let rev_id = new_id();
                let summary = input
                    .summary
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| format!("Revision #{next_rev_num}"));

                sqlx::query(
                    "INSERT INTO rule_revisions (
                        id, rule_id, revision_number, source, summary, author_user_id, created_at
                     ) VALUES (?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(&rev_id)
                .bind(id)
                .bind(next_rev_num)
                .bind(&new_src)
                .bind(&summary)
                .bind(&input.author_user_id)
                .bind(fmt_dt(now))
                .execute(&mut *tx)
                .await
                .map_err(map_sqlx_error)?;

                let rev = RuleRevision {
                    id: rev_id.clone(),
                    rule_id: id.to_string(),
                    revision_number: next_rev_num,
                    source: new_src.clone(),
                    summary,
                    author_user_id: input.author_user_id,
                    created_at: now,
                };
                (new_src, rev_id, Some(rev))
            }
            _ => (current.source, current.current_revision_id, None),
        };

        sqlx::query(
            "UPDATE rule_scripts
             SET name = ?, description = ?, mode = ?, source = ?, current_revision_id = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&name)
        .bind(&description)
        .bind(rule_mode_to_str(mode))
        .bind(&source)
        .bind(&current_revision_id)
        .bind(fmt_dt(now))
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        Ok((
            RuleScript {
                id: current.id,
                slug: current.slug,
                name,
                description,
                mode,
                source,
                current_revision_id,
                created_at: current.created_at,
                updated_at: now,
            },
            new_revision,
        ))
    }

    pub async fn delete_rule(&self, id: &str) -> StoreResult<bool> {
        let res = sqlx::query("DELETE FROM rule_scripts WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(map_sqlx_error)?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn list_rule_revisions(&self, rule_id: &str) -> StoreResult<Vec<RuleRevision>> {
        let rows = sqlx::query(
            "SELECT id, rule_id, revision_number, source, summary, author_user_id, created_at
             FROM rule_revisions
             WHERE rule_id = ?
             ORDER BY revision_number DESC",
        )
        .bind(rule_id)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_rule_revision_row).collect()
    }

    pub async fn get_rule_revision(&self, revision_id: &str) -> StoreResult<Option<RuleRevision>> {
        let row = sqlx::query(
            "SELECT id, rule_id, revision_number, source, summary, author_user_id, created_at
             FROM rule_revisions
             WHERE id = ?",
        )
        .bind(revision_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_rule_revision_row).transpose()
    }

    /// Rolls a rule back to the source of `revision_id` by creating a new immutable revision
    /// snapshot and updating the rule's live `source` and `current_revision_id`.
    pub async fn rollback_rule(
        &self,
        rule_id: &str,
        revision_id: &str,
        author_user_id: Option<String>,
    ) -> StoreResult<(RuleScript, RuleRevision)> {
        let mut tx = self.pool.begin().await.map_err(map_sqlx_error)?;

        let current_row = sqlx::query(
            "SELECT id, slug, name, description, mode, source, current_revision_id, created_at, updated_at
             FROM rule_scripts
             WHERE id = ?",
        )
        .bind(rule_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?
        .ok_or_else(|| StoreError::NotFound(format!("rule_script {rule_id}")))?;
        let current = parse_rule_script_row(&current_row)?;

        let target_row = sqlx::query(
            "SELECT id, rule_id, revision_number, source, summary, author_user_id, created_at
             FROM rule_revisions
             WHERE id = ? AND rule_id = ?",
        )
        .bind(revision_id)
        .bind(rule_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx_error)?
        .ok_or_else(|| StoreError::NotFound(format!("rule_revision {revision_id}")))?;
        let target = parse_rule_revision_row(&target_row)?;

        let max_rev: i32 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(revision_number), 0) FROM rule_revisions WHERE rule_id = ?",
        )
        .bind(rule_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let next_rev_num = max_rev + 1;
        let new_rev_id = new_id();
        let now = Utc::now();
        let summary = format!("Rollback to revision #{}", target.revision_number);

        sqlx::query(
            "INSERT INTO rule_revisions (
                id, rule_id, revision_number, source, summary, author_user_id, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&new_rev_id)
        .bind(rule_id)
        .bind(next_rev_num)
        .bind(&target.source)
        .bind(&summary)
        .bind(&author_user_id)
        .bind(fmt_dt(now))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        sqlx::query(
            "UPDATE rule_scripts
             SET source = ?, current_revision_id = ?, updated_at = ?
             WHERE id = ?",
        )
        .bind(&target.source)
        .bind(&new_rev_id)
        .bind(fmt_dt(now))
        .bind(rule_id)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        tx.commit().await.map_err(map_sqlx_error)?;

        let rule = RuleScript {
            id: current.id,
            slug: current.slug,
            name: current.name,
            description: current.description,
            mode: current.mode,
            source: target.source.clone(),
            current_revision_id: new_rev_id.clone(),
            created_at: current.created_at,
            updated_at: now,
        };
        let rev = RuleRevision {
            id: new_rev_id,
            rule_id: rule_id.to_string(),
            revision_number: next_rev_num,
            source: target.source,
            summary,
            author_user_id,
            created_at: now,
        };

        Ok((rule, rev))
    }

    // -------------------------------------------------------------------------
    // Rule Executions & Idempotency
    // -------------------------------------------------------------------------

    pub async fn has_rule_execution_idempotency_key(&self, key: &str) -> StoreResult<bool> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM rule_executions WHERE idempotency_key = ?")
                .bind(key)
                .fetch_one(&self.pool)
                .await
                .map_err(map_sqlx_error)?;
        Ok(count > 0)
    }

    pub async fn get_pending_rule_run(
        &self,
        idempotency_key: &str,
    ) -> StoreResult<Option<PendingRuleRun>> {
        let row = sqlx::query(
            "SELECT idempotency_key, rule_id, rule_name, hook, trigger_ref, actions_json, cascade_guard_json, occurred_at
             FROM rule_pending_runs
             WHERE idempotency_key = ?",
        )
        .bind(idempotency_key)
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        row.as_ref().map(parse_pending_rule_run_row).transpose()
    }

    /// Persists a frozen action list for an in-flight rule run if not already stored,
    /// returning the canonical stored row so crash retries replay the exact same actions.
    pub async fn upsert_pending_rule_run(
        &self,
        run: &PendingRuleRun,
    ) -> StoreResult<PendingRuleRun> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        sqlx::query(
            "INSERT OR IGNORE INTO rule_pending_runs (
                idempotency_key, rule_id, rule_name, hook, trigger_ref, actions_json, cascade_guard_json, occurred_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&run.idempotency_key)
        .bind(&run.rule_id)
        .bind(&run.rule_name)
        .bind(&run.hook)
        .bind(&run.trigger_ref)
        .bind(&run.actions_json)
        .bind(&run.cascade_guard_json)
        .bind(fmt_dt(run.occurred_at))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let row = sqlx::query(
            "SELECT idempotency_key, rule_id, rule_name, hook, trigger_ref, actions_json, cascade_guard_json, occurred_at
             FROM rule_pending_runs
             WHERE idempotency_key = ?",
        )
        .bind(&run.idempotency_key)
        .fetch_one(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        let stored = parse_pending_rule_run_row(&row)?;
        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(stored)
    }

    pub async fn list_pending_rule_runs(&self) -> StoreResult<Vec<PendingRuleRun>> {
        let rows = sqlx::query(
            "SELECT idempotency_key, rule_id, rule_name, hook, trigger_ref, actions_json, cascade_guard_json, occurred_at
             FROM rule_pending_runs
             ORDER BY occurred_at ASC, idempotency_key ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_pending_rule_run_row).collect()
    }

    /// Atomically records the completed rule execution and clears any matching pending outbox row.
    pub async fn complete_pending_rule_run(
        &self,
        input: NewRuleExecution,
    ) -> StoreResult<RuleExecutionRecord> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(map_sqlx_error)?;

        let id = new_id();
        sqlx::query(
            "INSERT OR IGNORE INTO rule_executions (
                id, rule_id, rule_name, hook, shadow, actions_json, error, idempotency_key, occurred_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.rule_id)
        .bind(&input.rule_name)
        .bind(&input.hook)
        .bind(bool_to_int(input.shadow))
        .bind(&input.actions_json)
        .bind(&input.error)
        .bind(&input.idempotency_key)
        .bind(fmt_dt(input.occurred_at))
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx_error)?;

        if let Some(ref key) = input.idempotency_key {
            sqlx::query("DELETE FROM rule_pending_runs WHERE idempotency_key = ?")
                .bind(key)
                .execute(&mut *tx)
                .await
                .map_err(map_sqlx_error)?;
        }

        let record = if let Some(ref key) = input.idempotency_key {
            let row = sqlx::query(
                "SELECT id, rule_id, rule_name, hook, shadow, actions_json, error, occurred_at
                 FROM rule_executions
                 WHERE idempotency_key = ?",
            )
            .bind(key)
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx_error)?;
            parse_rule_execution_row(&row)?
        } else {
            RuleExecutionRecord {
                id,
                rule_id: input.rule_id,
                rule_name: input.rule_name,
                hook: input.hook,
                shadow: input.shadow,
                actions_json: input.actions_json,
                error: input.error,
                occurred_at: input.occurred_at,
            }
        };

        tx.commit().await.map_err(map_sqlx_error)?;
        Ok(record)
    }

    pub async fn record_rule_execution(
        &self,
        input: NewRuleExecution,
    ) -> StoreResult<RuleExecutionRecord> {
        let id = new_id();
        sqlx::query(
            "INSERT INTO rule_executions (
                id, rule_id, rule_name, hook, shadow, actions_json, error, idempotency_key, occurred_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(&input.rule_id)
        .bind(&input.rule_name)
        .bind(&input.hook)
        .bind(bool_to_int(input.shadow))
        .bind(&input.actions_json)
        .bind(&input.error)
        .bind(&input.idempotency_key)
        .bind(fmt_dt(input.occurred_at))
        .execute(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        Ok(RuleExecutionRecord {
            id,
            rule_id: input.rule_id,
            rule_name: input.rule_name,
            hook: input.hook,
            shadow: input.shadow,
            actions_json: input.actions_json,
            error: input.error,
            occurred_at: input.occurred_at,
        })
    }

    pub async fn list_rule_executions(
        &self,
        rule_id: &str,
        limit: i64,
    ) -> StoreResult<Vec<RuleExecutionRecord>> {
        let rows = sqlx::query(
            "SELECT id, rule_id, rule_name, hook, shadow, actions_json, error, occurred_at
             FROM rule_executions
             WHERE rule_id = ?
             ORDER BY occurred_at DESC, id DESC
             LIMIT ?",
        )
        .bind(rule_id)
        .bind(limit.max(1))
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx_error)?;

        rows.iter().map(parse_rule_execution_row).collect()
    }

    // -------------------------------------------------------------------------
    // Internal helpers
    // -------------------------------------------------------------------------

    async fn unique_slug(&self, table: &str, base: &str) -> StoreResult<String> {
        let query = match table {
            "areas" => "SELECT COUNT(*) FROM areas WHERE slug = ?",
            "tasks" => "SELECT COUNT(*) FROM tasks WHERE slug = ?",
            "rule_scripts" => "SELECT COUNT(*) FROM rule_scripts WHERE slug = ?",
            other => {
                return Err(StoreError::InvalidInput(format!(
                    "unsupported slug table {other}"
                )));
            }
        };

        let mut candidate = base.to_string();
        for suffix in 2..=1000 {
            let exists: i64 = sqlx::query_scalar(query)
                .bind(&candidate)
                .fetch_one(&self.pool)
                .await
                .map_err(map_sqlx_error)?;
            if exists == 0 {
                return Ok(candidate);
            }
            candidate = format!("{base}-{suffix}");
        }
        Ok(format!("{base}-{}", &new_id()[..8]))
    }
}

// =============================================================================
// Formatting & row parsing helpers
// =============================================================================

fn new_id() -> String {
    Uuid::now_v7().to_string()
}

fn bool_to_int(b: bool) -> i64 {
    if b { 1 } else { 0 }
}

fn fmt_dt(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::Micros, true)
}

fn parse_dt(s: &str) -> StoreResult<DateTime<Utc>> {
    Ok(DateTime::parse_from_rfc3339(s)?.with_timezone(&Utc))
}

fn fmt_date(d: NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

fn parse_date(s: &str) -> StoreResult<NaiveDate> {
    Ok(NaiveDate::parse_from_str(s, "%Y-%m-%d")?)
}

fn event_kind_to_str(kind: TaskEventKind) -> &'static str {
    match kind {
        TaskEventKind::Created => "created",
        TaskEventKind::Completed => "completed",
        TaskEventKind::Skipped => "skipped",
        TaskEventKind::Snoozed => "snoozed",
        TaskEventKind::Unsnoozed => "unsnoozed",
        TaskEventKind::RuleTriggered => "rule_triggered",
    }
}

fn str_to_event_kind(s: &str) -> StoreResult<TaskEventKind> {
    match s {
        "created" => Ok(TaskEventKind::Created),
        "completed" => Ok(TaskEventKind::Completed),
        "skipped" => Ok(TaskEventKind::Skipped),
        "snoozed" => Ok(TaskEventKind::Snoozed),
        "unsnoozed" => Ok(TaskEventKind::Unsnoozed),
        "rule_triggered" => Ok(TaskEventKind::RuleTriggered),
        other => Err(StoreError::InvalidInput(format!(
            "unknown task_event kind: {other}"
        ))),
    }
}

fn rule_mode_to_str(mode: RuleMode) -> &'static str {
    match mode {
        RuleMode::Enabled => "enabled",
        RuleMode::Shadow => "shadow",
        RuleMode::Disabled => "disabled",
    }
}

fn str_to_rule_mode(s: &str) -> StoreResult<RuleMode> {
    match s {
        "enabled" => Ok(RuleMode::Enabled),
        "shadow" => Ok(RuleMode::Shadow),
        "disabled" => Ok(RuleMode::Disabled),
        other => Err(StoreError::InvalidInput(format!(
            "unknown rule mode: {other}"
        ))),
    }
}

fn normalize_email(raw: Option<String>) -> Option<String> {
    raw.map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
}

fn parse_user_record(row: &SqliteRow) -> StoreResult<UserRecord> {
    let created_raw: String = row.try_get("created_at")?;
    let user = User {
        id: row.try_get("id")?,
        username: row.try_get("username")?,
        display_name: row.try_get("display_name")?,
        email: row.try_get("email")?,
        accent_color: row.try_get("accent_color")?,
        is_admin: row.try_get::<i64, _>("is_admin")? != 0,
        disabled: row.try_get::<i64, _>("disabled")? != 0,
        created_at: parse_dt(&created_raw)?,
    };
    Ok(UserRecord {
        user,
        password_hash: row.try_get("password_hash")?,
        oidc_sub: row.try_get("oidc_sub")?,
    })
}

fn parse_session_row(row: &SqliteRow) -> StoreResult<SessionRecord> {
    let expires_raw: String = row.try_get("expires_at")?;
    let created_raw: String = row.try_get("created_at")?;
    Ok(SessionRecord {
        id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        token_hash: row.try_get("token_hash")?,
        expires_at: parse_dt(&expires_raw)?,
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_api_token_row(row: &SqliteRow) -> StoreResult<ApiToken> {
    let last_used_raw: Option<String> = row.try_get("last_used_at")?;
    let created_raw: String = row.try_get("created_at")?;
    Ok(ApiToken {
        id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        name: row.try_get("name")?,
        prefix: row.try_get("prefix")?,
        last_used_at: last_used_raw.as_deref().map(parse_dt).transpose()?,
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_area_row(row: &SqliteRow) -> StoreResult<Area> {
    let created_raw: String = row.try_get("created_at")?;
    Ok(Area {
        id: row.try_get("id")?,
        slug: row.try_get("slug")?,
        name: row.try_get("name")?,
        icon: row.try_get("icon")?,
        color: row.try_get("color")?,
        sort_order: row.try_get("sort_order")?,
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_task_row(row: &SqliteRow) -> StoreResult<Task> {
    let ownership_raw: String = row.try_get("ownership_json")?;
    let schedule_raw: String = row.try_get("schedule_json")?;
    let modifiers_raw: String = row.try_get("modifiers_json")?;
    let snoozed_raw: Option<String> = row.try_get("snoozed_until")?;
    let override_raw: Option<String> = row.try_get("due_override_at")?;
    let override_json_raw: Option<String> = row.try_get("due_override_json")?;
    let ownership_anchor_event_id: Option<String> = row.try_get("ownership_anchor_event_id")?;
    let archived_raw: Option<String> = row.try_get("archived_at")?;
    let created_raw: String = row.try_get("created_at")?;
    let updated_raw: String = row.try_get("updated_at")?;

    let due_override_at = override_raw.as_deref().map(parse_dt).transpose()?;
    let due_override: Option<DueOverride> = match override_json_raw.as_deref() {
        Some(raw) => Some(serde_json::from_str(raw)?),
        None => due_override_at.map(|at| DueOverride::At { at }),
    };

    Ok(Task {
        id: row.try_get("id")?,
        slug: row.try_get("slug")?,
        title: row.try_get("title")?,
        notes: row.try_get("notes")?,
        area_id: row.try_get("area_id")?,
        ownership: serde_json::from_str(&ownership_raw)?,
        schedule: serde_json::from_str(&schedule_raw)?,
        modifiers: serde_json::from_str(&modifiers_raw)?,
        paused: row.try_get::<i64, _>("paused")? != 0,
        snoozed_until: snoozed_raw.as_deref().map(parse_dt).transpose()?,
        due_override_at,
        due_override,
        ownership_anchor_event_id,
        archived_at: archived_raw.as_deref().map(parse_dt).transpose()?,
        created_at: parse_dt(&created_raw)?,
        updated_at: parse_dt(&updated_raw)?,
    })
}

fn parse_task_event_row(row: &SqliteRow) -> StoreResult<TaskEvent> {
    let kind_raw: String = row.try_get("kind")?;
    let occurred_raw: String = row.try_get("occurred_at")?;
    let for_occ_raw: Option<String> = row.try_get("for_occurrence_date")?;
    let undone_raw: Option<String> = row.try_get("undone_at")?;

    Ok(TaskEvent {
        id: row.try_get("id")?,
        task_id: row.try_get("task_id")?,
        task_title: row.try_get("task_title")?,
        kind: str_to_event_kind(&kind_raw)?,
        actor_user_id: row.try_get("actor_user_id")?,
        occurred_at: parse_dt(&occurred_raw)?,
        for_occurrence_date: for_occ_raw.as_deref().map(parse_date).transpose()?,
        note: row.try_get("note")?,
        undone_at: undone_raw.as_deref().map(parse_dt).transpose()?,
    })
}

fn parse_away_period_row(row: &SqliteRow) -> StoreResult<AwayPeriod> {
    let start_raw: String = row.try_get("start_date")?;
    let end_raw: String = row.try_get("end_date")?;
    let created_raw: String = row.try_get("created_at")?;

    Ok(AwayPeriod {
        id: row.try_get("id")?,
        label: row.try_get("label")?,
        start_date: parse_date(&start_raw)?,
        end_date: parse_date(&end_raw)?,
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_rule_script_row(row: &SqliteRow) -> StoreResult<RuleScript> {
    let mode_raw: String = row.try_get("mode")?;
    let created_raw: String = row.try_get("created_at")?;
    let updated_raw: String = row.try_get("updated_at")?;

    Ok(RuleScript {
        id: row.try_get("id")?,
        slug: row.try_get("slug")?,
        name: row.try_get("name")?,
        description: row.try_get("description")?,
        mode: str_to_rule_mode(&mode_raw)?,
        source: row.try_get("source")?,
        current_revision_id: row.try_get("current_revision_id")?,
        created_at: parse_dt(&created_raw)?,
        updated_at: parse_dt(&updated_raw)?,
    })
}

fn parse_rule_revision_row(row: &SqliteRow) -> StoreResult<RuleRevision> {
    let created_raw: String = row.try_get("created_at")?;
    Ok(RuleRevision {
        id: row.try_get("id")?,
        rule_id: row.try_get("rule_id")?,
        revision_number: row.try_get("revision_number")?,
        source: row.try_get("source")?,
        summary: row.try_get("summary")?,
        author_user_id: row.try_get("author_user_id")?,
        created_at: parse_dt(&created_raw)?,
    })
}

fn parse_rule_execution_row(row: &SqliteRow) -> StoreResult<RuleExecutionRecord> {
    let occurred_raw: String = row.try_get("occurred_at")?;
    Ok(RuleExecutionRecord {
        id: row.try_get("id")?,
        rule_id: row.try_get("rule_id")?,
        rule_name: row.try_get("rule_name")?,
        hook: row.try_get("hook")?,
        shadow: row.try_get::<i64, _>("shadow")? != 0,
        actions_json: row.try_get("actions_json")?,
        error: row.try_get("error")?,
        occurred_at: parse_dt(&occurred_raw)?,
    })
}

fn parse_pending_rule_run_row(row: &SqliteRow) -> StoreResult<PendingRuleRun> {
    let occurred_raw: String = row.try_get("occurred_at")?;
    Ok(PendingRuleRun {
        idempotency_key: row.try_get("idempotency_key")?,
        rule_id: row.try_get("rule_id")?,
        rule_name: row.try_get("rule_name")?,
        hook: row.try_get("hook")?,
        trigger_ref: row.try_get("trigger_ref")?,
        actions_json: row.try_get("actions_json")?,
        cascade_guard_json: row.try_get("cascade_guard_json")?,
        occurred_at: parse_dt(&occurred_raw)?,
    })
}

#[cfg(test)]
mod tests {
    use chrono::Duration as ChronoDuration;
    use horologia_core::{
        CalendarDuration, DurationUnit, PreferredDays, Schedule, SnapMode, TaskModifiers, Weekday,
    };

    use super::*;

    fn date(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[tokio::test]
    async fn household_settings_users_sessions_and_tokens() {
        let store = Store::connect_in_memory().await.unwrap();

        let settings = store.get_household_settings().await.unwrap();
        assert_eq!(settings.name, "Our Home");
        assert_eq!(settings.timezone, "UTC");

        let updated = store
            .update_household_settings(Some("Maple House"), Some("America/Los_Angeles"))
            .await
            .unwrap();
        assert_eq!(updated.name, "Maple House");
        assert_eq!(updated.timezone, "America/Los_Angeles");

        let alice = store
            .create_user(NewUser {
                username: "alice".into(),
                display_name: "Alice".into(),
                email: Some("Alice@Example.com".into()),
                password_hash: Some("hash1".into()),
                oidc_sub: Some("oidc-alice".into()),
                accent_color: "#3b82f6".into(),
                is_admin: true,
            })
            .await
            .unwrap();
        assert_eq!(alice.email.as_deref(), Some("alice@example.com"));
        assert!(!alice.disabled);
        assert_eq!(store.count_users().await.unwrap(), 1);
        assert_eq!(
            store
                .get_user_by_email("ALICE@example.com")
                .await
                .unwrap()
                .unwrap()
                .user
                .id,
            alice.id
        );
        assert_eq!(
            store
                .get_user_by_oidc_sub("oidc-alice")
                .await
                .unwrap()
                .unwrap()
                .user
                .id,
            alice.id
        );

        // Duplicate username -> Conflict
        let dup = store
            .create_user(NewUser {
                username: "alice".into(),
                display_name: "Alice 2".into(),
                email: None,
                password_hash: None,
                oidc_sub: None,
                accent_color: "#000000".into(),
                is_admin: false,
            })
            .await;
        assert!(matches!(dup, Err(StoreError::Conflict(_))));

        // Duplicate email -> Conflict
        let dup_email = store
            .create_user(NewUser {
                username: "alice2".into(),
                display_name: "Alice 2".into(),
                email: Some("alice@example.com".into()),
                password_hash: None,
                oidc_sub: None,
                accent_color: "#000000".into(),
                is_admin: false,
            })
            .await;
        assert!(matches!(dup_email, Err(StoreError::Conflict(_))));

        // Sessions
        let now = Utc::now();
        let sess = store
            .create_session(&alice.id, "sess-hash-1", now + ChronoDuration::hours(24))
            .await
            .unwrap();
        assert_eq!(sess.user_id, alice.id);
        let found = store
            .get_user_by_session_token_hash("sess-hash-1", now)
            .await
            .unwrap();
        assert_eq!(found.unwrap().id, alice.id);

        // Expired session returns None
        let expired = store
            .get_user_by_session_token_hash("sess-hash-1", now + ChronoDuration::hours(25))
            .await
            .unwrap();
        assert!(expired.is_none());

        // API tokens
        let tok = store
            .create_api_token(&alice.id, "iOS Widget", "hor_abc1", "tok-hash-1")
            .await
            .unwrap();
        let (tok_user, tok_rec) = store
            .get_user_by_api_token_hash("tok-hash-1")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(tok_user.id, alice.id);
        assert_eq!(tok_rec.id, tok.id);
        store.touch_api_token_last_used(&tok.id, now).await.unwrap();
        let listed = store.list_api_tokens(&alice.id).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].last_used_at.is_some());

        // Deleting user cascades to sessions and api_tokens
        assert!(store.delete_user(&alice.id).await.unwrap());
        assert!(
            store
                .get_session_by_token_hash("sess-hash-1")
                .await
                .unwrap()
                .is_none()
        );
        assert!(
            store
                .get_user_by_api_token_hash("tok-hash-1")
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn areas_tasks_events_undo_and_foreign_keys() {
        let store = Store::connect_in_memory().await.unwrap();

        let user = store
            .create_user(NewUser {
                username: "bob".into(),
                display_name: "Bob".into(),
                email: None,
                password_hash: None,
                oidc_sub: None,
                accent_color: "#10b981".into(),
                is_admin: false,
            })
            .await
            .unwrap();

        let kitchen = store
            .create_area(NewArea {
                slug: None,
                name: "Kitchen".into(),
                icon: "utensils".into(),
                color: "#f59e0b".into(),
                sort_order: 1,
            })
            .await
            .unwrap();
        assert_eq!(kitchen.slug, "kitchen");

        let task = store
            .create_task(NewTask {
                slug: None,
                title: "Vacuum Kitchen".into(),
                notes: "Behind the fridge too".into(),
                area_id: Some(kitchen.id.clone()),
                ownership: Ownership::Fixed {
                    user_id: user.id.clone(),
                },
                schedule: Schedule::AfterCompletion {
                    interval: CalendarDuration {
                        count: 2,
                        unit: DurationUnit::Weeks,
                    },
                },
                modifiers: TaskModifiers {
                    preferred_days: Some(PreferredDays {
                        weekdays: vec![Weekday::Sat],
                        mode: SnapMode::Next,
                    }),
                    ..Default::default()
                },
                paused: false,
                due_override_at: None,
            })
            .await
            .unwrap();
        assert_eq!(task.slug, "vacuum-kitchen");

        // Append event and undo it
        let now = Utc::now();
        let ev = store
            .append_task_event(NewTaskEvent {
                task_id: task.id.clone(),
                task_title: task.title.clone(),
                kind: TaskEventKind::Completed,
                actor_user_id: Some(user.id.clone()),
                occurred_at: now,
                for_occurrence_date: Some(date(2026, 5, 1)),
                note: Some("Sparkling clean".into()),
            })
            .await
            .unwrap();
        assert!(ev.undone_at.is_none());

        let active = store.list_all_active_events().await.unwrap();
        assert_eq!(active.len(), 1);

        let undone = store
            .undo_task_event(&ev.id, now + ChronoDuration::minutes(2))
            .await
            .unwrap();
        assert!(undone.undone_at.is_some());
        assert!(store.list_all_active_events().await.unwrap().is_empty());

        // Deleting area sets task.area_id = NULL (ON DELETE SET NULL)
        assert!(store.delete_area(&kitchen.id).await.unwrap());
        let reloaded = store.get_task(&task.id).await.unwrap().unwrap();
        assert_eq!(reloaded.area_id, None);

        // Deleting task cascades to task_events (ON DELETE CASCADE)
        assert!(store.delete_task(&task.id).await.unwrap());
        assert!(store.get_task_event(&ev.id).await.unwrap().is_none());

        // Foreign key enforcement rejects event for nonexistent task
        let bad_ev = store
            .append_task_event(NewTaskEvent {
                task_id: "missing-task".into(),
                task_title: "Ghost".into(),
                kind: TaskEventKind::Completed,
                actor_user_id: None,
                occurred_at: now,
                for_occurrence_date: None,
                note: None,
            })
            .await;
        assert!(matches!(bad_ev, Err(StoreError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn away_periods_crud_and_validation() {
        let store = Store::connect_in_memory().await.unwrap();

        let bad = store
            .create_away_period("Backwards", date(2026, 8, 10), date(2026, 8, 5))
            .await;
        assert!(matches!(bad, Err(StoreError::InvalidInput(_))));

        let trip = store
            .create_away_period("Japan trip", date(2026, 12, 15), date(2026, 12, 28))
            .await
            .unwrap();
        let updated = store
            .update_away_period(
                &trip.id,
                UpdateAwayPeriod {
                    label: Some("Tokyo & Kyoto".into()),
                    end_date: Some(date(2026, 12, 30)),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(updated.label, "Tokyo & Kyoto");
        assert_eq!(updated.end_date, date(2026, 12, 30));

        assert_eq!(store.list_away_periods().await.unwrap().len(), 1);
        assert!(store.delete_away_period(&trip.id).await.unwrap());
        assert!(store.list_away_periods().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn rule_revisions_rollback_and_execution_idempotency() {
        let store = Store::connect_in_memory().await.unwrap();

        let (rule, rev1) = store
            .create_rule(NewRuleScript {
                slug: None,
                name: "Bedsheets Handoff".into(),
                description: "Prompt fresh sheets after washing".into(),
                mode: RuleMode::Shadow,
                source: "def on_complete(ctx, event):\n    return []\n".into(),
                summary: "Initial draft".into(),
                author_user_id: None,
            })
            .await
            .unwrap();
        assert_eq!(rev1.revision_number, 1);
        assert_eq!(rule.current_revision_id, rev1.id);

        // Update source -> creates revision #2
        let (rule_v2, rev2_opt) = store
            .update_rule(
                &rule.id,
                UpdateRuleScript {
                    mode: Some(RuleMode::Enabled),
                    source: Some("def on_complete(ctx, event):\n    return [schedule_task('sheets', ctx.today())]\n".into()),
                    summary: Some("Schedule fresh sheets".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        let rev2 = rev2_opt.unwrap();
        assert_eq!(rev2.revision_number, 2);
        assert_eq!(rule_v2.current_revision_id, rev2.id);
        assert_eq!(rule_v2.mode, RuleMode::Enabled);

        // Rollback to rev1 -> appends immutable revision #3 with rev1's source
        let (rule_v3, rev3) = store.rollback_rule(&rule.id, &rev1.id, None).await.unwrap();
        assert_eq!(rev3.revision_number, 3);
        assert_eq!(rev3.source, rev1.source);
        assert_eq!(rule_v3.source, rev1.source);
        assert_eq!(rule_v3.current_revision_id, rev3.id);

        let all_revs = store.list_rule_revisions(&rule.id).await.unwrap();
        assert_eq!(all_revs.len(), 3);
        assert_eq!(all_revs[0].revision_number, 3);

        // Rule execution + idempotency key
        let now = Utc::now();
        assert!(
            !store
                .has_rule_execution_idempotency_key("day-tick:2026-05-01:rule-1")
                .await
                .unwrap()
        );
        let exec = store
            .record_rule_execution(NewRuleExecution {
                rule_id: rule.id.clone(),
                rule_name: rule.name.clone(),
                hook: "on_day_tick".into(),
                shadow: false,
                actions_json: "[]".into(),
                error: None,
                idempotency_key: Some("day-tick:2026-05-01:rule-1".into()),
                occurred_at: now,
            })
            .await
            .unwrap();
        assert_eq!(exec.rule_id, rule.id);
        assert!(
            store
                .has_rule_execution_idempotency_key("day-tick:2026-05-01:rule-1")
                .await
                .unwrap()
        );

        // Duplicate idempotency key -> Conflict
        let dup_exec = store
            .record_rule_execution(NewRuleExecution {
                rule_id: rule.id.clone(),
                rule_name: rule.name.clone(),
                hook: "on_day_tick".into(),
                shadow: false,
                actions_json: "[]".into(),
                error: None,
                idempotency_key: Some("day-tick:2026-05-01:rule-1".into()),
                occurred_at: now,
            })
            .await;
        assert!(matches!(dup_exec, Err(StoreError::Conflict(_))));

        assert_eq!(
            store
                .list_rule_executions(&rule.id, 10)
                .await
                .unwrap()
                .len(),
            1
        );

        // Deleting rule cascades revisions & executions
        assert!(store.delete_rule(&rule.id).await.unwrap());
        assert!(
            store
                .list_rule_revisions(&rule.id)
                .await
                .unwrap()
                .is_empty()
        );
        assert!(
            store
                .list_rule_executions(&rule.id, 10)
                .await
                .unwrap()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn disabled_user_rejected_for_sessions_and_tokens_and_oidc_profile_linking() {
        let store = Store::connect_in_memory().await.unwrap();

        let pre = store
            .create_user(NewUser {
                username: "oidc-a1b2c3d4".into(),
                display_name: "oidc-a1b2c3d4".into(),
                email: None,
                password_hash: None,
                oidc_sub: None,
                accent_color: "#2F6F4E".into(),
                is_admin: false,
            })
            .await
            .unwrap();

        // Link OIDC profile, healing username, display_name, and backfilling email
        let linked = store
            .link_oidc_profile(
                &pre.id,
                "sub-123",
                Some("claire"),
                Some("Claire"),
                Some("Claire@Home.Local"),
            )
            .await
            .unwrap();
        assert_eq!(linked.username, "claire");
        assert_eq!(linked.display_name, "Claire");
        assert_eq!(linked.email.as_deref(), Some("claire@home.local"));

        let rec = store
            .get_user_by_oidc_sub("sub-123")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(rec.user.id, pre.id);

        // Update username + disable user
        let now = Utc::now();
        store
            .create_session(&pre.id, "sess-claire", now + ChronoDuration::hours(1))
            .await
            .unwrap();
        store
            .create_api_token(&pre.id, "CLI", "horo_1234", "tok-claire")
            .await
            .unwrap();

        assert!(
            store
                .get_user_by_session_token_hash("sess-claire", now)
                .await
                .unwrap()
                .is_some()
        );
        assert!(
            store
                .get_user_by_api_token_hash("tok-claire")
                .await
                .unwrap()
                .is_some()
        );

        let updated = store
            .update_user(
                &pre.id,
                UpdateUser {
                    username: Some("claire_m".into()),
                    disabled: Some(true),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(updated.username, "claire_m");
        assert!(updated.disabled);

        // Both session and API token lookups reject disabled users
        assert!(
            store
                .get_user_by_session_token_hash("sess-claire", now)
                .await
                .unwrap()
                .is_none()
        );
        assert!(
            store
                .get_user_by_api_token_hash("tok-claire")
                .await
                .unwrap()
                .is_none()
        );

        // Re-enabling restores access
        let reenabled = store
            .update_user(
                &pre.id,
                UpdateUser {
                    disabled: Some(false),
                    email: Some(None),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert!(!reenabled.disabled);
        assert_eq!(reenabled.email, None);
        assert!(
            store
                .get_user_by_session_token_hash("sess-claire", now)
                .await
                .unwrap()
                .is_some()
        );
    }
}
