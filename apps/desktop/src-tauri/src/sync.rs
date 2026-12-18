//! Sync on this device: on a computer a folder you already sync (Syncthing, Dropbox, iCloud Drive) as the
//! place for Vuurtoren's encrypted sync files, and requests to sync places the page cannot reach
//! itself (many WebDAV servers send no CORS headers for the app).
//!
//! The web app only names a folder the user picked (kept in the config) and paths inside it;
//! every path part is a plain file name and links are not followed, so nothing outside that
//! folder can be reached.
//!
//! Requests go only to addresses the user allowed (a question from the app the first time a
//! sync place's address is used), never follow a redirect to another address, carry no
//! cookies, and stop reading an answer as soon as it is larger than a sync file can be. A phone
//! syncs with a server only, so the folder half is for computers.

// Phones have no sync folders.
#![cfg_attr(mobile, allow(dead_code))]

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tokio::sync::oneshot;

use tauri::Url;

/// Largest request or file body (one sync file is far smaller).
pub const MAX_BODY: usize = 64 * 1024 * 1024;
/// Redirects followed within one address (a WebDAV server adding a trailing slash).
const MAX_REDIRECTS: usize = 5;
/// Request headers the page may not set: the app sends its own Host and length, keeps no
/// cookies, and the hop-by-hop headers belong to the connection, not to the request.
const DROPPED_HEADERS: [&str; 13] = [
    "host",
    "cookie",
    "cookie2",
    "content-length",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];
/// Methods a sync place needs (WebDAV adds PROPFIND and MKCOL).
const METHODS: [&str; 8] = [
    "GET", "HEAD", "PUT", "POST", "DELETE", "PROPFIND", "MKCOL", "OPTIONS",
];

/// One path part: letters, digits, `.`, `_` and `-`; never `.` or `..`.
fn valid_part(part: &str) -> bool {
    !part.is_empty()
        && part != "."
        && part != ".."
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// A relative, `/`-separated path inside a sync folder (empty for the folder itself when
/// `allow_empty`).
pub fn relative(path: &str, allow_empty: bool) -> Result<PathBuf, String> {
    if path.is_empty() {
        return if allow_empty {
            Ok(PathBuf::new())
        } else {
            Err("A file name is needed.".into())
        };
    }
    let mut out = PathBuf::new();
    for part in path.split('/') {
        if !valid_part(part) {
            return Err(format!(
                "\"{path}\" is not a path inside the folder (letters, digits, . _ - and / only)."
            ));
        }
        out.push(part);
    }
    Ok(out)
}

/// The sync folder, if it is one the user picked.
pub fn allowed_root(root: &str, roots: &[String]) -> Result<PathBuf, String> {
    if roots.iter().any(|r| r == root) {
        Ok(PathBuf::from(root))
    } else {
        Err("Choose the folder in Settings first.".into())
    }
}

/// `path` inside the sync folder, refusing symbolic links on the way: a device that syncs the
/// same folder (a Syncthing peer, a shared Dropbox folder) could otherwise place a link that
/// sends Vuurtoren's reads and writes elsewhere on this computer. Parts that do not exist yet
/// are fine (`put` creates them as plain folders); what exists must resolve inside the folder.
pub fn inside(root: &Path, path: &str, allow_empty: bool) -> Result<PathBuf, String> {
    let rel = relative(path, allow_empty)?;
    // The folder the user picked may itself be a link (a Dropbox folder kept on another disk).
    // The web app's desktopStore.ts (FOLDER_GONE) reads this sentence as "Cannot reach the folder".
    let base = std::fs::canonicalize(root)
        .map_err(|e| format!("The folder {} cannot be opened: {e}", root.display()))?;
    let mut at = base.clone();
    for part in rel.components() {
        at.push(part);
        match std::fs::symlink_metadata(&at) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(format!(
                    "{} is a link to another place. Vuurtoren only uses plain files and folders inside the folder you chose.",
                    at.display()
                ));
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(base.join(&rel)),
            Err(e) => return Err(format!("Could not read {}: {e}", at.display())),
        }
    }
    let real =
        std::fs::canonicalize(&at).map_err(|e| format!("Could not read {}: {e}", at.display()))?;
    if !real.starts_with(&base) {
        return Err(format!("{} is outside the folder you chose.", at.display()));
    }
    Ok(at)
}

/// Names directly inside `dir` (empty when it does not exist).
pub fn list(root: &Path, dir: &str) -> Result<Vec<String>, String> {
    let path = inside(root, dir, true)?;
    let entries = match std::fs::read_dir(&path) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(format!("Could not read {}: {e}", path.display())),
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        // Our own half-written files and other tools' hidden files are not sync files.
        .filter(|n| !n.starts_with('.') && valid_part(n))
        .collect();
    names.sort();
    Ok(names)
}

pub fn get(root: &Path, path: &str) -> Result<Option<Vec<u8>>, String> {
    let file = inside(root, path, false)?;
    // A sync file is never larger than a request body may be.
    if std::fs::metadata(&file).is_ok_and(|m| m.len() > MAX_BODY as u64) {
        return Err(format!(
            "{} is too large to be a sync file.",
            file.display()
        ));
    }
    match std::fs::read(&file) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {}: {e}", file.display())),
    }
}

/// Write a file whole: to a hidden temporary file next to it, then renamed, so a syncing tool
/// never copies half of it.
pub fn put(root: &Path, path: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_BODY {
        return Err("This file is too large to sync.".into());
    }
    let file = inside(root, path, false)?;
    let dir = file.parent().ok_or("A file name is needed.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    // Checked again now that the folders exist (another program may have made one a link).
    let file = inside(root, path, false)?;
    let dir = file.parent().ok_or("A file name is needed.")?;
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    let tmp = dir.join(format!(".{name}.writing"));
    // A leftover (or planted) temporary file goes first; `create_new` never follows a link.
    let _ = std::fs::remove_file(&tmp);
    let written = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .and_then(|mut f| {
            use std::io::Write as _;
            f.write_all(bytes)
        });
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("Could not write {}: {e}", tmp.display()));
    }
    // A rename replaces what is at `file` (a link itself, never what it points to).
    std::fs::rename(&tmp, &file).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not write {}: {e}", file.display())
    })
}

pub fn remove(root: &Path, path: &str) -> Result<(), String> {
    let file = inside(root, path, false)?;
    match std::fs::remove_file(&file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove {}: {e}", file.display())),
    }
}

/// Renames a folder or file inside the sync folder. It never overwrites and never deletes.
/// Returns false when `from` is not there.
pub fn move_dir(root: &Path, from: &str, to: &str) -> Result<bool, String> {
    let src = inside(root, from, false)?;
    let dst = inside(root, to, false)?;
    match std::fs::symlink_metadata(&src) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("Could not read {}: {e}", src.display())),
    }
    // Between this check and the rename only an empty folder could be replaced, since rename
    // refuses a non-empty one, so nothing can be lost.
    if std::fs::symlink_metadata(&dst).is_ok() {
        return Err(format!("{to} is already in the folder."));
    }
    std::fs::rename(&src, &dst)
        .map_err(|e| format!("Could not move {} to {}: {e}", src.display(), dst.display()))?;
    Ok(true)
}

/// A sync request's address and method, checked: http(s) only, the methods a sync place needs.
pub fn check_request(url: &str, method: &str) -> Result<(Url, String), String> {
    let parsed = Url::parse(url).map_err(|_| format!("\"{url}\" is not a web address."))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("A sync address must start with https:// or http://.".into());
    }
    if parsed.host_str().is_none() {
        return Err(format!("\"{url}\" is not a web address."));
    }
    let m = method.to_ascii_uppercase();
    if !METHODS.contains(&m.as_str()) {
        return Err(format!("The method {method} is not used for sync."));
    }
    Ok((parsed, m))
}

/// How long a sync request waits for its answer: two minutes, or what the page asks for, up to
/// fifteen (adding a text through the computer: OCR, or its language server starting first).
pub fn request_timeout(asked: Option<u64>) -> Duration {
    Duration::from_secs(asked.unwrap_or(120).clamp(1, 900))
}

/// Said when the page stopped a request (Cancel, a time limit); the page no longer waits for it.
pub const STOPPED: &str = "The request was stopped.";
/// Cancels kept for requests that never came (the page cancelled one that had already ended).
const MAX_EARLY: usize = 64;

/// The requests waiting to be stopped, and the names cancelled before their request came
/// (oldest first, at most `MAX_EARLY`).
#[derive(Default)]
struct Pending {
    waiting: HashMap<String, oneshot::Sender<()>>,
    early: VecDeque<String>,
}

/// Requests the page may still stop (`sync_cancel`), by the name it gave each one.
#[derive(Default)]
pub struct Cancels(Arc<Mutex<Pending>>);

/// One request's way to be stopped; it leaves `Cancels` when dropped.
pub struct Watch {
    id: Option<String>,
    stop: Option<oneshot::Receiver<()>>,
    cancels: Arc<Mutex<Pending>>,
}

impl Cancels {
    /// Watch the request named `id` (none: it can't be stopped).
    pub fn watch(&self, id: Option<&str>) -> Watch {
        let Some(id) = id else {
            return Watch {
                id: None,
                stop: None,
                cancels: self.0.clone(),
            };
        };
        let (tx, rx) = oneshot::channel();
        let mut pending = self.0.lock().unwrap();
        if let Some(at) = pending.early.iter().position(|e| e == id) {
            pending.early.remove(at);
            let _ = tx.send(());
        } else {
            pending.waiting.insert(id.to_string(), tx);
        }
        Watch {
            id: Some(id.to_string()),
            stop: Some(rx),
            cancels: self.0.clone(),
        }
    }

    /// Stop the request named `id`, now or as soon as it is watched. Past `MAX_EARLY` early
    /// cancels, the oldest is forgotten.
    pub fn cancel(&self, id: &str) {
        let mut pending = self.0.lock().unwrap();
        if let Some(tx) = pending.waiting.remove(id) {
            let _ = tx.send(());
            return;
        }
        if pending.early.iter().any(|e| e == id) {
            return;
        }
        if pending.early.len() >= MAX_EARLY {
            pending.early.pop_front();
        }
        pending.early.push_back(id.to_string());
    }

    #[cfg(test)]
    fn is_empty(&self) -> bool {
        let pending = self.0.lock().unwrap();
        pending.waiting.is_empty() && pending.early.is_empty()
    }
}

impl Watch {
    /// `fut`'s answer, or `STOPPED` as soon as the request is cancelled (`fut` is dropped, which
    /// ends the connection).
    pub async fn run<T>(
        mut self,
        fut: impl std::future::Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let Some(stop) = self.stop.take() else {
            return fut.await;
        };
        tokio::select! {
            answer = fut => answer,
            Ok(()) = stop => Err(STOPPED.to_string()),
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        if let Some(id) = &self.id {
            self.cancels.lock().unwrap().waiting.remove(id);
        }
    }
}

/// The address a permission is kept for: scheme, host and port (`https://dav.example.org`).
pub fn origin(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// The page's request headers without the ones the app sets itself or never sends.
pub fn request_headers(headers: &HashMap<String, String>) -> Vec<(&str, &str)> {
    headers
        .iter()
        .filter(|(name, _)| {
            let lower = name.to_ascii_lowercase();
            !DROPPED_HEADERS.contains(&lower.as_str())
        })
        .map(|(n, v)| (n.as_str(), v.as_str()))
        .collect()
}

/// Answer headers for the page (cookies are not kept, so `Set-Cookie` is left out).
pub fn response_headers(headers: &reqwest::header::HeaderMap) -> HashMap<String, String> {
    headers
        .iter()
        .filter(|(name, _)| *name != reqwest::header::SET_COOKIE)
        .filter_map(|(k, v)| {
            v.to_str()
                .ok()
                .map(|v| (k.as_str().to_string(), v.to_string()))
        })
        .collect()
}

/// Redirects are followed only within the address the request went to: a redirect elsewhere
/// comes back to the page as the 3xx answer it is.
pub fn redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let same = attempt
            .previous()
            .first()
            .is_some_and(|first| origin(first) == origin(attempt.url()));
        if same && attempt.previous().len() <= MAX_REDIRECTS {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

/// The answer's body, read piece by piece and given up as soon as it is larger than `max`.
/// The error names the address it came from, the place the user chose.
pub async fn read_capped(mut res: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    let too_large = format!(
        "{} sent more than a sync file can hold.",
        res.url().host_str().unwrap_or_default()
    );
    if res.content_length().is_some_and(|n| n > max as u64) {
        return Err(too_large);
    }
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if body.len() + chunk.len() > max {
            return Err(too_large);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sync request waits two minutes; adding a text through the computer (OCR, a language
    /// server that starts) may ask for longer, up to fifteen minutes.
    #[test]
    fn a_request_may_ask_for_a_longer_wait() {
        assert_eq!(request_timeout(None), Duration::from_secs(120));
        assert_eq!(request_timeout(Some(900)), Duration::from_secs(900));
        assert_eq!(request_timeout(Some(100_000)), Duration::from_secs(900));
        assert_eq!(request_timeout(Some(0)), Duration::from_secs(1));
    }

    /// Cancel stops a request that waits, also when the cancel comes before the request is
    /// registered; a request that was not cancelled runs to its end.
    #[test]
    fn a_cancelled_request_stops_waiting() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        rt.block_on(async {
            let cancels = Cancels::default();
            let forever = std::future::pending::<Result<u8, String>>();
            let stop = cancels.watch(Some("a"));
            cancels.cancel("a");
            assert_eq!(stop.run(forever).await, Err(STOPPED.to_string()));
            // Cancelled first, registered after: stopped at once.
            cancels.cancel("b");
            let stop = cancels.watch(Some("b"));
            let forever = std::future::pending::<Result<u8, String>>();
            assert_eq!(stop.run(forever).await, Err(STOPPED.to_string()));
            // Not cancelled, or without a name: the answer comes through.
            assert_eq!(cancels.watch(Some("c")).run(async { Ok(7) }).await, Ok(7));
            assert_eq!(cancels.watch(None).run(async { Ok(8) }).await, Ok(8));
            // Nothing is kept once requests end.
            assert!(cancels.is_empty());
        });
    }

    /// Past the limit, only the oldest early cancel is dropped: a newer one still stops its
    /// request when it comes.
    #[test]
    fn early_cancels_past_the_limit_drop_only_the_oldest() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .unwrap();
        rt.block_on(async {
            let cancels = Cancels::default();
            for n in 0..=MAX_EARLY {
                cancels.cancel(&format!("r{n}"));
            }
            let forever = std::future::pending::<Result<u8, String>>();
            let stop = cancels.watch(Some("r1"));
            let ran = tokio::time::timeout(Duration::from_secs(1), stop.run(forever)).await;
            assert_eq!(ran, Ok(Err(STOPPED.to_string())));
            // The oldest is gone: its request runs.
            assert_eq!(cancels.watch(Some("r0")).run(async { Ok(7) }).await, Ok(7));
        });
    }

    #[test]
    fn folders_move_aside_and_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        put(root, "vuurtoren/vault.json", b"v").unwrap();
        assert_eq!(
            move_dir(root, "vuurtoren", "vuurtoren-replaced-1"),
            Ok(true)
        );
        assert_eq!(
            get(root, "vuurtoren-replaced-1/vault.json").unwrap(),
            Some(b"v".to_vec())
        );
        assert!(list(root, "vuurtoren").unwrap().is_empty());
        assert_eq!(move_dir(root, "vuurtoren", "x"), Ok(false));
    }

    #[test]
    fn refuses_to_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        put(root, "a/f", b"a").unwrap();
        put(root, "b/f", b"b").unwrap();
        assert_eq!(
            move_dir(root, "a", "b").unwrap_err(),
            "b is already in the folder."
        );
        assert_eq!(get(root, "a/f").unwrap(), Some(b"a".to_vec()));
        assert_eq!(get(root, "b/f").unwrap(), Some(b"b".to_vec()));
        // An empty folder would be replaced by rename(2) on Linux, and a file is no place either.
        std::fs::create_dir(root.join("b2")).unwrap();
        std::fs::write(root.join("b3"), b"x").unwrap();
        assert!(move_dir(root, "a", "b2").is_err());
        assert!(move_dir(root, "a", "b3").is_err());
        assert_eq!(get(root, "a/f").unwrap(), Some(b"a".to_vec()));
    }

    #[test]
    fn moves_stay_inside_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(move_dir(root, "../x", "y").is_err());
        assert!(move_dir(root, "a", "../y").is_err());
        #[cfg(unix)]
        {
            let other = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(other.path(), root.join("vuurtoren")).unwrap();
            assert!(move_dir(root, "vuurtoren", "z").is_err());
            assert!(other.path().exists());
        }
    }

    /// The web app tells a folder that is not there by this sentence (desktopStore.ts FOLDER_GONE).
    #[test]
    fn a_folder_that_is_not_there_says_it_cannot_be_opened() {
        let err = inside(Path::new("/nonexistent-vuurtoren"), "", true).unwrap_err();
        assert!(err.starts_with("The folder "), "{err}");
        assert!(err.contains(" cannot be opened: "), "{err}");
    }

    #[test]
    fn paths_stay_inside_the_folder() {
        assert_eq!(
            relative("vuurtoren/devices/ab12/01J.kev", false).unwrap(),
            PathBuf::from("vuurtoren")
                .join("devices")
                .join("ab12")
                .join("01J.kev")
        );
        assert!(relative("", true).unwrap().as_os_str().is_empty());
        for bad in [
            "",
            "../x",
            "a/../b",
            "/etc/passwd",
            "a//b",
            "a/./b",
            "a\\b",
            "C:/x",
            "a b",
            "vuurtoren/ü",
            ".",
        ] {
            assert!(relative(bad, false).is_err(), "{bad} should be refused");
        }
    }

    #[test]
    fn only_a_picked_folder_is_a_root() {
        let roots = vec!["/home/me/Sync".to_string()];
        assert!(allowed_root("/home/me/Sync", &roots).is_ok());
        assert_eq!(
            allowed_root("/home/me", &roots).unwrap_err(),
            "Choose the folder in Settings first."
        );
        assert!(allowed_root("/home/me/Sync/..", &roots).is_err());
    }

    #[test]
    fn files_are_written_whole_listed_read_and_removed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(list(root, "vuurtoren").unwrap(), Vec::<String>::new());
        assert_eq!(get(root, "vuurtoren/vault.json").unwrap(), None);
        put(root, "vuurtoren/devices/ab/1.kev", b"one").unwrap();
        put(root, "vuurtoren/vault.json", b"{}").unwrap();
        assert_eq!(
            list(root, "vuurtoren").unwrap(),
            vec!["devices", "vault.json"]
        );
        assert_eq!(list(root, "vuurtoren/devices/ab").unwrap(), vec!["1.kev"]);
        assert_eq!(
            get(root, "vuurtoren/devices/ab/1.kev").unwrap(),
            Some(b"one".to_vec())
        );
        // No temporary file is left behind; a hidden one would not be listed anyway.
        std::fs::write(root.join("vuurtoren/.x.writing"), b"half").unwrap();
        assert_eq!(
            list(root, "vuurtoren").unwrap(),
            vec!["devices", "vault.json"]
        );
        put(root, "vuurtoren/devices/ab/1.kev", b"two").unwrap();
        assert_eq!(
            get(root, "vuurtoren/devices/ab/1.kev").unwrap(),
            Some(b"two".to_vec())
        );
        remove(root, "vuurtoren/devices/ab/1.kev").unwrap();
        remove(root, "vuurtoren/devices/ab/1.kev").unwrap();
        assert_eq!(
            list(root, "vuurtoren/devices/ab").unwrap(),
            Vec::<String>::new()
        );
        assert!(put(root, "../outside", b"x").is_err());
    }

    #[test]
    fn requests_are_http_with_sync_methods() {
        assert!(check_request("https://dav.example.org/vuurtoren/", "propfind").is_ok());
        assert_eq!(
            check_request("http://192.168.1.4:8080/x", "MKCOL")
                .unwrap()
                .1,
            "MKCOL"
        );
        assert!(check_request("file:///etc/passwd", "GET").is_err());
        assert!(check_request("ftp://example.org/", "GET").is_err());
        assert!(check_request("not a url", "GET").is_err());
        assert!(check_request("https://example.org/", "CONNECT").is_err());
        assert!(check_request("https://example.org/", "TRACE").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_in_the_sync_folder_are_not_followed() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Sync");
        let elsewhere = dir.path().join("elsewhere");
        std::fs::create_dir_all(root.join("vuurtoren")).unwrap();
        std::fs::create_dir_all(&elsewhere).unwrap();
        std::fs::write(elsewhere.join("secret"), b"private").unwrap();

        // A folder that is a link: nothing is listed, read or written through it.
        symlink(&elsewhere, root.join("vuurtoren").join("devices")).unwrap();
        assert!(list(&root, "vuurtoren/devices").is_err());
        assert!(get(&root, "vuurtoren/devices/secret").is_err());
        assert!(put(&root, "vuurtoren/devices/new.kev", b"x").is_err());
        assert!(remove(&root, "vuurtoren/devices/secret").is_err());
        assert!(!elsewhere.join("new.kev").exists());
        assert!(elsewhere.join("secret").exists());

        // A file that is a link is not read; writing replaces the link, not its target.
        symlink(
            elsewhere.join("secret"),
            root.join("vuurtoren").join("vault.json"),
        )
        .unwrap();
        assert!(get(&root, "vuurtoren/vault.json").is_err());
        assert!(put(&root, "vuurtoren/vault.json", b"{}").is_err());
        assert_eq!(std::fs::read(elsewhere.join("secret")).unwrap(), b"private");

        // A planted temporary file that is a link is removed, not written through.
        symlink(
            elsewhere.join("secret"),
            root.join("vuurtoren").join(".a.kev.writing"),
        )
        .unwrap();
        put(&root, "vuurtoren/a.kev", b"mine").unwrap();
        assert_eq!(std::fs::read(elsewhere.join("secret")).unwrap(), b"private");
        assert_eq!(
            get(&root, "vuurtoren/a.kev").unwrap(),
            Some(b"mine".to_vec())
        );

        // The chosen folder itself may be a link (a synced folder kept on another disk).
        let alias = dir.path().join("SyncAlias");
        symlink(&root, &alias).unwrap();
        assert_eq!(
            get(&alias, "vuurtoren/a.kev").unwrap(),
            Some(b"mine".to_vec())
        );
    }

    #[test]
    fn the_page_cannot_set_connection_or_cookie_headers() {
        let headers: HashMap<String, String> = [
            ("Authorization", "Basic eA=="),
            ("Depth", "1"),
            ("Content-Type", "application/octet-stream"),
            ("Host", "169.254.169.254"),
            ("Cookie", "session=1"),
            ("Connection", "upgrade"),
            ("Transfer-Encoding", "chunked"),
            ("content-length", "1"),
            ("Proxy-Authorization", "x"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let mut kept: Vec<&str> = request_headers(&headers)
            .into_iter()
            .map(|(n, _)| n)
            .collect();
        kept.sort();
        assert_eq!(kept, vec!["Authorization", "Content-Type", "Depth"]);
    }

    /// A tiny HTTP server for the request tests: answers each path with a canned response.
    fn serve(answers: HashMap<&'static str, String>) -> u16 {
        use std::io::{BufRead as _, BufReader, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let path = line.split(' ').nth(1).unwrap_or("/").to_string();
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).unwrap_or(0) <= 2 {
                        break;
                    }
                }
                let answer = answers.get(path.as_str()).cloned().unwrap_or_else(|| {
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".into()
                });
                let mut stream = stream;
                let _ = stream.write_all(answer.replace("{port}", &port.to_string()).as_bytes());
            }
        });
        port
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    #[test]
    fn answers_are_read_up_to_the_cap_and_redirects_stay_on_the_same_address() {
        let close = "Connection: close\r\n";
        let chunked = format!(
            "HTTP/1.1 200 OK\r\n{close}Transfer-Encoding: chunked\r\n\r\n{}0\r\n\r\n",
            "400\r\n".to_string() + &"x".repeat(0x400) + "\r\n"
        );
        let answers: HashMap<&'static str, String> = [
            ("/ok", format!("HTTP/1.1 200 OK\r\n{close}Content-Length: 2\r\nSet-Cookie: a=b\r\n\r\nok")),
            ("/chunked", chunked),
            ("/declared", format!("HTTP/1.1 200 OK\r\n{close}Content-Length: 999999\r\n\r\n")),
            ("/same", format!("HTTP/1.1 302 Found\r\n{close}Location: /ok\r\nContent-Length: 0\r\n\r\n")),
            (
                "/other",
                format!("HTTP/1.1 302 Found\r\n{close}Location: http://localhost:{{port}}/ok\r\nContent-Length: 0\r\n\r\n"),
            ),
        ]
        .into_iter()
        .collect();
        let port = serve(answers);
        // The app installs this at start (lib.rs); a test process has to do it itself.
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .redirect(redirect_policy())
            .build()
            .unwrap();
        let get = |path: &str| client.get(format!("http://127.0.0.1:{port}{path}")).send();
        runtime().block_on(async {
            let ok = get("/ok").await.unwrap();
            assert!(!response_headers(ok.headers()).contains_key("set-cookie"));
            assert_eq!(read_capped(ok, 10).await.unwrap(), b"ok");
            // No length given: the body is counted as it arrives.
            assert!(read_capped(get("/chunked").await.unwrap(), 100)
                .await
                .is_err());
            assert_eq!(
                read_capped(get("/chunked").await.unwrap(), 2048)
                    .await
                    .unwrap()
                    .len(),
                0x400
            );
            // A declared length over the cap is refused before reading. The error names the place.
            assert_eq!(
                read_capped(get("/declared").await.unwrap(), 1000)
                    .await
                    .unwrap_err(),
                "127.0.0.1 sent more than a sync file can hold."
            );
            // Same address: followed. Another address: handed back as the redirect.
            let same = get("/same").await.unwrap();
            assert_eq!(same.status(), 200);
            let other = get("/other").await.unwrap();
            assert_eq!(other.status(), 302);
        });
    }
}
