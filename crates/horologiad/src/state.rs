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
    pub web_dir: Option<PathBuf>,
    pub version: String,
}

impl AppState {
    pub fn new(store: Store) -> Self {
        Self {
            store,
            oidc: None,
            web_dir: None,
            version: env!("CARGO_PKG_VERSION").to_string(),
        }
    }

    pub fn with_oidc(mut self, oidc: Option<Arc<OidcService>>) -> Self {
        self.oidc = oidc;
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
