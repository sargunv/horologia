use std::net::SocketAddr;
use std::sync::Arc;

use anyhow::{Context, Result};
use clap::Parser;
use horologia_store::Store;
use horologiad::oidc::OidcService;
use horologiad::rules::spawn_day_tick_scheduler;
use horologiad::{AppState, Config, build_router};
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing();

    let config = Config::parse();
    let db_url = config.db_url();
    info!(addr = %config.addr, db = %db_url, "Starting horologiad");

    let store = Store::connect(&db_url)
        .await
        .with_context(|| format!("failed to connect to SQLite database `{db_url}`"))?;

    let oidc = match config.oidc_config() {
        Some(oidc_cfg) => {
            let service = OidcService::new(oidc_cfg)
                .map_err(|e| anyhow::anyhow!("failed to configure OIDC: {}", e.message))?;
            info!("OIDC authentication enabled");
            Some(Arc::new(service))
        }
        None => None,
    };

    if let Some(ref dir) = config.web_dir {
        if dir.exists() {
            info!(web_dir = %dir.display(), "Serving static web SPA assets");
        } else {
            warn!(web_dir = %dir.display(), "Configured web_dir does not exist; static serving disabled");
        }
    }

    let agent_config = config.agent_config();
    if let Some(ref cfg) = agent_config {
        info!(
            model = %cfg.model,
            autonomy = ?cfg.autonomy,
            "Embedded AI Steward enabled"
        );
    }

    let state = AppState::new(store)
        .with_oidc(oidc)
        .with_oidc_auto_register(config.oidc_auto_register)
        .with_public_url(config.public_url.as_deref())
        .with_auth_policy(
            config.oidc_label.clone(),
            config.oidc_auto_redirect,
            config.password_auth_enabled,
            config.secure_cookies(),
        )
        .with_web_dir(config.web_dir.clone())
        .with_agent_config(agent_config);

    let scheduler_handle = spawn_day_tick_scheduler(state.clone());

    let app = build_router(state);
    let addr: SocketAddr = config
        .addr
        .parse()
        .with_context(|| format!("invalid listen address `{}`", config.addr))?;

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("failed to bind {addr}"))?;

    info!(%addr, "Listening");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("HTTP server failed")?;

    scheduler_handle.abort();
    Ok(())
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("horologiad=info,tower_http=info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(true)
        .init();
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sigterm) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sigterm.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    info!("Shutdown signal received");
}
