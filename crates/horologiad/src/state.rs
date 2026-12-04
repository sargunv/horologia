use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;

use chrono_tz::Tz;
use horologia_core::HouseholdSettings;
use horologia_store::Store;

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
    pub web_dir: Option<PathBuf>,
    pub version: String,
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
            web_dir: None,
            version: env!("CARGO_PKG_VERSION").to_string(),
        }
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
