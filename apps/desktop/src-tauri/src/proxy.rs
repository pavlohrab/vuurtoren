//! The `vuurtoren-nlp:` protocol: the web app's way to the bundled language server.
//!
//! The page fetches `vuurtoren-nlp://localhost/<path>` (Windows: `http://vuurtoren-nlp.localhost/`);
//! this handler forwards the request to the sidecar on 127.0.0.1 with the secret token, so the
//! token never reaches JavaScript and no CORS setup is needed on the Python side. While the
//! sidecar is still starting, requests wait for it; analysis also waits (up to a minute and a
//! half) while the dictionary pack is being downloaded, so the first texts get dictionary lemmas.

use std::time::{Duration, Instant};

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager};

use crate::sidecar::{NlpState, TOKEN_HEADER};

pub const SCHEME: &str = "vuurtoren-nlp";
/// How long a request waits for the sidecar to come up.
const WAIT_START: Duration = Duration::from_secs(120);
/// How long `/analyze/...` waits for the dictionary download (the client gives up at 120 s).
const WAIT_DICTIONARY: Duration = Duration::from_secs(90);
/// Long jobs (PDF, translation of a whole book) are bounded by the web client's own timeout.
const FORWARD_TIMEOUT: Duration = Duration::from_secs(600);

/// The address the web app uses as its language server (`nlpBase` in `desktop_info`).
pub fn base_url() -> &'static str {
    if cfg!(windows) {
        "http://vuurtoren-nlp.localhost"
    } else {
        "vuurtoren-nlp://localhost"
    }
}

/// Only the app's own pages may use the language server. Any other site the window might show
/// sends its http(s) origin and is refused.
/// Custom-scheme pages report `tauri://localhost` or an opaque `null` origin.
pub fn origin_allowed(origin: Option<&str>, home: &str) -> bool {
    match origin {
        None | Some("null") => true,
        Some(o) => o == home || o.starts_with("tauri://"),
    }
}

fn reply(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("valid response")
}

fn detail(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    let body = serde_json::json!({ "detail": message }).to_string();
    reply(status, "application/json", body.into_bytes())
}

/// The part of the URL after the host: `/analyze/text?x=1`.
pub fn upstream_path(req: &Request<Vec<u8>>) -> String {
    req.uri()
        .path_and_query()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "/".into())
}

pub async fn handle(app: AppHandle, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok());
    if !origin_allowed(origin, &crate::home_origin(&app)) {
        return detail(StatusCode::FORBIDDEN, "Not allowed from this page.");
    }
    if req.method() == tauri::http::Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "content-type")
            .header(header::ACCESS_CONTROL_MAX_AGE, "600")
            .body(vec![])
            .expect("valid response");
    }
    let path = upstream_path(&req);
    let method = req.method().as_str().to_string();
    let content_type = req
        .headers()
        .get(header::CONTENT_TYPE)
        .map(|v| v.as_bytes().to_vec());
    forward(&app, &method, path, content_type, req.into_body()).await
}

/// What a paired phone's `/health` hears from what this computer knows of its language server:
/// `fresh` (asked just now) or `kept` (the last answer) while it runs, else why not. It neither
/// starts the language server nor waits for it: the phone asks every 15 s while Add text is open.
pub fn known_health(
    state: &NlpState,
    fresh: Option<serde_json::Value>,
    kept: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    let said =
        |status: StatusCode, message: &str| (status, serde_json::json!({ "detail": message }));
    match state {
        NlpState::Ready => match fresh.or(kept) {
            Some(h) => (StatusCode::OK, h),
            None => said(
                StatusCode::BAD_GATEWAY,
                "The language server did not answer.",
            ),
        },
        NlpState::Idle | NlpState::Starting => said(
            StatusCode::SERVICE_UNAVAILABLE,
            "The language server is still starting. Try again in a moment.",
        ),
        NlpState::Missing => said(
            StatusCode::BAD_GATEWAY,
            "This build of Vuurtoren has no language server.",
        ),
        NlpState::Failed { error } => said(StatusCode::BAD_GATEWAY, error),
    }
}

/// How long a paired phone's `/health` waits for a busy language server before it answers from
/// what is known. Shorter than the phone's own check (`COMPUTER_CHECK_SECS`, 5 s), so a busy
/// computer reads as busy, not away.
const PHONE_HEALTH_WAIT: Duration = Duration::from_secs(2);

/// A paired phone's `/health` ([`known_health`]): asks the language server only when it runs,
/// for at most [`PHONE_HEALTH_WAIT`].
pub async fn phone_health(app: &AppHandle) -> Response<Vec<u8>> {
    let state = app.state::<crate::State>();
    let (status, body) = sidecar_health(&state.sidecar, &state.client).await;
    reply(status, "application/json", body.to_string().into_bytes())
}

async fn sidecar_health(
    sidecar: &crate::sidecar::Sidecar,
    client: &reqwest::Client,
) -> (StatusCode, serde_json::Value) {
    let mut now = sidecar.state();
    let mut fresh = None;
    if now == NlpState::Ready {
        fresh = sidecar.fetch_health_within(client, PHONE_HEALTH_WAIT).await;
        // No answer: a language server that stopped is not ready, one that is busy still is.
        if fresh.is_none() {
            now = sidecar.recheck();
        }
    }
    let kept = sidecar.health.lock().unwrap().clone();
    known_health(&now, fresh, kept)
}

/// Forward one request to the language server (the page's `vuurtoren-nlp:` requests, and a
/// connected phone's `/nlp/…` on the home network). Waits for the server to start.
pub async fn forward(
    app: &AppHandle,
    method: &str,
    path: String,
    content_type: Option<Vec<u8>>,
    body: Vec<u8>,
) -> Response<Vec<u8>> {
    let state = app.state::<crate::State>();
    crate::desktop::ensure_sidecar(app);
    let started = Instant::now();
    loop {
        match state.sidecar.state() {
            NlpState::Ready => break,
            NlpState::Starting | NlpState::Idle if started.elapsed() < WAIT_START => {
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            NlpState::Missing => {
                return detail(
                    StatusCode::BAD_GATEWAY,
                    "This build of Vuurtoren has no language server.",
                )
            }
            NlpState::Failed { error } => return detail(StatusCode::BAD_GATEWAY, &error),
            _ => {
                return detail(
                    StatusCode::GATEWAY_TIMEOUT,
                    "The language server is still starting. Try again in a moment.",
                )
            }
        }
    }
    if path.starts_with("/analyze/") {
        let waiting = Instant::now();
        while state.sidecar.dictionary_busy() && waiting.elapsed() < WAIT_DICTIONARY {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if let Some(h) = state.sidecar.fetch_health(&state.client).await {
                *state.sidecar.health.lock().unwrap() = Some(h);
            }
        }
    }
    let Some(base) = state.sidecar.base() else {
        return detail(
            StatusCode::BAD_GATEWAY,
            "The language server is not running.",
        );
    };
    let method = match method {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return detail(StatusCode::METHOD_NOT_ALLOWED, "Only GET and POST."),
    };
    let mut forward = state
        .client
        .request(method, format!("{base}{path}"))
        .header(TOKEN_HEADER, &state.sidecar.token)
        .timeout(FORWARD_TIMEOUT);
    if let Some(ct) = content_type {
        forward = forward.header(reqwest::header::CONTENT_TYPE, ct);
    }
    let res = match forward.body(body).send().await {
        Ok(res) => res,
        Err(e) => {
            return detail(
                if e.is_timeout() {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                },
                &format!("The language server did not answer: {e}"),
            )
        }
    };
    let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    match res.bytes().await {
        Ok(body) => reply(status, &content_type, body.to_vec()),
        Err(e) => detail(StatusCode::BAD_GATEWAY, &format!("Incomplete answer: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_apps_own_pages() {
        let home = "tauri://localhost";
        assert!(origin_allowed(None, home));
        assert!(origin_allowed(Some("null"), home));
        assert!(origin_allowed(Some("tauri://localhost"), home));
        assert!(origin_allowed(
            Some("http://tauri.localhost"),
            "http://tauri.localhost"
        ));
        assert!(!origin_allowed(Some("https://vuurtoren.example.com"), home));
        assert!(!origin_allowed(Some("http://localhost:5173"), home));
        assert!(!origin_allowed(
            Some("http://tauri.localhost.evil.com"),
            "http://tauri.localhost"
        ));
    }

    /// The phone's /health says how the language server is, at once: it neither starts it nor
    /// waits for it.
    #[test]
    fn a_phone_hears_how_the_language_server_is() {
        let h = serde_json::json!({ "status": "ok", "ocr": true });
        let (s, b) = known_health(&NlpState::Ready, Some(h.clone()), None);
        assert_eq!((s, b), (StatusCode::OK, h.clone()));
        let (s, b) = known_health(&NlpState::Ready, None, Some(h.clone()));
        assert_eq!((s, b), (StatusCode::OK, h.clone()));
        let (s, _) = known_health(&NlpState::Ready, None, None);
        assert_eq!(s, StatusCode::BAD_GATEWAY);
        for starting in [NlpState::Idle, NlpState::Starting] {
            let (s, b) = known_health(&starting, None, Some(h.clone()));
            assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(
                b["detail"],
                "The language server is still starting. Try again in a moment."
            );
        }
        let (s, b) = known_health(&NlpState::Missing, None, None);
        assert_eq!(s, StatusCode::BAD_GATEWAY);
        assert_eq!(
            b["detail"],
            "This build of Vuurtoren has no language server."
        );
        let failed = NlpState::Failed {
            error: "It crashed.".into(),
        };
        let (s, b) = known_health(&failed, None, None);
        assert_eq!(
            (s, b["detail"].as_str()),
            (StatusCode::BAD_GATEWAY, Some("It crashed."))
        );
    }

    /// A busy language server that does not answer within PHONE_HEALTH_WAIT: the phone hears
    /// the last known health, well before its own 5 s check gives up.
    #[test]
    fn a_busy_language_server_answers_the_phone_from_what_is_known() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            let mut held = Vec::new();
            for s in listener.incoming().flatten() {
                held.push(s); // accepted, never answered
            }
        });
        let sidecar = crate::sidecar::Sidecar::with_token("t".into());
        *sidecar.base.lock().unwrap() = Some(format!("http://127.0.0.1:{port}"));
        sidecar.set_state(NlpState::Ready);
        let kept = serde_json::json!({ "status": "ok" });
        *sidecar.health.lock().unwrap() = Some(kept.clone());
        let client = crate::http_builder().build().unwrap();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let started = Instant::now();
        let (s, b) = rt.block_on(sidecar_health(&sidecar, &client));
        assert_eq!((s, b), (StatusCode::OK, kept));
        assert!(PHONE_HEALTH_WAIT < Duration::from_secs(4));
        assert!(
            started.elapsed() < Duration::from_secs(4),
            "{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn path_and_query_are_forwarded() {
        let req = Request::builder()
            .uri("vuurtoren-nlp://localhost/grammar/examples?topic=x&limit=3")
            .body(vec![])
            .unwrap();
        assert_eq!(upstream_path(&req), "/grammar/examples?topic=x&limit=3");
        let win = Request::builder()
            .uri("http://vuurtoren-nlp.localhost/health")
            .body(vec![])
            .unwrap();
        assert_eq!(upstream_path(&win), "/health");
    }
}
