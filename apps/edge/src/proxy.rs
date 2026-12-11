use std::sync::Arc;

use axum::body::Body;
use axum::http::{header, HeaderName, HeaderValue, Request, StatusCode};
use axum::response::{IntoResponse, Json, Response};
use bytes::Bytes;
use serde_json::json;

use crate::AppState;

fn is_hop_by_hop(name: &HeaderName) -> bool {
    let lower = name.as_str();
    matches!(
        lower,
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "host"
    )
}

pub async fn proxy_to_upstream(state: Arc<AppState>, req: Request<Body>) -> Response {
    match try_proxy_streaming(&state, req).await {
        Ok(resp) => resp,
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "error": "Hermes gateway is restarting or unreachable",
                "detail": err,
                "edge": true,
            })),
        )
            .into_response(),
    }
}

pub async fn try_proxy_streaming(state: &AppState, req: Request<Body>) -> Result<Response, String> {
    let method = req.method().clone();
    let path_and_query = req
        .uri()
        .path_and_query()
        .map(|pq| pq.as_str())
        .unwrap_or("/");
    let url = format!("{}{}", state.config.upstream_base, path_and_query);

    let mut builder = state.client.request(method, &url);
    for (name, value) in req.headers() {
        if !is_hop_by_hop(name) {
            builder = builder.header(name, value);
        }
    }
    let body_stream = req.into_body().into_data_stream();
    builder = builder.body(reqwest::Body::wrap_stream(body_stream));

    let upstream_resp = builder.send().await.map_err(|e| e.to_string())?;
    Ok(convert_upstream_response(upstream_resp))
}

pub async fn try_proxy_buffered(
    state: &AppState,
    method: axum::http::Method,
    path_and_query: &str,
    headers: &axum::http::HeaderMap,
    body: Bytes,
) -> Result<Response, String> {
    let url = format!("{}{}", state.config.upstream_base, path_and_query);
    let mut builder = state.client.request(method, &url);
    for (name, value) in headers {
        if !is_hop_by_hop(name) && name != header::CONTENT_LENGTH {
            builder = builder.header(name, value);
        }
    }
    builder = builder.body(body);
    let upstream_resp = builder.send().await.map_err(|e| e.to_string())?;
    Ok(convert_upstream_response(upstream_resp))
}

fn convert_upstream_response(upstream_resp: reqwest::Response) -> Response {
    let status = upstream_resp.status();
    let mut resp_builder = Response::builder().status(status);
    if let Some(hdrs) = resp_builder.headers_mut() {
        for (name, value) in upstream_resp.headers() {
            if !is_hop_by_hop(name) {
                hdrs.append(name, value.clone());
            }
        }
        hdrs.insert(
            HeaderName::from_static("x-hermes-edge"),
            HeaderValue::from_static("1"),
        );
    }
    let stream = upstream_resp.bytes_stream();
    resp_builder
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}
