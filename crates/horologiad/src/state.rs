use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;

use chrono_tz::Tz;
use horologia_agent::AgentConfig;
use horologia_core::HouseholdSettings;
use horologia_store::Store;

use crate::agent_runs::AgentRunRegistry;
use crate::error::AppResult;
use crate::oidc::OidcService;

/// Shared application state injected into Axum handlers.
#[derive(Clone)]
pub struct AppState {
    pub store: Store,
    pub oidc: Option<Arc<OidcService>>,
    pub oidc_label: String,
    pub oidc_auto_redirect: bool,
    pub oidc_auto_register: bool,
    pub password_auth_enabled: bool,
    pub secure_cookies: bool,
    pub public_origin: Option<String>,
    pub web_dir: Option<PathBuf>,
    pub version: String,
    pub agent_config: Option<AgentConfig>,
    pub agent_runs: Arc<AgentRunRegistry>,
}

impl AppState {
    pub fn new(store: Store) -> Self {
        Self {
            store,
            oidc: None,
            oidc_label: "SSO".to_string(),
            oidc_auto_redirect: false,
            oidc_auto_register: true,
            password_auth_enabled: true,
            secure_cookies: false,
            public_origin: None,
            web_dir: None,
            version: env!("CARGO_PKG_VERSION").to_string(),
            agent_config: None,
            agent_runs: Arc::new(AgentRunRegistry::new()),
        }
    }

    pub fn with_agent_config(mut self, agent_config: Option<AgentConfig>) -> Self {
        self.agent_config = agent_config;
        self
    }

    pub fn with_public_url(mut self, public_url: Option<&str>) -> Self {
        self.public_origin = public_url.and_then(extract_origin);
        self
    }

    pub fn with_oidc(mut self, oidc: Option<Arc<OidcService>>) -> Self {
        self.oidc = oidc;
        self
    }

    pub fn with_oidc_auto_register(mut self, oidc_auto_register: bool) -> Self {
        self.oidc_auto_register = oidc_auto_register;
        self
    }

    pub fn with_auth_policy(
        mut self,
        oidc_label: String,
        oidc_auto_redirect: bool,
        password_auth_enabled: bool,
        secure_cookies: bool,
    ) -> Self {
        self.oidc_label = if oidc_label.trim().is_empty() {
            "SSO".to_string()
        } else {
            oidc_label.trim().to_string()
        };
        self.oidc_auto_redirect = oidc_auto_redirect;
        self.password_auth_enabled = password_auth_enabled;
        self.secure_cookies = secure_cookies;
        self
    }

    pub fn with_web_dir(mut self, web_dir: Option<PathBuf>) -> Self {
        self.web_dir = web_dir;
        self
    }

    /// Loads household settings and parses its configured IANA timezone (falling back to UTC if invalid).
    pub async fn household_with_tz(&self) -> AppResult<(HouseholdSettings, Tz)> {
        let settings = self.store.get_household_settings().await?;
        let tz = Tz::from_str(&settings.timezone).unwrap_or(chrono_tz::UTC);
        Ok((settings, tz))
    }
}

/// Extracts normalized `scheme://host[:port]` origin from a URL string,
/// omitting default ports (`:80` for `http`, `:443` for `https`).
pub fn extract_origin(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let (scheme, rest) = trimmed.split_once("://")?;
    let scheme_lower = scheme.to_ascii_lowercase();
    let default_port = match scheme_lower.as_str() {
        "http" => "80",
        "https" => "443",
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?.trim();
    if authority.is_empty() {
        return None;
    }
    let authority_lower = authority.to_ascii_lowercase();
    let normalized = if authority_lower.starts_with('[') {
        match authority_lower.rsplit_once("]:") {
            Some((host, port)) if port == default_port => format!("{host}]"),
            _ => authority_lower,
        }
    } else {
        match authority_lower.rsplit_once(':') {
            Some((host, port)) if port == default_port && !host.is_empty() => host.to_string(),
            _ => authority_lower,
        }
    };
    Some(format!("{scheme_lower}://{normalized}"))
}
