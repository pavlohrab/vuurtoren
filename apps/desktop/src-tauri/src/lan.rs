//! "Connect a phone": the computer as its own phone's sync place on the home network. This is the
//! core without any HTTP library. It follows the Vuurtoren server's sync API
//! (`server/api/src/server.ts`, `sync.ts`) closely enough that the phone's existing server code
//! works unchanged, but it is not a copy of it. It still answers `GET /api/sync/archives`, which
//! the server dropped, and says "No such archive." where the server says that the earlier sync data
//! is gone. When the phone that made the vault is removed, no other phone can take the vault over.
//! The HTTPS listener (with the certificate pinned in the QR code) goes on top of
//! [`Lan::dispatch`].
//!
//! Routes: `GET /api/health`, `POST /api/sync/pair` (a one-time code for a phone token),
//! `GET /api/sync/list?dir=`, `GET|PUT|DELETE /api/sync/file?path=`, and `GET /api/sync/archives`,
//! `POST /api/sync/archive` and `POST /api/sync/restore?name=[&replace=1]`, which only the phone
//! that made the vault may call (the others get a 403), and, for a paired phone, seven
//! language-server routes it forwards to this computer's language server ([`nlp_route`]). A phone
//! token writes only
//! its own device folder (`vuurtoren/devices/<device>/…`, the first one it writes becomes its
//! own), shared images (`vuurtoren/blobs/<name>`) and `vuurtoren/vault.json` when there is none.
//! Tokens are kept as SHA-256 hashes.

// Not wired into the app yet (the listener and the Settings screen come next).
#![allow(dead_code)]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::json;
use sha2::{Digest, Sha256};

/// Largest file a phone may put (the server's `MAX_SYNC_FILE_BYTES`).
pub const MAX_FILE: usize = 64 * 1024 * 1024;
/// The body of anything but a paired phone's upload: pairing and proof are a few hundred bytes
/// (the listener read 64 MiB from anyone before it looked who asked).
pub const SMALL_BODY: usize = 16 * 1024;
/// The body of a paired phone's import (a PDF, a photo, or a scanned page's photo with its
/// hint): nginx's `/nlp/` limit (`deploy/nginx.conf.template`).
pub const NLP_BODY: usize = 32 * 1024 * 1024;
/// The language-server routes a paired phone may use on its computer: what Add text needs, and
/// nothing else (no admin, packs, course, gloss or translation).
const NLP_ROUTES: &[(&str, &str)] = &[
    ("GET", "/health"),
    ("POST", "/analyze/text"),
    ("POST", "/extract/url"),
    ("POST", "/extract/pdf"),
    ("POST", "/ocr"),
    ("POST", "/ocr/text"),
    ("POST", "/ocr/page"),
    ("POST", "/ocr/pages"),
    ("POST", "/thumbnail"),
];

/// The language server's path (without `/nlp`) when `method` and the normalized `path` are
/// exactly one of [`NLP_ROUTES`], else `None`.
pub fn nlp_route(method: &str, path: &str) -> Option<&'static str> {
    let rest = path.strip_prefix("/nlp")?;
    NLP_ROUTES
        .iter()
        .find(|(m, p)| *m == method && *p == rest)
        .map(|(_, p)| *p)
}

/// The query parameters each of [`NLP_ROUTES`] may take: OCR's language and review. Nothing else
/// of the phone's query reaches the language server.
const NLP_PARAMS: &[(&str, &[&str])] = &[("/ocr", &["lang", "review"])];

/// The language server's path and the query it gets for `route` (from [`nlp_route`]): only the
/// parameters in [`NLP_PARAMS`], as the phone sent them.
pub fn nlp_target(route: &str, query: Option<&str>) -> String {
    let allowed = NLP_PARAMS
        .iter()
        .find(|(r, _)| *r == route)
        .map_or(&[][..], |(_, p)| *p);
    let kept: Vec<&str> = query
        .unwrap_or("")
        .split('&')
        .filter(|pair| {
            let name = pair.split_once('=').map_or(*pair, |(n, _)| n);
            allowed.contains(&name)
        })
        .collect();
    if kept.is_empty() {
        route.to_string()
    } else {
        format!("{route}?{}", kept.join("&"))
    }
}

/// How long the computer waits for the yes once a phone used the code (the phone waits as long).
const ASK_SECONDS: u64 = 600;
/// How long a pairing code works, and how many wrong tries it takes.
pub const CODE_SECONDS: u64 = 10 * 60;
pub const CODE_TRIES: u32 = 5;
const TMP: &str = ".tmp-";
/// Symbols of a pairing code (no 0/O, 1/I/L), as the server's.
const CODE_SYMBOLS: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/// What a phone token may do.
#[derive(Clone, Debug, PartialEq)]
pub struct Phone {
    /// SHA-256 of the token, hex.
    pub hash: String,
    pub name: String,
    /// Its device folder; `None` until its first write there.
    pub device: Option<String>,
    /// It made `vault.json` (or was allowed to replace it).
    pub vault: bool,
}

struct Code {
    code: String,
    expires: u64,
    tries: u32,
    /// What the phone gets once the code matched: the sync place and key (from the app).
    handover: Option<serde_json::Value>,
}

/// A phone that used the right code, waiting for "Is this your phone?" on the computer.
struct Asking {
    id: String,
    name: String,
    handover: Option<serde_json::Value>,
    expires: u64,
    /// The computer's answer: None while it asks.
    answer: Option<bool>,
}

/// An answer: status, content type and body.
#[derive(Debug, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

impl Reply {
    fn json(status: u16, v: serde_json::Value) -> Self {
        Reply {
            status,
            content_type: "application/json",
            body: v.to_string().into_bytes(),
        }
    }
    fn fail(status: u16, error: &str) -> Self {
        Self::json(status, json!({ "ok": false, "error": error }))
    }
    /// A 500 for a file system error: the details go to the computer's log, and the phone gets a
    /// sentence, as it does from the server.
    fn failed(what: &str, e: &std::io::Error) -> Self {
        eprintln!("[vuurtoren-lan] {what}: {e}");
        Self::fail(500, "Your computer could not do this. Try again later.")
    }
}

/// The computer's sync place for its phones.
pub struct Lan {
    root: PathBuf,
    pub phones: Vec<Phone>,
    code: Option<Code>,
    /// The phones changed since they were last saved ([`Lan::take_dirty`]).
    dirty: bool,
    /// This computer syncs through another place now (a server, WebDAV): its phones are told so,
    /// and get nothing from the old folder.
    moved: bool,
    /// The phone that used the code, until the computer said yes or no.
    asking: Option<Asking>,
    /// SHA-256 of this listener's certificate: what `prove` binds the code to.
    fingerprint: String,
}

/// A failure of `/api/sync/prove` that says it comes from a Vuurtoren computer, so the phone
/// shows it instead of trying the address as a server.
fn refused(status: u16, error: &str) -> Reply {
    Reply::json(
        status,
        json!({ "ok": false, "error": error, "computer": true }),
    )
}

/// HMAC-SHA256 (RFC 2104), hex: the typed code's proof.
pub fn hmac_sha256(key: &[u8], message: &[u8]) -> String {
    const BLOCK: usize = 64;
    let mut k = if key.len() > BLOCK {
        Sha256::digest(key).to_vec()
    } else {
        key.to_vec()
    };
    k.resize(BLOCK, 0);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = Sha256::new()
        .chain_update(&ipad)
        .chain_update(message)
        .finalize();
    Sha256::new()
        .chain_update(&opad)
        .chain_update(inner)
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// What the typed code proves: the phone's random value and this computer's certificate.
pub fn proof_message(nonce: &str, fingerprint: &str) -> Vec<u8> {
    format!("vuurtoren-pair:{nonce}:{}", fingerprint.to_lowercase()).into_bytes()
}

/// What a phone of a computer that moved is told (410).
pub const MOVED: &str = "Your computer syncs through another sync option now. On your phone, scan \
     its new code, or choose that sync option in Settings → Your devices.";

impl Lan {
    /// True once after the phones changed (paired, claimed a folder): time to save them.
    pub fn take_dirty(&mut self) -> bool {
        std::mem::take(&mut self.dirty)
    }

    /// The phones as saved on disk.
    pub fn phones_json(&self) -> serde_json::Value {
        json!(self
            .phones
            .iter()
            .map(
                |p| json!({ "hash": p.hash, "name": p.name, "device": p.device, "vault": p.vault })
            )
            .collect::<Vec<_>>())
    }

    /// Phones read back from [`Lan::phones_json`].
    pub fn load_phones(&mut self, v: &serde_json::Value) {
        self.phones = v
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|p| {
                        Some(Phone {
                            hash: p["hash"].as_str()?.to_string(),
                            name: p["name"].as_str().unwrap_or("Phone").to_string(),
                            device: p["device"].as_str().map(str::to_string),
                            vault: p["vault"].as_bool().unwrap_or(false),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
    }

    /// Remove a phone (Settings → Your devices → Remove): its token stops working.
    pub fn remove_phone(&mut self, hash: &str) {
        self.phones.retain(|p| p.hash != hash);
        self.dirty = true;
    }
}

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("random bytes");
    b
}

/// The parts of a relative sync path (the server's `syncPath`), or a 400.
pub fn sync_path(path: Option<&str>, allow_empty: bool) -> Result<Vec<String>, Reply> {
    let path = path.unwrap_or("");
    if path.is_empty() {
        return if allow_empty {
            Ok(vec![])
        } else {
            Err(Reply::fail(400, "A path is needed."))
        };
    }
    let parts: Vec<String> = path.split('/').map(str::to_string).collect();
    let bad = |p: &String| {
        p.is_empty()
            || p == "."
            || p == ".."
            || !p
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    if parts.len() > 8 || parts.iter().any(bad) {
        return Err(Reply::fail(400, "Not a valid sync path."));
    }
    Ok(parts)
}

/// What a write is allowed to change in a phone's rights.
#[derive(Debug, PartialEq, Default)]
pub struct Allowed {
    pub claim: Option<String>,
    pub made_vault: bool,
}

/// Why phone `rights` may not write (PUT) or remove (DELETE) `parts` (the server's
/// `syncWriteProblem`).
pub fn write_problem(
    parts: &[String],
    put: bool,
    rights: &Phone,
    vault_exists: bool,
) -> Result<Allowed, String> {
    let at = |i: usize| parts.get(i).map(String::as_str);
    if at(0) == Some("vuurtoren") && at(1) == Some("devices") && parts.len() >= 4 {
        let device = parts[2].clone();
        if rights.device.as_deref() == Some(device.as_str()) {
            return Ok(Allowed::default());
        }
        if rights.device.is_none() && put {
            return Ok(Allowed {
                claim: Some(device),
                made_vault: false,
            });
        }
        return Err("This phone may only change its own folder.".into());
    }
    if at(0) == Some("vuurtoren") && at(1) == Some("blobs") && parts.len() == 3 && put {
        return Ok(Allowed::default());
    }
    if at(0) == Some("vuurtoren") && at(1) == Some("vault.json") && parts.len() == 2 && put {
        if !vault_exists {
            return Ok(Allowed {
                claim: None,
                made_vault: true,
            });
        }
        if rights.vault {
            return Ok(Allowed::default());
        }
        return Err("This phone may not change the passphrase or recovery key.".into());
    }
    Err("A phone may not change this file.".into())
}

impl Lan {
    pub fn new(root: &Path) -> Self {
        Lan {
            root: root.to_path_buf(),
            phones: vec![],
            code: None,
            dirty: false,
            moved: false,
            asking: None,
            fingerprint: String::new(),
        }
    }

    /// The listener's certificate (set when it starts listening).
    pub fn set_fingerprint(&mut self, fingerprint: &str) {
        self.fingerprint = fingerprint.to_lowercase();
    }

    /// The typed code: before the phone sends the code, the computer shows it knows it, bound to
    /// its own certificate. A phone that sees another certificate (someone in between) gets a
    /// proof that doesn't match and stops. Each proof costs one of the code's tries. One proof
    /// is enough to guess the code offline, so the code's ten minutes and the computer's yes are
    /// what keep it safe.
    fn prove(&mut self, body: &[u8], now: u64) -> Reply {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
        let nonce = v["nonce"].as_str().unwrap_or("");
        if nonce.len() < 16 || nonce.len() > 128 || self.fingerprint.is_empty() {
            return refused(400, "Not a valid request.");
        }
        let Some(code) = self.code.as_mut() else {
            return refused(401, "Show a new code on the computer and type it again.");
        };
        if now > code.expires || code.tries >= CODE_TRIES {
            self.code = None;
            return refused(
                401,
                "This code has run out. Show a new one on the computer.",
            );
        }
        code.tries += 1;
        let key = code.code.replace('-', "");
        let proof = hmac_sha256(key.as_bytes(), &proof_message(nonce, &self.fingerprint));
        Reply::json(200, json!({ "ok": true, "proof": proof }))
    }

    /// The computer moved to another place (true), or shares its folder again (false).
    pub fn set_moved(&mut self, moved: bool) {
        self.moved = moved;
    }

    /// Serve another folder: the computer's own sync folder (Syncthing, Dropbox) when it has one,
    /// so its phone joins the same place as its other computers.
    pub fn set_root(&mut self, root: &Path) {
        self.root = root.to_path_buf();
    }

    /// Any phones connected?
    pub fn has_phones(&self) -> bool {
        !self.phones.is_empty()
    }

    /// `parts` inside the folder, refusing links on the way, as the folder commands do
    /// (`sync::inside`).
    fn file(&self, parts: &[String], allow_empty: bool) -> Result<PathBuf, Reply> {
        // The phones' own place in the app's data may not be there before the first file.
        let _ = fs::create_dir_all(&self.root);
        crate::sync::inside(&self.root, &parts.join("/"), allow_empty)
            .map_err(|e| Reply::fail(403, &e))
    }

    /// The token is a paired phone's.
    pub fn is_paired(&self, bearer: Option<&str>) -> bool {
        bearer.is_some_and(|t| {
            let h = hash(t);
            self.phones.iter().any(|p| p.hash == h)
        })
    }

    /// How much body to read before `dispatch`: a file or an import only from a paired phone.
    pub fn body_limit(&self, method: &str, path: &str, bearer: Option<&str>) -> usize {
        if !self.is_paired(bearer) {
            SMALL_BODY
        } else if method == "PUT" && path == "/api/sync/file" {
            MAX_FILE
        } else if method == "POST" && nlp_route(method, path).is_some() {
            NLP_BODY
        } else {
            SMALL_BODY
        }
    }

    /// May this request go to the language server? The upstream path when a paired phone asks
    /// for one of [`NLP_ROUTES`]. Anyone else learns nothing (404, as `/api/health`), and the
    /// phones of a computer that moved are told so.
    pub fn nlp_gate(
        &self,
        method: &str,
        path: &str,
        bearer: Option<&str>,
    ) -> Result<&'static str, Reply> {
        if !self.is_paired(bearer) {
            return Err(Reply::fail(404, "Not found."));
        }
        if self.moved {
            return Err(Reply::fail(410, MOVED));
        }
        nlp_route(method, path).ok_or_else(|| Reply::fail(404, "Not found."))
    }

    /// A new pairing code for a phone, `ABCDE-FGHJK`, valid for ten minutes from `now` (s).
    /// `handover` (the sync place and key, from the app) goes to the phone that uses the code.
    pub fn new_code_with(&mut self, now: u64, handover: Option<serde_json::Value>) -> String {
        let code = self.new_code(now);
        if let Some(c) = self.code.as_mut() {
            c.handover = handover;
        }
        code
    }

    /// A new pairing code without a handover.
    pub fn new_code(&mut self, now: u64) -> String {
        let bytes = random_bytes::<10>();
        let chars: String = bytes
            .iter()
            .map(|b| CODE_SYMBOLS[*b as usize % CODE_SYMBOLS.len()] as char)
            .collect();
        let code = format!("{}-{}", &chars[..5], &chars[5..]);
        self.code = Some(Code {
            code: code.clone(),
            expires: now + CODE_SECONDS,
            tries: 0,
            handover: None,
        });
        code
    }

    fn pair(&mut self, body: &[u8], now: u64) -> Reply {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
        let given = v["code"]
            .as_str()
            .unwrap_or("")
            .replace('-', "")
            .to_uppercase();
        let name = v["name"]
            .as_str()
            .unwrap_or("Phone")
            .chars()
            .take(80)
            .collect::<String>();
        // A phone from before "Is this your phone?" can't wait for the yes: tell it to update,
        // before the code is used.
        if v["wait"].as_bool() != Some(true) {
            return Reply::fail(
                426,
                "Update Vuurtoren on your phone, then scan the code again.",
            );
        }
        let Some(code) = self.code.as_mut() else {
            return Reply::fail(401, "Show a new code on the computer and scan it again.");
        };
        if now > code.expires || code.tries >= CODE_TRIES {
            self.code = None;
            return Reply::fail(
                401,
                "This code has run out. Show a new one on the computer.",
            );
        }
        if given != code.code.replace('-', "") {
            code.tries += 1;
            return Reply::fail(401, "That code is not the one on the computer.");
        }
        // The code is used up now. Nothing goes to the phone before the computer says yes:
        // whoever reads the code off the screen can't take the key unseen.
        let Some(code) = self.code.take() else {
            return Reply::fail(401, "Show a new code on the computer and scan it again.");
        };
        let id: String = random_bytes::<16>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        self.asking = Some(Asking {
            id: id.clone(),
            name,
            handover: code.handover,
            // Its own time to answer, from when the phone asked, not what was left of the code.
            expires: now + ASK_SECONDS,
            answer: None,
        });
        Reply::json(
            202,
            json!({ "ok": true, "waiting": id, "error": "Say yes on your computer, then try again." }),
        )
    }

    /// The phone asks again whether the computer said yes (`POST /api/sync/pair/wait`).
    fn pair_wait(&mut self, body: &[u8], now: u64) -> Reply {
        let v: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
        let id = v["waiting"].as_str().unwrap_or("");
        let Some(asking) = self.asking.as_ref().filter(|a| a.id == id) else {
            return Reply::fail(401, "Show a new code on the computer and scan it again.");
        };
        if asking.answer.is_none() && now > asking.expires {
            self.asking = None;
            return Reply::fail(
                401,
                "This code has run out. Show a new one on the computer.",
            );
        }
        match asking.answer {
            None => Reply::json(202, json!({ "ok": true, "waiting": id })),
            Some(false) => {
                self.asking = None;
                Reply::fail(
                    403,
                    "Your computer said no. Show a new code on it and scan it again.",
                )
            }
            Some(true) => {
                let asking = self.asking.take().expect("checked above");
                let token: String = random_bytes::<32>()
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect();
                self.phones.push(Phone {
                    hash: hash(&token),
                    name: asking.name.clone(),
                    device: None,
                    vault: false,
                });
                let mut answer = json!({ "ok": true, "token": token, "label": asking.name });
                if let Some(h) = asking.handover {
                    answer["handover"] = h;
                }
                self.dirty = true;
                Reply::json(200, answer)
            }
        }
    }

    /// The phone waiting for "Is this your phone?": `{id, name}`, or null.
    pub fn asking_json(&self, now: u64) -> serde_json::Value {
        match &self.asking {
            Some(a) if a.answer.is_none() && now <= a.expires => {
                json!({ "id": a.id, "name": a.name })
            }
            _ => serde_json::Value::Null,
        }
    }

    /// The computer's answer to "Is this your phone?"; false if nothing asks with that id.
    pub fn answer(&mut self, id: &str, yes: bool) -> bool {
        match self
            .asking
            .as_mut()
            .filter(|a| a.id == id && a.answer.is_none())
        {
            Some(a) => {
                a.answer = Some(yes);
                true
            }
            None => false,
        }
    }

    /// One request. `bearer` is the token from `Authorization: Bearer …`, `now` in seconds.
    pub fn dispatch(
        &mut self,
        method: &str,
        path: &str,
        query: &HashMap<String, String>,
        bearer: Option<&str>,
        body: &[u8],
        now: u64,
    ) -> Reply {
        self.dispatch_request(method, path, query, bearer, false, body, now)
    }

    /// One request; `only_new`: `If-None-Match: *`, a create that must not overwrite (409 when
    /// the file is there, as server/api).
    #[allow(clippy::too_many_arguments)]
    pub fn dispatch_request(
        &mut self,
        method: &str,
        path: &str,
        query: &HashMap<String, String>,
        bearer: Option<&str>,
        only_new: bool,
        body: &[u8],
        now: u64,
    ) -> Reply {
        // Only a paired phone learns what answers here: on a café's Wi-Fi nobody else should
        // see a Vuurtoren computer.
        if path == "/api/health" && method == "GET" {
            return if self.is_paired(bearer) {
                Reply::json(200, json!({ "ok": true, "service": "vuurtoren-desktop" }))
            } else {
                Reply::fail(404, "Not found.")
            };
        }
        if self.moved && path.starts_with("/api/sync/") {
            return Reply::fail(410, MOVED);
        }
        if path == "/api/sync/pair" && method == "POST" {
            return self.pair(body, now);
        }
        if path == "/api/sync/pair/wait" && method == "POST" {
            return self.pair_wait(body, now);
        }
        if path == "/api/sync/prove" && method == "POST" {
            return self.prove(body, now);
        }
        if !path.starts_with("/api/sync/") {
            return Reply::fail(404, "Not found.");
        }
        let Some(phone) = bearer.and_then(|t| {
            let h = hash(t);
            self.phones.iter().position(|p| p.hash == h)
        }) else {
            return Reply::fail(401, "This phone is not connected to this computer.");
        };
        match (path, method) {
            ("/api/sync/list", "GET") => {
                let parts = match sync_path(query.get("dir").map(String::as_str), true) {
                    Ok(p) => p,
                    Err(r) => return r,
                };
                let dir = match self.file(&parts, true) {
                    Ok(d) => d,
                    Err(r) => return r,
                };
                let mut names: Vec<String> = fs::read_dir(dir)
                    .map(|rd| {
                        rd.filter_map(Result::ok)
                            .map(|e| e.file_name().to_string_lossy().into_owned())
                            .filter(|n| !n.starts_with(TMP))
                            .collect()
                    })
                    .unwrap_or_default();
                names.sort();
                Reply::json(200, json!({ "ok": true, "names": names }))
            }
            ("/api/sync/file", m) => {
                let parts = match sync_path(query.get("path").map(String::as_str), false) {
                    Ok(p) => p,
                    Err(r) => return r,
                };
                let target = match self.file(&parts, false) {
                    Ok(t) => t,
                    Err(r) => return r,
                };
                match m {
                    "GET" => match fs::read(&target) {
                        Ok(bytes) if target.is_file() => Reply {
                            status: 200,
                            content_type: "application/octet-stream",
                            body: bytes,
                        },
                        _ => Reply::fail(404, "No such file."),
                    },
                    "PUT" | "DELETE" => {
                        let put = m == "PUT";
                        let vault_exists = self.root.join("vuurtoren/vault.json").is_file();
                        let allowed =
                            match write_problem(&parts, put, &self.phones[phone], vault_exists) {
                                Ok(a) => a,
                                Err(problem) => return Reply::fail(403, &problem),
                            };
                        if put && body.len() > MAX_FILE {
                            return Reply::fail(413, "This file is too big to sync.");
                        }
                        if put && only_new && target.exists() {
                            return Reply::fail(409, "That file is already there.");
                        }
                        let done = if put {
                            write_atomic(&target, body)
                        } else {
                            match fs::remove_file(&target) {
                                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                                _ => Ok(()),
                            }
                        };
                        if let Err(e) = done {
                            return Reply::failed("could not save the file", &e);
                        }
                        let p = &mut self.phones[phone];
                        if let Some(device) = allowed.claim {
                            p.device = Some(device);
                            self.dirty = true;
                        }
                        if allowed.made_vault {
                            p.vault = true;
                            self.dirty = true;
                        }
                        Reply::json(200, json!({ "ok": true }))
                    }
                    _ => Reply::fail(404, "Not found."),
                }
            }
            // Start again on this computer, as on the server: the data moves aside, never deleted.
            // Only the phone that made the vault may.
            ("/api/sync/archives" | "/api/sync/archive" | "/api/sync/restore", _)
                if !self.phones[phone].vault =>
            {
                Reply::fail(
                    403,
                    "This phone may not replace the sync data. Use the device that started it.",
                )
            }
            ("/api/sync/archives", "GET") => {
                Reply::json(200, json!({ "ok": true, "archives": self.archives() }))
            }
            ("/api/sync/archive", "POST") => match self.archive(now) {
                Ok(name) => Reply::json(200, json!({ "ok": true, "archive": name })),
                Err(e) => Reply::failed("could not move the sync data", &e),
            },
            ("/api/sync/restore", "POST") => {
                let name = query.get("name").map(String::as_str).unwrap_or("");
                let replace = query.get("replace").is_some_and(|v| v == "1");
                self.restore(name, replace, now)
            }
            _ => Reply::fail(404, "Not found."),
        }
    }
}

const ROOT: &str = "vuurtoren";
const ARCHIVE_PREFIX: &str = "vuurtoren-replaced-";

/// `now` (seconds since 1970) as `YYYYMMDDTHHMMSSZ`, the server's archive stamp.
fn utc_stamp(now: u64) -> String {
    let (days, secs) = ((now / 86_400) as i64, now % 86_400);
    // Days to a civil date (H. Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z",
        secs / 3600,
        secs % 3600 / 60,
        secs % 60
    )
}

impl Lan {
    fn is_dir(&self, name: &str) -> bool {
        fs::symlink_metadata(self.root.join(name)).is_ok_and(|m| m.is_dir())
    }

    /// The archived sync data folders, newest first.
    fn archives(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(&self.root)
            .map(|rd| {
                rd.filter_map(Result::ok)
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.starts_with(ARCHIVE_PREFIX) && self.is_dir(n))
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names.reverse();
        names
    }

    /// Move `vuurtoren` aside as `vuurtoren-replaced-<time>`; None when there was nothing.
    fn archive(&self, now: u64) -> std::io::Result<Option<String>> {
        if !self.is_dir(ROOT) {
            return Ok(None);
        }
        let stamp = utc_stamp(now);
        let mut name = format!("{ARCHIVE_PREFIX}{stamp}");
        let mut n = 2;
        while self.is_dir(&name) {
            name = format!("{ARCHIVE_PREFIX}{stamp}-{n}");
            n += 1;
        }
        fs::rename(self.root.join(ROOT), self.root.join(&name))?;
        Ok(Some(name))
    }

    /// Put an archive back as the live data: 409 over live data unless `replace`, which moves
    /// the live data aside first, so nothing is lost either way.
    fn restore(&self, name: &str, replace: bool, now: u64) -> Reply {
        let plain = name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
        if !name.starts_with(ARCHIVE_PREFIX) || !plain || !self.is_dir(name) {
            return Reply::fail(404, "No such archive.");
        }
        if self.is_dir(ROOT) {
            if !replace {
                return Reply::fail(409, "Your computer already holds Vuurtoren sync data.");
            }
            if let Err(e) = self.archive(now) {
                return Reply::failed("could not move the sync data", &e);
            }
        }
        match fs::rename(self.root.join(name), self.root.join(ROOT)) {
            Ok(()) => Reply::json(200, json!({ "ok": true })),
            Err(e) => Reply::failed("could not restore the sync data", &e),
        }
    }
}

/// Write through a temporary file in the same folder, so a crash never leaves half a file.
fn write_atomic(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = target.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(
        "{TMP}{}",
        random_bytes::<8>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    ));
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(k: &str, v: &str) -> HashMap<String, String> {
        HashMap::from([(k.to_string(), v.to_string())])
    }

    /// The code, the computer's yes, and the token: the answer of the wait.
    fn pair_with_yes(lan: &mut Lan, code: &str, now: u64) -> serde_json::Value {
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            json!({ "code": code, "name": "Pixel", "wait": true })
                .to_string()
                .as_bytes(),
            now,
        );
        assert_eq!(r.status, 202, "the phone waits for the computer's yes");
        let v: serde_json::Value = serde_json::from_slice(&r.body).unwrap();
        let id = v["waiting"].as_str().unwrap().to_string();
        assert_eq!(lan.asking_json(now)["name"], "Pixel");
        assert!(lan.answer(&id, true));
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair/wait",
            &HashMap::new(),
            None,
            json!({ "waiting": id }).to_string().as_bytes(),
            now + 1,
        );
        assert_eq!(r.status, 200);
        serde_json::from_slice(&r.body).unwrap()
    }

    fn paired(lan: &mut Lan) -> String {
        let code = lan.new_code(1000);
        pair_with_yes(lan, &code, 1001)["token"]
            .as_str()
            .unwrap()
            .to_string()
    }

    #[test]
    fn hmac_matches_rfc_4231() {
        assert_eq!(
            hmac_sha256(b"Jefe", b"what do ya want for nothing?"),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    /// The computer proves it knows the code, bound to its certificate; each proof is a try.
    #[test]
    fn the_typed_code_is_proved_before_it_is_sent() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        lan.set_fingerprint("AB12");
        let code = lan.new_code(10);
        let nonce = "0123456789abcdef0123";
        let body = json!({ "nonce": nonce }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/prove",
            &HashMap::new(),
            None,
            body.as_bytes(),
            11,
        );
        assert_eq!(r.status, 200);
        let v: serde_json::Value = serde_json::from_slice(&r.body).unwrap();
        let want = hmac_sha256(
            code.replace('-', "").as_bytes(),
            &proof_message(nonce, "ab12"),
        );
        assert_eq!(v["proof"], want);
        // Bound to the certificate: another one gives another proof.
        assert_ne!(
            want,
            hmac_sha256(
                code.replace('-', "").as_bytes(),
                &proof_message(nonce, "cd34")
            )
        );
        // Proofs use up the code's tries: nobody collects them to guess the code.
        for _ in 1..CODE_TRIES {
            lan.dispatch(
                "POST",
                "/api/sync/prove",
                &HashMap::new(),
                None,
                body.as_bytes(),
                12,
            );
        }
        let r = lan.dispatch(
            "POST",
            "/api/sync/prove",
            &HashMap::new(),
            None,
            body.as_bytes(),
            13,
        );
        assert_eq!(r.status, 401);
    }

    /// Nothing goes to the phone before the computer says yes; "no" ends it.
    #[test]
    fn the_computer_says_yes_or_no_before_the_key_goes() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let code = lan.new_code_with(10, Some(json!({ "key": "AAAA" })));
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            json!({ "code": code, "name": "Pixel", "wait": true })
                .to_string()
                .as_bytes(),
            11,
        );
        assert_eq!(r.status, 202);
        assert!(!String::from_utf8_lossy(&r.body).contains("AAAA"));
        let id = serde_json::from_slice::<serde_json::Value>(&r.body).unwrap()["waiting"]
            .as_str()
            .unwrap()
            .to_string();
        let body = json!({ "waiting": id }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair/wait",
            &HashMap::new(),
            None,
            body.as_bytes(),
            12,
        );
        assert_eq!(r.status, 202);
        assert!(lan.phones.is_empty());
        assert!(lan.answer(&id, false));
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair/wait",
            &HashMap::new(),
            None,
            body.as_bytes(),
            13,
        );
        assert_eq!(r.status, 403);
        assert!(lan.phones.is_empty());
        // The code was used: it can't be tried again.
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair/wait",
            &HashMap::new(),
            None,
            body.as_bytes(),
            14,
        );
        assert_eq!(r.status, 401);
        assert_eq!(lan.asking_json(14), serde_json::Value::Null);
    }

    #[test]
    fn paths_are_checked_like_the_server() {
        assert!(sync_path(Some("vuurtoren/devices/abc/ev.kan"), false).is_ok());
        assert_eq!(sync_path(Some(""), true).unwrap(), Vec::<String>::new());
        for bad in ["../x", "a//b", "vuurtoren/./x", "a b", "a/b/c/d/e/f/g/h/i"] {
            assert_eq!(
                sync_path(Some(bad), false).unwrap_err().status,
                400,
                "{bad}"
            );
        }
    }

    #[test]
    fn another_folder_is_served_after_set_root() {
        let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut lan = Lan::new(a.path());
        let t = paired(&mut lan);
        assert!(lan.has_phones());
        lan.set_root(b.path());
        let path = q("path", "vuurtoren/devices/p1/a.kan");
        let r = lan.dispatch("PUT", "/api/sync/file", &path, Some(t.as_str()), b"x", 5);
        assert_eq!(r.status, 200);
        assert!(b.path().join("vuurtoren/devices/p1/a.kan").is_file());
        assert!(!a.path().join("vuurtoren").exists());
    }

    #[test]
    fn an_old_phone_is_told_to_update_and_a_late_phone_still_gets_its_time() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let code = lan.new_code(0);
        // A phone from before the yes: told to update, and the code stays.
        let old = json!({ "code": code, "name": "Pixel" }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            old.as_bytes(),
            1,
        );
        assert_eq!(r.status, 426);
        assert!(lan.code.is_some());
        // A phone that uses the code at the last second gets the full time to be answered.
        let late = json!({ "code": code, "name": "Pixel", "wait": true }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            late.as_bytes(),
            595,
        );
        assert_eq!(r.status, 202);
        let id = lan.asking_json(700)["id"].as_str().unwrap().to_string();
        assert!(lan.answer(&id, true));
        // A yes given in time still counts when the phone asks after the window.
        let wait = json!({ "waiting": id }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair/wait",
            &HashMap::new(),
            None,
            wait.as_bytes(),
            1300,
        );
        assert_eq!(r.status, 200);
    }

    #[test]
    fn a_code_pairs_once_and_runs_out() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let token = paired(&mut lan);
        assert_eq!(token.len(), 64);
        assert_eq!(lan.phones.len(), 1);
        assert_ne!(lan.phones[0].hash, token, "only the hash is kept");
        // Used: the same code no longer works.
        let again = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            b"{\"wait\":true}",
            1002,
        );
        assert_eq!(again.status, 401);
        // Expired, and too many wrong tries.
        let code = lan.new_code(0);
        let late = json!({ "code": code, "wait": true }).to_string();
        let r = lan.dispatch(
            "POST",
            "/api/sync/pair",
            &HashMap::new(),
            None,
            late.as_bytes(),
            601,
        );
        assert_eq!(r.status, 401);
        lan.new_code(0);
        for _ in 0..CODE_TRIES {
            lan.dispatch(
                "POST",
                "/api/sync/pair",
                &HashMap::new(),
                None,
                b"{\"code\":\"X\",\"wait\":true}",
                1,
            );
        }
        assert!(lan.code.as_ref().is_none_or(|c| c.tries >= CODE_TRIES));
    }

    #[test]
    fn a_phone_writes_its_own_folder_images_and_the_first_vault_only() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let put = |lan: &mut Lan, path: &str| {
            lan.dispatch("PUT", "/api/sync/file", &q("path", path), tok, b"x", 5)
                .status
        };
        assert_eq!(put(&mut lan, "vuurtoren/vault.json"), 200);
        assert_eq!(put(&mut lan, "vuurtoren/devices/phone1/seg-1.kan"), 200);
        assert_eq!(lan.phones[0].device.as_deref(), Some("phone1"));
        assert_eq!(put(&mut lan, "vuurtoren/devices/laptop/seg-1.kan"), 403);
        assert_eq!(put(&mut lan, "vuurtoren/blobs/abc"), 200);
        assert_eq!(put(&mut lan, "elsewhere.txt"), 403);
        // Read back, list, remove.
        let got = lan.dispatch(
            "GET",
            "/api/sync/file",
            &q("path", "vuurtoren/devices/phone1/seg-1.kan"),
            tok,
            b"",
            5,
        );
        assert_eq!((got.status, got.body.as_slice()), (200, b"x".as_slice()));
        let list = lan.dispatch(
            "GET",
            "/api/sync/list",
            &q("dir", "vuurtoren/devices"),
            tok,
            b"",
            5,
        );
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&list.body).unwrap()["names"],
            json!(["phone1"])
        );
        let del = lan.dispatch(
            "DELETE",
            "/api/sync/file",
            &q("path", "vuurtoren/devices/phone1/seg-1.kan"),
            tok,
            b"",
            5,
        );
        assert_eq!(del.status, 200);
        assert!(!dir
            .path()
            .join("vuurtoren/devices/phone1/seg-1.kan")
            .exists());
    }

    /// A link planted in the shared folder (a Syncthing peer) must not send a phone's reads or
    /// writes outside it, as `sync::inside` already guards the folder commands.
    #[cfg(unix)]
    #[test]
    fn links_in_the_folder_are_not_followed() {
        let (root, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::write(outside.path().join("secret"), b"s").unwrap();
        fs::create_dir_all(root.path().join("vuurtoren/devices")).unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("vuurtoren/devices/phone1"))
            .unwrap();
        let mut lan = Lan::new(root.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let get = lan.dispatch(
            "GET",
            "/api/sync/file",
            &q("path", "vuurtoren/devices/phone1/secret"),
            tok,
            b"",
            5,
        );
        assert_ne!(get.status, 200);
        let list = lan.dispatch(
            "GET",
            "/api/sync/list",
            &q("dir", "vuurtoren/devices/phone1"),
            tok,
            b"",
            5,
        );
        assert_ne!(list.status, 200);
        let put = lan.dispatch(
            "PUT",
            "/api/sync/file",
            &q("path", "vuurtoren/devices/phone1/seg-1.kan"),
            tok,
            b"x",
            5,
        );
        assert_ne!(put.status, 200);
        assert!(!outside.path().join("seg-1.kan").exists());
    }

    /// `create` sends `If-None-Match: *` and needs a 409 when the file is there, as server/api
    /// answers; without it a create quietly overwrote.
    #[test]
    fn a_create_does_not_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let path = q("path", "vuurtoren/vault.json");
        let first = lan.dispatch_request("PUT", "/api/sync/file", &path, tok, true, b"one", 5);
        assert_eq!(first.status, 200);
        let again = lan.dispatch_request("PUT", "/api/sync/file", &path, tok, true, b"two", 5);
        assert_eq!(again.status, 409);
        assert_eq!(
            fs::read(dir.path().join("vuurtoren/vault.json")).unwrap(),
            b"one"
        );
    }

    /// Only a paired phone's file upload may send a big body.
    #[test]
    fn a_big_body_only_for_a_paired_upload() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        assert_eq!(
            lan.body_limit("PUT", "/api/sync/file", Some(t.as_str())),
            MAX_FILE
        );
        assert_eq!(lan.body_limit("PUT", "/api/sync/file", None), SMALL_BODY);
        assert_eq!(
            lan.body_limit("PUT", "/api/sync/file", Some("nope")),
            SMALL_BODY
        );
        assert_eq!(lan.body_limit("POST", "/api/sync/pair", None), SMALL_BODY);
        assert_eq!(lan.body_limit("POST", "/nlp/ocr", Some(&t)), NLP_BODY);
        assert_eq!(lan.body_limit("POST", "/nlp/ocr", None), SMALL_BODY);
        // A scanned page's photo and its hint: the server's 30 MB photo limit and the form.
        assert_eq!(lan.body_limit("POST", "/nlp/ocr/page", Some(&t)), NLP_BODY);
        assert_eq!(lan.body_limit("POST", "/nlp/ocr/page", None), SMALL_BODY);
        assert_eq!(lan.body_limit("POST", "/nlp/ocr/pages", Some(&t)), NLP_BODY);
        assert_eq!(
            lan.body_limit("POST", "/nlp/admin/packs", Some(&t)),
            SMALL_BODY
        );
    }

    #[test]
    fn nlp_routes_are_an_exact_list() {
        assert_eq!(nlp_route("POST", "/nlp/ocr/text"), Some("/ocr/text"));
        assert_eq!(
            nlp_route("POST", "/nlp/analyze/text"),
            Some("/analyze/text")
        );
        assert_eq!(nlp_route("GET", "/nlp/health"), Some("/health"));
        assert_eq!(nlp_route("POST", "/nlp/ocr/page"), Some("/ocr/page"));
        assert_eq!(nlp_route("POST", "/nlp/ocr/pages"), Some("/ocr/pages"));
        for (m, p) in [
            ("GET", "/nlp/ocr/text"),
            ("GET", "/nlp/ocr/page"),
            ("PUT", "/nlp/ocr/page"),
            ("GET", "/nlp/ocr/pages"),
            ("POST", "/nlp/ocr/page/"),
            ("POST", "/nlp/ocr/pagesx"),
            ("POST", "/nlp/ocr/page/1"),
            ("POST", "/nlp/ocr%2Fpage"),
            ("POST", "/nlp/admin/packs"),
            ("GET", "/nlp/admin/packs"),
            ("GET", "/nlp/packs/nl.zip"),
            ("POST", "/nlp/gloss"),
            ("POST", "/nlp/translate"),
            ("POST", "/nlp/course/ocr"),
            ("GET", "/nlp/speech"),
            ("POST", "/nlp/listen"),
            ("POST", "/nlp/ocr%2Ftext"),
            ("POST", "/nlp"),
            ("POST", "/nlpx/ocr"),
            ("POST", "/ocr/text"),
        ] {
            assert_eq!(nlp_route(m, p), None, "{m} {p}");
        }
    }

    #[test]
    fn only_the_parameters_an_import_uses_go_on() {
        assert_eq!(nlp_target("/ocr/text", Some("x=1")), "/ocr/text");
        assert_eq!(nlp_target("/ocr", None), "/ocr");
        assert_eq!(
            nlp_target("/ocr", Some("lang=nl&review=true&x=1")),
            "/ocr?lang=nl&review=true"
        );
        assert_eq!(nlp_target("/ocr", Some("x=1")), "/ocr");
        assert_eq!(
            nlp_target("/ocr", Some("lang=n%26l&review=1")),
            "/ocr?lang=n%26l&review=1"
        );
        assert_eq!(nlp_target("/health", Some("lang=nl")), "/health");
        assert_eq!(nlp_target("/ocr/page", Some("lang=nl")), "/ocr/page");
    }

    #[test]
    fn only_a_paired_phone_passes_the_nlp_gate() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/ocr/text", None)
                .unwrap_err()
                .status,
            404
        );
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/ocr/text", Some("nope"))
                .unwrap_err()
                .status,
            404
        );
        let t = paired(&mut lan);
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/ocr/text", Some(&t)).unwrap(),
            "/ocr/text"
        );
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/admin/packs", Some(&t))
                .unwrap_err()
                .status,
            404
        );
        lan.set_moved(true);
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/ocr/text", Some(&t))
                .unwrap_err()
                .status,
            410
        );
        lan.set_moved(false);
        let h = lan.phones_json()[0]["hash"].as_str().unwrap().to_string();
        lan.remove_phone(&h);
        assert_eq!(
            lan.nlp_gate("POST", "/nlp/ocr/text", Some(&t))
                .unwrap_err()
                .status,
            404
        );
    }

    /// Start again on the computer, as on the server. The data moves aside, never deleted, and
    /// comes back with restore.
    #[test]
    fn archive_moves_the_data_aside_and_restore_brings_it_back() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let put = |lan: &mut Lan, path: &str| {
            lan.dispatch("PUT", "/api/sync/file", &q("path", path), tok, b"x", 5)
                .status
        };
        assert_eq!(put(&mut lan, "vuurtoren/vault.json"), 200);
        assert_eq!(put(&mut lan, "vuurtoren/devices/phone1/seg-1.kan"), 200);
        let none = HashMap::new();
        let moved = lan.dispatch("POST", "/api/sync/archive", &none, tok, b"", 1_764_749_525);
        assert_eq!(moved.status, 200);
        let name = serde_json::from_slice::<serde_json::Value>(&moved.body).unwrap()["archive"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(name, "vuurtoren-replaced-20251203T081205Z");
        assert!(!dir.path().join("vuurtoren").exists());
        assert!(dir.path().join(&name).join("vault.json").is_file());
        let list = lan.dispatch("GET", "/api/sync/archives", &none, tok, b"", 5);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&list.body).unwrap()["archives"],
            json!([name])
        );
        let back = lan.dispatch("POST", "/api/sync/restore", &q("name", &name), tok, b"", 5);
        assert_eq!(back.status, 200);
        assert!(dir
            .path()
            .join("vuurtoren/devices/phone1/seg-1.kan")
            .is_file());
    }

    /// A failed write tells the phone in a sentence; the OS error stays on the computer.
    #[test]
    fn a_failed_write_answers_a_sentence_without_the_os_error() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let put = |lan: &mut Lan, path: &str| {
            lan.dispatch("PUT", "/api/sync/file", &q("path", path), tok, b"x", 5)
        };
        assert_eq!(
            put(&mut lan, "vuurtoren/devices/phone1/a/b.kan").status,
            200
        );
        // A folder is where the file should go, so the write fails.
        let failed = put(&mut lan, "vuurtoren/devices/phone1/a");
        assert_eq!(failed.status, 500);
        let v: serde_json::Value = serde_json::from_slice(&failed.body).unwrap();
        assert_eq!(
            v["error"],
            "Your computer could not do this. Try again later."
        );
    }

    #[test]
    fn restore_keeps_live_data_unless_told_to_replace_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let t = paired(&mut lan);
        let tok = Some(t.as_str());
        let path = q("path", "vuurtoren/vault.json");
        assert_eq!(
            lan.dispatch("PUT", "/api/sync/file", &path, tok, b"old", 5)
                .status,
            200
        );
        let none = HashMap::new();
        let moved = lan.dispatch("POST", "/api/sync/archive", &none, tok, b"", 100);
        let name = serde_json::from_slice::<serde_json::Value>(&moved.body).unwrap()["archive"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(
            lan.dispatch("PUT", "/api/sync/file", &path, tok, b"new", 5)
                .status,
            200
        );
        let named = q("name", &name);
        let over = lan.dispatch("POST", "/api/sync/restore", &named, tok, b"", 200);
        assert_eq!(over.status, 409);
        let v: serde_json::Value = serde_json::from_slice(&over.body).unwrap();
        assert_eq!(
            v["error"],
            "Your computer already holds Vuurtoren sync data."
        );
        let mut replace = named.clone();
        replace.insert("replace".into(), "1".into());
        assert_eq!(
            lan.dispatch("POST", "/api/sync/restore", &replace, tok, b"", 200)
                .status,
            200
        );
        assert_eq!(
            fs::read(dir.path().join("vuurtoren/vault.json")).unwrap(),
            b"old"
        );
        // The data it replaced was moved aside too, not lost.
        let list = lan.dispatch("GET", "/api/sync/archives", &none, tok, b"", 5);
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&list.body).unwrap()["archives"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let bad = q("name", "../etc");
        assert_eq!(
            lan.dispatch("POST", "/api/sync/restore", &bad, tok, b"", 5)
                .status,
            404
        );
    }

    #[test]
    fn only_the_phone_that_made_the_vault_may_start_again() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let first = paired(&mut lan);
        let other = paired(&mut lan);
        let path = q("path", "vuurtoren/vault.json");
        let made = lan.dispatch(
            "PUT",
            "/api/sync/file",
            &path,
            Some(first.as_str()),
            b"v",
            5,
        );
        assert_eq!(made.status, 200);
        let none = HashMap::new();
        let r = lan.dispatch(
            "POST",
            "/api/sync/archive",
            &none,
            Some(other.as_str()),
            b"",
            5,
        );
        assert_eq!(r.status, 403);
        assert!(dir.path().join("vuurtoren/vault.json").is_file());
    }

    /// A computer that moved to another place tells its phones, and serves them nothing.
    #[test]
    fn a_computer_that_moved_tells_its_phones() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let token = paired(&mut lan);
        lan.set_moved(true);
        let r = lan.dispatch(
            "GET",
            "/api/sync/list",
            &q("dir", ""),
            Some(&token),
            b"",
            2000,
        );
        assert_eq!(r.status, 410);
        let v: serde_json::Value = serde_json::from_slice(&r.body).unwrap();
        assert!(v["error"]
            .as_str()
            .unwrap()
            .starts_with("Your computer syncs through another sync option now."));
        // Sharing again (a new code): the phone syncs as before.
        lan.set_moved(false);
        let r = lan.dispatch(
            "GET",
            "/api/sync/list",
            &q("dir", ""),
            Some(&token),
            b"",
            2001,
        );
        assert_eq!(r.status, 200);
    }

    #[test]
    fn nothing_without_a_paired_token() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let r = lan.dispatch(
            "GET",
            "/api/sync/list",
            &HashMap::new(),
            Some("nope"),
            b"",
            1,
        );
        assert_eq!(r.status, 401);
        // Not even what answers here, to anyone without a token.
        let h = lan.dispatch("GET", "/api/health", &HashMap::new(), None, b"", 1);
        assert_eq!(h.status, 404);
        let token = paired(&mut lan);
        let h = lan.dispatch(
            "GET",
            "/api/health",
            &HashMap::new(),
            Some(&token),
            b"",
            2000,
        );
        assert_eq!(h.status, 200);
    }

    #[test]
    fn the_phone_gets_the_handover_once_and_phones_are_saved() {
        let dir = tempfile::tempdir().unwrap();
        let mut lan = Lan::new(dir.path());
        let code = lan.new_code_with(10, Some(json!({ "place": "lan", "key": "AAAA" })));
        let v = pair_with_yes(&mut lan, &code, 11);
        assert_eq!(v["handover"]["key"], "AAAA");
        assert!(lan.take_dirty());
        assert!(!lan.take_dirty());
        // Saved and read back; removing a phone stops its token.
        let mut again = Lan::new(dir.path());
        again.load_phones(&lan.phones_json());
        assert_eq!(again.phones, lan.phones);
        let token = v["token"].as_str().unwrap();
        let hash = again.phones[0].hash.clone();
        again.remove_phone(&hash);
        let r = again.dispatch(
            "GET",
            "/api/sync/list",
            &HashMap::new(),
            Some(token),
            b"",
            12,
        );
        assert_eq!(r.status, 401);
    }
}
