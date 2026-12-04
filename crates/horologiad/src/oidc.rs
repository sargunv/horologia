use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;

use chrono::{DateTime, Duration, Utc};
use openidconnect::core::{
    CoreAuthenticationFlow, CoreClient, CoreProviderMetadata, CoreUserInfoClaims,
};
use openidconnect::{
    AccessTokenHash, AsyncHttpClient, AuthorizationCode, ClientId, ClientSecret, CsrfToken,
    HttpRequest, HttpResponse, IssuerUrl, Nonce, OAuth2TokenResponse, PkceCodeChallenge,
    PkceCodeVerifier, RedirectUrl, Scope, TokenResponse,
};
use thiserror::Error;
use tokio::sync::{Mutex, OnceCell};
use tracing::warn;

use crate::auth::{generate_random_hex, sha256_hex};
use crate::error::{AppError, AppResult};

const OIDC_STATE_TTL_MINUTES: i64 = 10;

#[derive(Debug, Clone)]
pub struct OidcConfig {
    pub issuer_url: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub redirect_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OidcIdentity {
    pub subject: String,
    pub preferred_username: Option<String>,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub email_verified: bool,
}

#[derive(Debug, Error)]
pub enum OidcHttpError {
    #[error("HTTP request failed: {0}")]
    Reqwest(#[from] reqwest::Error),
    #[error("invalid HTTP primitive: {0}")]
    InvalidHttp(String),
}

/// Async HTTP adapter around `reqwest::Client` (with redirects disabled for SSRF safety).
#[derive(Debug, Clone)]
pub struct OidcHttpClient {
    client: reqwest::Client,
}

impl OidcHttpClient {
    pub fn new() -> Result<Self, reqwest::Error> {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self { client })
    }
}

impl<'c> AsyncHttpClient<'c> for OidcHttpClient {
    type Error = OidcHttpError;
    type Future = Pin<Box<dyn Future<Output = Result<HttpResponse, Self::Error>> + Send + 'c>>;

    fn call(&'c self, request: HttpRequest) -> Self::Future {
        let client = self.client.clone();
        Box::pin(async move {
            let method = reqwest::Method::from_bytes(request.method().as_str().as_bytes())
                .map_err(|e| OidcHttpError::InvalidHttp(e.to_string()))?;
            let url = request.uri().to_string();

            let mut req_builder = client.request(method, &url);
            for (name, value) in request.headers() {
                req_builder = req_builder.header(name.as_str(), value.as_bytes());
            }
            let resp = req_builder.body(request.into_body()).send().await?;

            let status = openidconnect::http::StatusCode::from_u16(resp.status().as_u16())
                .map_err(|e| OidcHttpError::InvalidHttp(e.to_string()))?;
            let mut builder = openidconnect::http::Response::builder().status(status);
            for (name, value) in resp.headers() {
                builder = builder.header(name.as_str(), value.as_bytes());
            }
            let body = resp.bytes().await?.to_vec();
            builder
                .body(body)
                .map_err(|e| OidcHttpError::InvalidHttp(e.to_string()))
        })
    }
}

/// Mobile OIDC PKCE handoff parameters carried through an Authorization Code flow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MobileOidcHandoff {
    pub redirect_uri: String,
    pub code_challenge: String,
}

struct PendingOidcState {
    pkce_verifier: PkceCodeVerifier,
    nonce: Nonce,
    binding_hash: String,
    mobile_handoff: Option<MobileOidcHandoff>,
    expires_at: DateTime<Utc>,
}

/// Manages OIDC discovery, PKCE authorization requests, and callback verification.
pub struct OidcService {
    config: OidcConfig,
    http: OidcHttpClient,
    metadata: OnceCell<CoreProviderMetadata>,
    pending: Mutex<HashMap<String, PendingOidcState>>,
}

impl OidcService {
    pub fn new(config: OidcConfig) -> AppResult<Self> {
        // Validate URLs eagerly so misconfiguration fails cleanly.
        IssuerUrl::new(config.issuer_url.clone()).map_err(|e| {
            AppError::internal(format!(
                "Invalid OIDC issuer URL `{}`: {e}",
                config.issuer_url
            ))
        })?;
        RedirectUrl::new(config.redirect_url.clone()).map_err(|e| {
            AppError::internal(format!(
                "Invalid OIDC redirect URL `{}`: {e}",
                config.redirect_url
            ))
        })?;

        let http = OidcHttpClient::new().map_err(|e| {
            AppError::internal(format!("Failed to initialize OIDC HTTP client: {e}"))
        })?;

        Ok(Self {
            config,
            http,
            metadata: OnceCell::new(),
            pending: Mutex::new(HashMap::new()),
        })
    }

    pub fn redirect_url(&self) -> &str {
        &self.config.redirect_url
    }

    async fn provider_metadata(&self) -> AppResult<&CoreProviderMetadata> {
        self.metadata
            .get_or_try_init(|| async {
                let issuer = IssuerUrl::new(self.config.issuer_url.clone())
                    .map_err(|e| AppError::internal(format!("Invalid OIDC issuer URL: {e}")))?;
                CoreProviderMetadata::discover_async(issuer, &self.http)
                    .await
                    .map_err(|e| AppError::internal(format!("OIDC discovery failed: {e}")))
            })
            .await
    }

    /// Starts an Authorization Code + PKCE login flow and returns `(auth_url, browser_binding_token)`.
    pub async fn begin_login(
        &self,
        mobile_handoff: Option<MobileOidcHandoff>,
    ) -> AppResult<(String, String)> {
        let metadata = self.provider_metadata().await?.clone();
        let redirect_url = RedirectUrl::new(self.config.redirect_url.clone())
            .map_err(|e| AppError::internal(format!("Invalid OIDC redirect URL: {e}")))?;

        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(self.config.client_id.clone()),
            self.config.client_secret.clone().map(ClientSecret::new),
        )
        .set_redirect_uri(redirect_url);

        let (pkce_challenge, pkce_verifier) = PkceCodeChallenge::new_random_sha256();
        let (auth_url, csrf_token, nonce) = client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .add_scope(Scope::new("profile".to_string()))
            .add_scope(Scope::new("email".to_string()))
            .set_pkce_challenge(pkce_challenge)
            .url();

        let binding_token = generate_random_hex(32);
        let binding_hash = sha256_hex(&binding_token);

        let now = Utc::now();
        let mut pending = self.pending.lock().await;
        pending.retain(|_, v| v.expires_at > now);
        pending.insert(
            csrf_token.secret().to_string(),
            PendingOidcState {
                pkce_verifier,
                nonce,
                binding_hash,
                mobile_handoff,
                expires_at: now + Duration::minutes(OIDC_STATE_TTL_MINUTES),
            },
        );

        Ok((auth_url.to_string(), binding_token))
    }

    /// Completes the OIDC callback by validating browser-bound CSRF state, exchanging the code
    /// with PKCE, and verifying the returned ID token.
    pub async fn finish_callback(
        &self,
        code: &str,
        state: &str,
        binding_token: &str,
    ) -> AppResult<(OidcIdentity, Option<MobileOidcHandoff>)> {
        let provided_hash = sha256_hex(binding_token);
        let pending_entry = {
            let now = Utc::now();
            let mut pending = self.pending.lock().await;
            pending.retain(|_, v| v.expires_at > now);
            let matches = pending
                .get(state)
                .is_some_and(|e| e.binding_hash == provided_hash);
            if matches { pending.remove(state) } else { None }
        };

        let Some(entry) = pending_entry else {
            return Err(AppError::bad_request(
                "invalid_oidc_state",
                "Invalid or expired OIDC state parameter",
            ));
        };

        let metadata = self.provider_metadata().await?.clone();
        let redirect_url = RedirectUrl::new(self.config.redirect_url.clone())
            .map_err(|e| AppError::internal(format!("Invalid OIDC redirect URL: {e}")))?;

        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(self.config.client_id.clone()),
            self.config.client_secret.clone().map(ClientSecret::new),
        )
        .set_redirect_uri(redirect_url);

        let token_response = client
            .exchange_code(AuthorizationCode::new(code.to_string()))
            .map_err(|e| AppError::internal(format!("OIDC token endpoint unavailable: {e}")))?
            .set_pkce_verifier(entry.pkce_verifier)
            .request_async(&self.http)
            .await
            .map_err(|e| {
                AppError::bad_request(
                    "oidc_exchange_failed",
                    format!("Token exchange failed: {e}"),
                )
            })?;

        let id_token = token_response.id_token().ok_or_else(|| {
            AppError::bad_request(
                "oidc_missing_id_token",
                "OIDC provider did not return an ID token",
            )
        })?;

        let verifier = client.id_token_verifier();
        let claims = id_token.claims(&verifier, &entry.nonce).map_err(|e| {
            AppError::bad_request(
                "oidc_invalid_token",
                format!("ID token verification failed: {e}"),
            )
        })?;

        if let Some(expected_hash) = claims.access_token_hash() {
            let alg = id_token.signing_alg().map_err(|e| {
                AppError::bad_request("oidc_invalid_token", format!("Invalid signing alg: {e}"))
            })?;
            let key = id_token.signing_key(&verifier).map_err(|e| {
                AppError::bad_request("oidc_invalid_token", format!("Invalid signing key: {e}"))
            })?;
            let actual_hash = AccessTokenHash::from_token(token_response.access_token(), alg, key)
                .map_err(|e| {
                    AppError::bad_request(
                        "oidc_invalid_token",
                        format!("Access token hash error: {e}"),
                    )
                })?;
            if actual_hash != *expected_hash {
                return Err(AppError::bad_request(
                    "oidc_invalid_token",
                    "OIDC access token hash mismatch",
                ));
            }
        }

        let subject = claims.subject().as_str().to_string();
        let id_preferred_username = non_empty_str(claims.preferred_username().map(|u| u.as_str()));
        let id_name = non_empty_str(claims.name().and_then(|n| n.get(None)).map(|n| n.as_str()));
        let id_email = non_empty_str(claims.email().map(|e| e.as_str()));
        let id_email_verified = claims.email_verified();

        let (ui_preferred_username, ui_name, ui_email, ui_email_verified) = if id_preferred_username
            .is_none()
            || id_name.is_none()
            || id_email.is_none()
            || id_email_verified.is_none()
        {
            match client.user_info(
                token_response.access_token().clone(),
                Some(claims.subject().clone()),
            ) {
                Ok(user_info_req) => {
                    match user_info_req.request_async(&self.http).await
                        as Result<CoreUserInfoClaims, _>
                    {
                        Ok(user_info) => (
                            non_empty_str(user_info.preferred_username().map(|u| u.as_str())),
                            non_empty_str(
                                user_info
                                    .name()
                                    .and_then(|n| n.get(None))
                                    .map(|n| n.as_str()),
                            ),
                            non_empty_str(user_info.email().map(|e| e.as_str())),
                            user_info.email_verified(),
                        ),
                        Err(err) => {
                            warn!(
                                error = %err,
                                "OIDC UserInfo request failed; falling back to ID token claims"
                            );
                            (None, None, None, None)
                        }
                    }
                }
                Err(err) => {
                    warn!(
                        error = %err,
                        "OIDC provider has no UserInfo endpoint; falling back to ID token claims"
                    );
                    (None, None, None, None)
                }
            }
        } else {
            (None, None, None, None)
        };

        Ok((
            merge_oidc_identity(
                subject,
                (id_preferred_username, id_name, id_email, id_email_verified),
                (ui_preferred_username, ui_name, ui_email, ui_email_verified),
            ),
            entry.mobile_handoff,
        ))
    }
}

fn merge_oidc_identity(
    subject: String,
    id_token_claims: (Option<String>, Option<String>, Option<String>, Option<bool>),
    user_info_claims: (Option<String>, Option<String>, Option<String>, Option<bool>),
) -> OidcIdentity {
    let raw_preferred_username = id_token_claims.0.or(user_info_claims.0);
    let raw_name = id_token_claims.1.or(user_info_claims.1);
    // Pair email and email_verified strictly from the same claim source (or when both sources
    // agree on the exact same normalized address), never trusting a verification flag for a
    // different address.
    let id_email = id_token_claims.2.map(|e| e.to_ascii_lowercase());
    let ui_email = user_info_claims.2.map(|e| e.to_ascii_lowercase());
    let (email, email_verified) = match (&id_email, &ui_email) {
        (Some(ie), Some(ue)) if ie == ue => (
            Some(ie.clone()),
            id_token_claims.3.or(user_info_claims.3).unwrap_or(false),
        ),
        (Some(ie), _) => (Some(ie.clone()), id_token_claims.3.unwrap_or(false)),
        (None, Some(ue)) => (Some(ue.clone()), user_info_claims.3.unwrap_or(false)),
        (None, None) => (None, false),
    };

    let preferred_username = raw_preferred_username.or_else(|| {
        email
            .as_deref()
            .and_then(|e| e.split('@').next())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    });
    let display_name = raw_name
        .or_else(|| preferred_username.clone())
        .or_else(|| email.clone());

    OidcIdentity {
        subject,
        preferred_username,
        display_name,
        email,
        email_verified,
    }
}

fn non_empty_str(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_userinfo_when_id_token_claims_missing() {
        let merged = merge_oidc_identity(
            "sub-1".into(),
            (None, None, None, None),
            (
                Some("jdoe".into()),
                Some("Jane Doe".into()),
                Some("Jane@Example.COM".into()),
                Some(true),
            ),
        );
        assert_eq!(merged.subject, "sub-1");
        assert_eq!(merged.preferred_username.as_deref(), Some("jdoe"));
        assert_eq!(merged.display_name.as_deref(), Some("Jane Doe"));
        assert_eq!(merged.email.as_deref(), Some("jane@example.com"));
        assert!(merged.email_verified);

        // ID token claims take precedence over UserInfo, and email local-part supplies fallback username
        let fallback = merge_oidc_identity(
            "sub-2".into(),
            (None, Some("Pat".into()), None, None),
            (
                None,
                Some("Other".into()),
                Some("pat.smith@home.local".into()),
                Some(false),
            ),
        );
        assert_eq!(fallback.preferred_username.as_deref(), Some("pat.smith"));
        assert_eq!(fallback.display_name.as_deref(), Some("Pat"));
        assert_eq!(fallback.email.as_deref(), Some("pat.smith@home.local"));
        assert!(!fallback.email_verified);

        // Never borrow UserInfo email_verified=true for a different ID token email
        let mismatch = merge_oidc_identity(
            "sub-3".into(),
            (None, None, Some("unverified@example.com".into()), None),
            (None, None, Some("other@example.com".into()), Some(true)),
        );
        assert_eq!(mismatch.email.as_deref(), Some("unverified@example.com"));
        assert!(!mismatch.email_verified);
    }
}
