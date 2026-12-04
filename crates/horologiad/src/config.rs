use std::path::PathBuf;

use clap::Parser;
use horologia_agent::{AgentAutonomy, AgentConfig};

use crate::oidc::OidcConfig;

/// CLI arguments and environment configuration for `horologiad`.
#[derive(Debug, Clone, Parser)]
#[command(
    name = "horologiad",
    version,
    about = "Horologia household task and automation server"
)]
pub struct Config {
    /// Socket address to listen on (e.g. 0.0.0.0:8080)
    #[arg(long, env = "HOROLOGIA_ADDR", default_value = "127.0.0.1:8080")]
    pub addr: String,

    /// Path to SQLite database file or `sqlite:` connection URL
    #[arg(long, env = "HOROLOGIA_DB", default_value = "horologia.db")]
    pub db: String,

    /// Optional directory containing built static web SPA assets
    #[arg(long, env = "HOROLOGIA_WEB_DIR")]
    pub web_dir: Option<PathBuf>,

    /// Optional public base URL (e.g. https://horologia.example.com)
    #[arg(long, env = "HOROLOGIA_PUBLIC_URL")]
    pub public_url: Option<String>,

    /// Optional OIDC issuer URL (e.g. https://auth.example.com)
    #[arg(long, env = "HOROLOGIA_OIDC_ISSUER")]
    pub oidc_issuer: Option<String>,

    /// Optional OIDC client ID
    #[arg(long, env = "HOROLOGIA_OIDC_CLIENT_ID")]
    pub oidc_client_id: Option<String>,

    /// Optional OIDC client secret
    #[arg(long, env = "HOROLOGIA_OIDC_CLIENT_SECRET")]
    pub oidc_client_secret: Option<String>,

    /// Optional OIDC callback redirect URL (defaults to `{public_url}/app/auth/oidc/callback`)
    #[arg(long, env = "HOROLOGIA_OIDC_REDIRECT_URL")]
    pub oidc_redirect_url: Option<String>,

    /// Display label for the OIDC provider button (e.g. Authelia)
    #[arg(long, env = "HOROLOGIA_OIDC_LABEL", default_value = "SSO")]
    pub oidc_label: String,

    /// Automatically redirect unauthenticated browsers to OIDC login
    #[arg(
        long,
        env = "HOROLOGIA_OIDC_AUTO_REDIRECT",
        default_value_t = false,
        action = clap::ArgAction::Set
    )]
    pub oidc_auto_redirect: bool,

    /// Automatically create a new household member on first OIDC sign-in (when false, admins must pre-add users)
    #[arg(
        long,
        env = "HOROLOGIA_OIDC_AUTO_REGISTER",
        default_value_t = true,
        action = clap::ArgAction::Set
    )]
    pub oidc_auto_register: bool,

    /// Allow local username/password authentication and initial password setup
    #[arg(
        long,
        env = "HOROLOGIA_PASSWORD_AUTH_ENABLED",
        default_value_t = true,
        action = clap::ArgAction::Set
    )]
    pub password_auth_enabled: bool,

    /// Optional OpenAI-compatible base URL for the embedded AI Steward (e.g. http://127.0.0.1:14000/v1)
    #[arg(long, env = "HOROLOGIA_AGENT_BASE_URL")]
    pub agent_base_url: Option<String>,

    /// Optional API key for the embedded AI Steward
    #[arg(long, env = "HOROLOGIA_AGENT_API_KEY")]
    pub agent_api_key: Option<String>,

    /// Default model name for the embedded AI Steward
    #[arg(long, env = "HOROLOGIA_AGENT_MODEL")]
    pub agent_model: Option<String>,

    /// Optional lightweight model for auto-generating Steward session titles
    #[arg(long, env = "HOROLOGIA_AGENT_TITLE_MODEL")]
    pub agent_title_model: Option<String>,

    /// Steward mutation mode: "propose" (default, approval cards) or "direct" (apply immediately)
    #[arg(long, env = "HOROLOGIA_AGENT_AUTONOMY", default_value = "propose")]
    pub agent_autonomy: String,
}

impl Config {
    /// Normalizes `--db` into a valid `sqlx` SQLite connection URL.
    pub fn db_url(&self) -> String {
        normalize_db_url(&self.db)
    }

    /// Whether session cookies should carry the `Secure` attribute.
    pub fn secure_cookies(&self) -> bool {
        let is_https = |u: &str| u.trim().to_ascii_lowercase().starts_with("https://");
        self.public_url.as_deref().is_some_and(is_https)
            || self
                .oidc_config()
                .is_some_and(|cfg| is_https(&cfg.redirect_url))
    }

    /// Builds an [`OidcConfig`] when all required OIDC parameters are present and non-empty.
    pub fn oidc_config(&self) -> Option<OidcConfig> {
        let issuer_url = non_empty(self.oidc_issuer.as_deref())?;
        let client_id = non_empty(self.oidc_client_id.as_deref())?;
        let redirect_url = non_empty(self.oidc_redirect_url.as_deref()).or_else(|| {
            non_empty(self.public_url.as_deref())
                .map(|base| format!("{}/app/auth/oidc/callback", base.trim_end_matches('/')))
        })?;
        let client_secret = non_empty(self.oidc_client_secret.as_deref());

        Some(OidcConfig {
            issuer_url,
            client_id,
            client_secret,
            redirect_url,
        })
    }

    /// Builds an [`AgentConfig`] when base URL, API key, and default model are configured.
    pub fn agent_config(&self) -> Option<AgentConfig> {
        let base_url = non_empty(self.agent_base_url.as_deref())?;
        let api_key = non_empty(self.agent_api_key.as_deref())?;
        let model = non_empty(self.agent_model.as_deref())?;
        let title_model = non_empty(self.agent_title_model.as_deref());
        let autonomy = match self.agent_autonomy.trim().to_ascii_lowercase().as_str() {
            "direct" => AgentAutonomy::Direct,
            _ => AgentAutonomy::Propose,
        };
        Some(AgentConfig {
            base_url,
            api_key,
            model,
            title_model,
            autonomy,
            max_turns: 10,
        })
    }
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

/// Converts a plain file path or `:memory:` into a `sqlite:` connection URL, leaving
/// existing `sqlite:` URLs untouched.
pub fn normalize_db_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed == ":memory:" {
        return "sqlite::memory:".to_string();
    }
    if trimmed.starts_with("sqlite:") {
        return trimmed.to_string();
    }
    format!("sqlite://{trimmed}?mode=rwc")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_sqlite_urls_and_paths() {
        assert_eq!(
            normalize_db_url("horologia.db"),
            "sqlite://horologia.db?mode=rwc"
        );
        assert_eq!(
            normalize_db_url("/var/lib/horologia/horologia.db"),
            "sqlite:///var/lib/horologia/horologia.db?mode=rwc"
        );
        assert_eq!(
            normalize_db_url("sqlite://custom.db?mode=rwc"),
            "sqlite://custom.db?mode=rwc"
        );
        assert_eq!(normalize_db_url(":memory:"), "sqlite::memory:");
        assert_eq!(normalize_db_url("sqlite::memory:"), "sqlite::memory:");
    }
}
