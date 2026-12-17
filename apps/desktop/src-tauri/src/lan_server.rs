//! The HTTPS listener of "Connect a phone": serves [`crate::lan::Lan`] to the phones on the home
//! network. The certificate is self-signed, made once and kept in the app's data folder; the
//! phone pins its SHA-256 from the QR code ([`crate::pinned`]), so no certificate authority is
//! needed and the computer's address may change. It also forwards a paired phone's import routes
//! ([`crate::lan::nlp_route`]) to this computer's language server. Computers only.

use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Request, Response};
use hyper_util::rt::{TokioIo, TokioTimer};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use tauri::Url;
use tokio::net::TcpListener;
use tokio_rustls::TlsAcceptor;

use crate::lan::Lan;
use crate::pinned::fingerprint;

const CERT: &str = "lan-cert.der";
const KEY: &str = "lan-key.der";
/// Phones served at once (a household's few, with room for their retries).
const MAX_CONNECTIONS: usize = 16;
/// Time for the TLS handshake and the request's headers.
const HANDSHAKE: std::time::Duration = std::time::Duration::from_secs(10);
const HEADERS: std::time::Duration = std::time::Duration::from_secs(10);

/// How long a connection may stay open.
#[derive(Clone, Copy)]
pub struct Limits {
    /// A whole connection: a 64 MiB upload on slow Wi-Fi fits; a phone opens a new one after.
    pub connection: std::time::Duration,
    /// From the start of an import request on (the body, then the language server: up to 2 min
    /// to start and 10 to answer, `proxy.rs`). The phone waits as long (`IMPORT_TIMEOUT_SECS`).
    pub nlp_request: std::time::Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            connection: std::time::Duration::from_secs(300),
            nlp_request: std::time::Duration::from_secs(900),
        }
    }
}

/// This computer's language server, for a paired phone's import routes: (method, upstream path
/// with the query it may take, content type, body) to (status, content type, body). Only the content type crosses
/// it: the phone's `Authorization` never reaches the language server, and none of the language
/// server's headers reach the phone.
pub type Nlp = Arc<
    dyn Fn(
            String,
            String,
            Option<Vec<u8>>,
            Vec<u8>,
        ) -> Pin<Box<dyn Future<Output = (u16, String, Vec<u8>)> + Send>>
        + Send
        + Sync,
>;

/// The certificate and its key: read from `dir`, or made and kept there the first time.
pub fn certificate(dir: &Path) -> Result<(Vec<u8>, Vec<u8>), String> {
    let (cert, key) = (dir.join(CERT), dir.join(KEY));
    if let (Ok(c), Ok(k)) = (fs::read(&cert), fs::read(&key)) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&key, fs::Permissions::from_mode(0o600));
        }
        return Ok((c, k));
    }
    let made = rcgen::generate_simple_self_signed(vec!["vuurtoren.local".to_string()])
        .map_err(|e| e.to_string())?;
    let c = made.cert.der().to_vec();
    let k = made.key_pair.serialize_der();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(&cert, &c).map_err(|e| e.to_string())?;
    write_private(&key, &k).map_err(|e| e.to_string())?;
    Ok((c, k))
}

/// Write a secret readable by this user only (0600 on unix), as keys.rs does.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        // A key written before this fix is still 0644: make it private too.
        f.set_permissions(fs::Permissions::from_mode(0o600))?;
        f.write_all(bytes)
    }
    #[cfg(not(unix))]
    {
        fs::write(path, bytes)
    }
}

/// The listener: its port and the certificate's fingerprint (both go in the QR code).
pub struct Listening {
    pub port: u16,
    pub fingerprint: String,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn respond(status: u16, content_type: &str, body: Vec<u8>) -> Response<Full<Bytes>> {
    Response::builder()
        .status(status)
        .header("content-type", content_type)
        .header("cache-control", "no-store")
        .body(Full::new(Bytes::from(body)))
        .expect("response")
}

/// When a connection closes: its time limit, pushed back by each import request it serves.
struct Deadline(Mutex<tokio::time::Instant>);

impl Deadline {
    fn after(d: std::time::Duration) -> Self {
        Self(Mutex::new(tokio::time::Instant::now() + d))
    }

    fn at(&self) -> tokio::time::Instant {
        *self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// At least `d` from now.
    fn extend(&self, d: std::time::Duration) {
        let mut at = self.0.lock().unwrap_or_else(|e| e.into_inner());
        *at = (*at).max(tokio::time::Instant::now() + d);
    }

    /// Wait until the deadline passes, however often it moves meanwhile.
    async fn passed(&self) {
        loop {
            let at = self.at();
            if at <= tokio::time::Instant::now() {
                return;
            }
            tokio::time::sleep_until(at).await;
        }
    }
}

async fn answer(
    lan: Arc<Mutex<Lan>>,
    save_to: Option<Arc<std::path::PathBuf>>,
    nlp: Option<Nlp>,
    deadline: (Arc<Deadline>, std::time::Duration),
    req: Request<Incoming>,
) -> Result<Response<Full<Bytes>>, std::convert::Infallible> {
    let method = req.method().as_str().to_string();
    let url = Url::parse(&format!("https://phone{}", req.uri())).ok();
    let path = url
        .as_ref()
        .map(|u| u.path().to_string())
        .unwrap_or_default();
    let query: HashMap<String, String> = url
        .as_ref()
        .map(|u| u.query_pairs().into_owned().collect())
        .unwrap_or_default();
    let bearer = req
        .headers()
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_string);
    let only_new = req
        .headers()
        .get("if-none-match")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim() == "*");
    // The language server: who asks and what, before the body is read. The lock is let go
    // before anything is awaited.
    let upstream = if path.starts_with("/nlp/") || path == "/nlp" {
        let gate = match lan.lock() {
            Ok(l) => l.nlp_gate(&method, &path, bearer.as_deref()),
            Err(_) => return Ok(respond(500, "application/json", b"{\"ok\":false}".to_vec())),
        };
        match (gate, nlp.as_ref()) {
            (Ok(up), Some(_)) => {
                // OCR, or a language server that starts first, takes longer than the
                // connection's own limit.
                deadline.0.extend(deadline.1);
                Some(up)
            }
            (Ok(_), None) => {
                return Ok(respond(
                    404,
                    "application/json",
                    b"{\"ok\":false,\"error\":\"Not found.\"}".to_vec(),
                ))
            }
            (Err(r), _) => return Ok(respond(r.status, r.content_type, r.body)),
        }
    } else {
        None
    };
    let content_type = req
        .headers()
        .get("content-type")
        .map(|v| v.as_bytes().to_vec());
    // Who asks and what, before the body: only a paired phone's upload may be big.
    let limit = match lan.lock() {
        Ok(l) => l.body_limit(&method, &path, bearer.as_deref()),
        Err(_) => crate::lan::SMALL_BODY,
    };
    let body = match Limited::new(req.into_body(), limit + 1).collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => {
            return Ok(Response::builder()
                .status(413)
                .body(Full::new(Bytes::from_static(b"{\"ok\":false}")))
                .expect("response"))
        }
    };
    if let (Some(up), Some(nlp)) = (upstream, nlp) {
        // The path from the list, and only the query parameters that route takes.
        let target = crate::lan::nlp_target(up, url.as_ref().and_then(|u| u.query()));
        let (status, ct, body) = nlp(method, target, content_type, body.to_vec()).await;
        return Ok(respond(status, &ct, body));
    }
    let reply = match lan.lock() {
        Ok(mut lan) => {
            let reply = lan.dispatch_request(
                &method,
                &path,
                &query,
                bearer.as_deref(),
                only_new,
                &body,
                now(),
            );
            // A phone paired or claimed its folder: keep the phones for the next start.
            if let Some(file) = save_to.as_deref() {
                if lan.take_dirty() {
                    let _ = fs::write(file, lan.phones_json().to_string());
                }
            }
            reply
        }
        Err(_) => crate::lan::Reply {
            status: 500,
            content_type: "application/json",
            body: b"{\"ok\":false}".to_vec(),
        },
    };
    Ok(respond(reply.status, reply.content_type, reply.body))
}

/// Listen on `port` (0: any free one) on every network interface, serving `lan`, and `nlp` for a
/// paired phone's import routes. The returned future runs the listener until it is dropped.
pub async fn listen(
    lan: Arc<Mutex<Lan>>,
    data_dir: &Path,
    port: u16,
    save_to: Option<std::path::PathBuf>,
    nlp: Option<Nlp>,
) -> Result<(Listening, impl std::future::Future<Output = ()>), String> {
    listen_limited(lan, data_dir, port, save_to, nlp, Limits::default()).await
}

/// [`listen`] with its time limits.
pub async fn listen_limited(
    lan: Arc<Mutex<Lan>>,
    data_dir: &Path,
    port: u16,
    save_to: Option<std::path::PathBuf>,
    nlp: Option<Nlp>,
    limits: Limits,
) -> Result<(Listening, impl std::future::Future<Output = ()>), String> {
    let (cert, key) = certificate(data_dir)?;
    let print = fingerprint(&cert);
    if let Ok(mut l) = lan.lock() {
        l.set_fingerprint(&print);
    }
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert)],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
        )
        .map_err(|e| e.to_string())?;
    let acceptor = TlsAcceptor::from(Arc::new(config));
    // The port asked for (the fixed one, so a firewall rule stays right), else any free one.
    let listener = match TcpListener::bind(("0.0.0.0", port)).await {
        Ok(l) => l,
        Err(_) if port != 0 => TcpListener::bind(("0.0.0.0", 0))
            .await
            .map_err(|e| format!("Could not listen for phones: {e}"))?,
        Err(e) => return Err(format!("Could not listen on port {port}: {e}")),
    };
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let save_to = save_to.map(Arc::new);
    // A few phones at most: a cap and time limits keep a flood or a slow sender on the
    // network from holding the computer's memory and sockets.
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
    let run = async move {
        loop {
            let Ok((tcp, _)) = listener.accept().await else {
                continue;
            };
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                drop(tcp);
                continue;
            };
            let (acceptor, lan, save_to, nlp) =
                (acceptor.clone(), lan.clone(), save_to.clone(), nlp.clone());
            tokio::spawn(async move {
                let _slot = slot;
                let Ok(Ok(tls)) = tokio::time::timeout(HANDSHAKE, acceptor.accept(tcp)).await
                else {
                    return;
                };
                let deadline = Arc::new(Deadline::after(limits.connection));
                let watch = deadline.clone();
                let service = service_fn(move |req| {
                    answer(
                        lan.clone(),
                        save_to.clone(),
                        nlp.clone(),
                        (deadline.clone(), limits.nlp_request),
                        req,
                    )
                });
                let conn = http1::Builder::new()
                    .timer(TokioTimer::new())
                    .header_read_timeout(HEADERS)
                    .serve_connection(TokioIo::new(tls), service);
                tokio::select! {
                    _ = conn => {}
                    _ = watch.passed() => {}
                }
            });
        }
    };
    Ok((
        Listening {
            port,
            fingerprint: print,
        },
        run,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

    /// The listener's private key is for this user only.
    #[cfg(unix)]
    #[test]
    fn the_key_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        certificate(dir.path()).unwrap();
        let mode = fs::metadata(dir.path().join(KEY))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0, "key mode {mode:o}");
    }

    /// Pair over HTTPS as a phone does: the code, the computer's yes, the token.
    async fn pair(
        phone: &reqwest::Client,
        base: &str,
        lan: &Arc<Mutex<Lan>>,
        code: &str,
    ) -> String {
        let asked: serde_json::Value = phone
            .post(format!("{base}/api/sync/pair"))
            .body(serde_json::json!({ "code": code, "name": "Pixel", "wait": true }).to_string())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let id = asked["waiting"].as_str().unwrap().to_string();
        assert!(lan.lock().unwrap().answer(&id, true));
        let paired: serde_json::Value = phone
            .post(format!("{base}/api/sync/pair/wait"))
            .body(serde_json::json!({ "waiting": id }).to_string())
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        paired["token"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn a_phone_pairs_and_syncs_over_pinned_https() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("place");
        fs::create_dir_all(&place).unwrap();
        let lan = Arc::new(Mutex::new(Lan::new(&place)));
        let code = lan.lock().unwrap().new_code(now());
        let (on, run) = listen(lan.clone(), dir.path(), 0, None, None)
            .await
            .unwrap();
        tokio::spawn(run);
        let base = format!("https://127.0.0.1:{}", on.port);

        let phone = crate::pinned::client(&on.fingerprint).unwrap();
        let token = pair(&phone, &base, &lan, &code).await;
        let put = phone
            .put(format!(
                "{base}/api/sync/file?path=vuurtoren/devices/p1/a.kan"
            ))
            .bearer_auth(&token)
            .body("sealed")
            .send()
            .await
            .unwrap();
        assert_eq!(put.status(), 200);
        let list: serde_json::Value = phone
            .get(format!("{base}/api/sync/list?dir=vuurtoren/devices"))
            .bearer_auth(&token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(list["names"], serde_json::json!(["p1"]));

        // Another certificate (another computer, or someone in between): refused.
        let wrong = crate::pinned::client(&"0".repeat(64)).unwrap();
        assert!(wrong
            .get(format!("{base}/api/health"))
            .send()
            .await
            .is_err());

        // The certificate is kept: the same fingerprint next time.
        let (again, _) = listen(lan, dir.path(), 0, None, None).await.unwrap();
        assert_eq!(again.fingerprint, on.fingerprint);
    }

    /// A language server that echoes what it was asked and counts the calls.
    fn echo() -> (Nlp, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let counted = calls.clone();
        let nlp: Nlp = Arc::new(move |method, path, _ct, body| {
            counted.fetch_add(1, SeqCst);
            Box::pin(async move {
                let text = format!("{method} {path} {}", String::from_utf8_lossy(&body));
                (200, "text/plain".to_string(), text.into_bytes())
            })
        });
        (nlp, calls)
    }

    async fn send(phone: &reqwest::Client, method: &str, url: &str, bearer: Option<&str>) -> u16 {
        let method = reqwest::Method::from_bytes(method.as_bytes()).unwrap();
        let mut req = phone.request(method, url).body("x");
        if let Some(t) = bearer {
            req = req.bearer_auth(t);
        }
        req.send().await.unwrap().status().as_u16()
    }

    /// A listener with the echo language server and a paired phone: (lan, base, phone, token,
    /// fingerprint, calls).
    async fn paired_with_echo(
        dir: &Path,
    ) -> (
        Arc<Mutex<Lan>>,
        String,
        reqwest::Client,
        String,
        String,
        Arc<AtomicUsize>,
    ) {
        let place = dir.join("place");
        fs::create_dir_all(&place).unwrap();
        let lan = Arc::new(Mutex::new(Lan::new(&place)));
        let code = lan.lock().unwrap().new_code(now());
        let (nlp, calls) = echo();
        let (on, run) = listen(lan.clone(), dir, 0, None, Some(nlp)).await.unwrap();
        tokio::spawn(run);
        let base = format!("https://127.0.0.1:{}", on.port);
        let phone = crate::pinned::client(&on.fingerprint).unwrap();
        let token = pair(&phone, &base, &lan, &code).await;
        (lan, base, phone, token, on.fingerprint, calls)
    }

    /// A paired phone reaches its computer's language server for the import routes only. Anything
    /// else, and anyone else, gets 404 and the language server is never asked.
    #[tokio::test]
    async fn a_paired_phone_reaches_only_the_import_routes() {
        let dir = tempfile::tempdir().unwrap();
        let (_lan, base, phone, token, _, calls) = paired_with_echo(dir.path()).await;
        let ok = phone
            .post(format!("{base}/nlp/ocr/text?x=1"))
            .bearer_auth(&token)
            .body("hallo")
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), 200);
        assert_eq!(ok.headers()["cache-control"].to_str().unwrap(), "no-store");
        // Only the parameters the import routes use go on: OCR's language and review.
        assert_eq!(ok.text().await.unwrap(), "POST /ocr/text hallo");
        let ocr = phone
            .post(format!("{base}/nlp/ocr?lang=nl&review=true&x=1&token=t"))
            .bearer_auth(&token)
            .body("page")
            .send()
            .await
            .unwrap();
        assert_eq!(
            ocr.text().await.unwrap(),
            "POST /ocr?lang=nl&review=true page"
        );
        for (m, p) in [
            ("GET", "/nlp/health"),
            ("POST", "/nlp/analyze/text"),
            ("POST", "/nlp/extract/url"),
            ("POST", "/nlp/extract/pdf"),
            ("POST", "/nlp/ocr"),
            ("POST", "/nlp/ocr/page"),
            ("POST", "/nlp/ocr/pages"),
            ("POST", "/nlp/thumbnail"),
        ] {
            assert_eq!(
                send(&phone, m, &format!("{base}{p}"), Some(&token)).await,
                200,
                "{m} {p}"
            );
        }
        let before = calls.load(SeqCst);
        for (m, p) in [
            ("GET", "/nlp/admin/packs"),
            ("POST", "/nlp/admin/packs"),
            ("GET", "/nlp/packs/nl.zip"),
            ("POST", "/nlp/gloss"),
            ("POST", "/nlp/course/ocr"),
            ("GET", "/nlp/ocr/text"),
            ("POST", "/nlp/ocr/../admin/packs"),
            ("POST", "/nlp/ocr%2Ftext"),
            ("POST", "/nlp/api/sync/archive"),
            ("POST", "/nlp/api/sync/restore"),
            ("DELETE", "/nlp/ocr/text"),
            ("GET", "/nlp/ocr/page"),
            ("POST", "/nlp/ocr/page/1"),
            ("PUT", "/nlp/ocr/pages"),
        ] {
            assert_eq!(
                send(&phone, m, &format!("{base}{p}"), Some(&token)).await,
                404,
                "{m} {p}"
            );
        }
        for bearer in [None, Some("nope")] {
            assert_eq!(
                send(&phone, "POST", &format!("{base}/nlp/ocr/text"), bearer).await,
                404
            );
            assert_eq!(
                send(&phone, "GET", &format!("{base}/nlp/health"), bearer).await,
                404
            );
        }
        // A stranger's big body is not read: still a 404, not a 413.
        let big = phone
            .post(format!("{base}/nlp/ocr"))
            .body(vec![0u8; 1024 * 1024])
            .send()
            .await
            .unwrap();
        assert_eq!(big.status(), 404);
        assert_eq!(
            calls.load(SeqCst),
            before,
            "the language server was asked for a refused request"
        );
        // A paired phone's scanned page: a photo past the small body limit reaches the server.
        let photo = phone
            .post(format!("{base}/nlp/ocr/page"))
            .bearer_auth(&token)
            .body(vec![0u8; 3 * 1024 * 1024])
            .send()
            .await
            .unwrap();
        assert_eq!(photo.status(), 200);
    }

    /// A slow import (OCR, a language server that starts first) is not cut by the connection's
    /// time limit: an import request gets its own, as long as the language server's.
    #[tokio::test]
    async fn a_slow_import_outlives_the_connection_limit() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("place");
        fs::create_dir_all(&place).unwrap();
        let lan = Arc::new(Mutex::new(Lan::new(&place)));
        let code = lan.lock().unwrap().new_code(now());
        let slow: Nlp = Arc::new(|_, _, _, _| {
            Box::pin(async {
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                (200, "text/plain".to_string(), b"done".to_vec())
            })
        });
        let limits = Limits {
            connection: std::time::Duration::from_millis(300),
            nlp_request: std::time::Duration::from_secs(10),
        };
        let (on, run) = listen_limited(lan.clone(), dir.path(), 0, None, Some(slow), limits)
            .await
            .unwrap();
        tokio::spawn(run);
        let base = format!("https://127.0.0.1:{}", on.port);
        let phone = crate::pinned::client(&on.fingerprint).unwrap();
        let token = pair(&phone, &base, &lan, &code).await;
        let res = phone
            .post(format!("{base}/nlp/ocr"))
            .bearer_auth(&token)
            .body("page")
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 200);
        assert_eq!(res.text().await.unwrap(), "done");
    }

    /// Only over the pinned certificate: a client that pins another one never gets through.
    #[tokio::test]
    async fn the_import_routes_need_the_pinned_certificate() {
        let dir = tempfile::tempdir().unwrap();
        let (_lan, base, _phone, token, _, calls) = paired_with_echo(dir.path()).await;
        let wrong = crate::pinned::client(&"0".repeat(64)).unwrap();
        assert!(wrong
            .post(format!("{base}/nlp/ocr/text"))
            .bearer_auth(&token)
            .body("hallo")
            .send()
            .await
            .is_err());
        assert_eq!(calls.load(SeqCst), 0);
    }

    /// A removed phone's token reaches nothing, and the language server is never asked.
    #[tokio::test]
    async fn a_removed_phone_reaches_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (lan, base, phone, token, _, calls) = paired_with_echo(dir.path()).await;
        let hash = lan.lock().unwrap().phones[0].hash.clone();
        lan.lock().unwrap().remove_phone(&hash);
        assert_eq!(
            send(
                &phone,
                "POST",
                &format!("{base}/nlp/ocr/text"),
                Some(&token)
            )
            .await,
            404
        );
        assert_eq!(calls.load(SeqCst), 0);
    }

    /// The phones of a computer that moved are told so, and the language server is not asked.
    #[tokio::test]
    async fn a_moved_computer_forwards_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (lan, base, phone, token, _, calls) = paired_with_echo(dir.path()).await;
        lan.lock().unwrap().set_moved(true);
        assert_eq!(
            send(
                &phone,
                "POST",
                &format!("{base}/nlp/ocr/text"),
                Some(&token)
            )
            .await,
            410
        );
        assert_eq!(calls.load(SeqCst), 0);
    }

    /// Without a language server (none given to the listener), a paired phone gets 404.
    #[tokio::test]
    async fn no_language_server_no_route() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("place");
        fs::create_dir_all(&place).unwrap();
        let lan = Arc::new(Mutex::new(Lan::new(&place)));
        let code = lan.lock().unwrap().new_code(now());
        let (on, run) = listen(lan.clone(), dir.path(), 0, None, None)
            .await
            .unwrap();
        tokio::spawn(run);
        let base = format!("https://127.0.0.1:{}", on.port);
        let phone = crate::pinned::client(&on.fingerprint).unwrap();
        let token = pair(&phone, &base, &lan, &code).await;
        assert_eq!(
            send(
                &phone,
                "POST",
                &format!("{base}/nlp/analyze/text"),
                Some(&token)
            )
            .await,
            404
        );
    }
}
