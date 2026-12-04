pub mod auth;
pub mod config;
pub mod error;
pub mod lsp;
pub mod oidc;
pub mod routes;
pub mod rules;
pub mod state;
pub mod validation;

use axum::Router;
use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

pub use config::Config;
pub use state::AppState;

/// Builds the full Horologia Axum router, including `/api/v1`, optional static SPA serving,
/// CORS, and structured HTTP request tracing.
pub fn build_router(state: AppState) -> Router {
    let web_dir = state.web_dir.clone();

    let mut router = Router::new()
        .nest("/api/v1", routes::v1_router())
        .route(
            "/app/auth/oidc/callback",
            axum::routing::get(routes::auth::oidc_callback),
        )
        .route("/api", axum::routing::any(routes::api_not_found))
        .route("/api/{*rest}", axum::routing::any(routes::api_not_found));

    if let Some(dir) = web_dir
        && dir.exists()
    {
        let index_file = dir.join("index.html");
        let serve_dir = ServeDir::new(&dir).fallback(ServeFile::new(index_file));
        router = router.fallback_service(serve_dir);
    }

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::mirror_request())
        .allow_methods(AllowMethods::mirror_request())
        .allow_headers(AllowHeaders::mirror_request())
        .allow_credentials(true);

    router
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
}
