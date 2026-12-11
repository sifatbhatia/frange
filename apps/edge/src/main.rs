use std::net::SocketAddr;

use hermes_edge::config::EdgeConfig;
use hermes_edge::health::spawn_health_probe;
use hermes_edge::photon::spawn_photon_connector;
use hermes_edge::sse::spawn_upstream_sse_relay;
use hermes_edge::{build_router, AppState};
use tracing::info;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "hermes_edge=info".into()),
        )
        .init();

    let cfg = EdgeConfig::from_env();
    let bind_addr: SocketAddr = format!("{}:{}", cfg.host, cfg.port)
        .parse()
        .expect("valid HERMES_EDGE_HOST:HERMES_EDGE_PORT");

    if cfg.token.is_empty() {
        tracing::warn!(
            "No bearer token found in {}/bridge.json or HERMES_FRANGE_TOKEN",
            cfg.companion_dir.display()
        );
    }

    let state = AppState::new(cfg.clone());
    spawn_health_probe(
        state.health.clone(),
        state.sse.clone(),
        state.swr.clone(),
        state.client.clone(),
        cfg.upstream_base.clone(),
        cfg.token.clone(),
    );
    spawn_upstream_sse_relay(
        state.sse.clone(),
        state.swr.clone(),
        state.client.clone(),
        cfg.upstream_base.clone(),
        cfg.token.clone(),
    );
    if let Some(q) = &state.photon_queue {
        spawn_photon_connector(
            state.photon_config.clone(),
            q.clone(),
            state.client.clone(),
            cfg.upstream_base.clone(),
            cfg.token.clone(),
        );
    }

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .expect("bind hermes-edge listener");
    info!(
        "hermes-edge v{} listening on http://{} -> upstream {}",
        env!("CARGO_PKG_VERSION"),
        bind_addr,
        cfg.upstream_base
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("serve hermes-edge");
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    info!("hermes-edge shutting down cleanly");
}
