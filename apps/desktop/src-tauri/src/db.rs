//! The local database of the offline app: one SQLite file in a folder the user can see
//! (`~/Documents/Vuurtoren/vuurtoren.sqlite` by default), opened natively with rusqlite.
//!
//! The web app's `SqlDriver` (packages/db/src/native.ts) sends every statement here; schema,
//! migrations and projections are the same TypeScript code as in the browser. Values cross the
//! IPC boundary as JSON: blobs as `{"$b": base64}`, integers beyond 2^53 as `{"$i": "123"}`.
//!
//! Next to the file sits `vuurtoren.sqlite.lock` (single-writer guard): it names the computer and
//! process that has the file open. A lock from another computer (the folder is synced by
//! Dropbox, OneDrive, Syncthing, …) is reported instead of silently opening the file twice, and
//! conflict copies made by sync tools are listed so the app can warn about them.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as Json};

pub const DB_FILE: &str = "vuurtoren.sqlite";
/// Largest integer a JS number holds exactly.
const MAX_SAFE: i64 = (1 << 53) - 1;
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

/// The default database file: `<Documents>/Vuurtoren/vuurtoren.sqlite`.
pub fn default_path(documents: &Path) -> PathBuf {
    documents.join("Vuurtoren").join(DB_FILE)
}

/// JSON parameter -> SQLite value (see the module docs for the encoding).
pub fn to_value(v: &Json) -> Result<Value, String> {
    Ok(match v {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(i64::from(*b)),
        Json::Number(n) => match n.as_i64() {
            Some(i) => Value::Integer(i),
            None => Value::Real(n.as_f64().ok_or("bad number")?),
        },
        Json::String(s) => Value::Text(s.clone()),
        Json::Object(o) => {
            if let Some(Json::String(b)) = o.get("$b") {
                Value::Blob(B64.decode(b).map_err(|e| e.to_string())?)
            } else if let Some(Json::String(i)) = o.get("$i") {
                Value::Integer(i.parse().map_err(|_| format!("bad integer {i}"))?)
            } else {
                return Err("unsupported parameter object".into());
            }
        }
        Json::Array(_) => return Err("unsupported parameter array".into()),
    })
}

/// SQLite value -> JSON (see the module docs for the encoding).
pub fn to_json(v: ValueRef<'_>) -> Json {
    match v {
        ValueRef::Null => Json::Null,
        ValueRef::Integer(i) if (-MAX_SAFE..=MAX_SAFE).contains(&i) => json!(i),
        ValueRef::Integer(i) => json!({ "$i": i.to_string() }),
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => Json::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => json!({ "$b": B64.encode(b) }),
    }
}

/// Run one statement (or, without parameters, a script of several); rows as JSON objects.
pub fn exec(conn: &Connection, sql: &str, params: &[Json]) -> Result<Vec<Json>, String> {
    let values = params.iter().map(to_value).collect::<Result<Vec<_>, _>>()?;
    // Without parameters a statement may be a script of several (migrations): run it as a
    // batch unless it returns rows (same rule as the node:sqlite driver).
    let mut stmt = match conn.prepare(sql) {
        Ok(stmt) if values.is_empty() && stmt.column_count() == 0 => {
            drop(stmt);
            conn.execute_batch(sql).map_err(|e| e.to_string())?;
            return Ok(vec![]);
        }
        Ok(stmt) => stmt,
        Err(_) if values.is_empty() => {
            conn.execute_batch(sql).map_err(|e| e.to_string())?;
            return Ok(vec![]);
        }
        Err(e) => return Err(e.to_string()),
    };
    let bind = rusqlite::params_from_iter(values.iter());
    if stmt.column_count() == 0 {
        stmt.execute(bind).map_err(|e| e.to_string())?;
        return Ok(vec![]);
    }
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let mut rows = stmt.query(bind).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut obj = Map::with_capacity(names.len());
        for (i, name) in names.iter().enumerate() {
            obj.insert(
                name.clone(),
                to_json(row.get_ref(i).map_err(|e| e.to_string())?),
            );
        }
        out.push(Json::Object(obj));
    }
    Ok(out)
}

// ------------------------------------------------------------------- the page's statements

/// The table the app's history lives in: append-only, the one thing sync and every projection
/// are rebuilt from.
const EVENTS: &str = "EVENTS";

/// Words of a statement outside string literals and comments, upper-cased, plus `.` and `;`.
/// Quoted names (`"events"`, `[events]`, `` `events` ``) count as plain words. Only the guard's
/// rough view of the SQL: SQLite parses it for real.
fn words(sql: &str) -> Vec<String> {
    let b = sql.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'\'' {
            // A string literal; '' inside it reads as two literals, which is fine here.
            i += 1;
            while i < b.len() && b[i] != b'\'' {
                i += 1;
            }
            i += 1;
        } else if c == b'-' && b.get(i + 1) == Some(&b'-') {
            while i < b.len() && b[i] != b'\n' {
                i += 1;
            }
        } else if c == b'/' && b.get(i + 1) == Some(&b'*') {
            i += 2;
            while i < b.len() && !(b[i] == b'*' && b.get(i + 1) == Some(&b'/')) {
                i += 1;
            }
            i += 2;
        } else if matches!(c, b'"' | b'`' | b'[') {
            let close = if c == b'[' { b']' } else { c };
            let start = i + 1;
            i = start;
            while i < b.len() && b[i] != close {
                i += 1;
            }
            out.push(sql[start..i.min(b.len())].to_ascii_uppercase());
            i += 1;
        } else if c.is_ascii_alphanumeric() || c == b'_' || c >= 0x80 {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_' || b[i] >= 0x80) {
                i += 1;
            }
            out.push(sql[start..i].to_ascii_uppercase());
        } else {
            if c == b'.' || c == b';' {
                out.push((c as char).to_string());
            }
            i += 1;
        }
    }
    out
}

/// Why a statement from the page is refused, if it is. The page runs the app's own SQL; these
/// are things that SQL never does and that would reach past the database or reshape the
/// history: other files (`ATTACH`, `VACUUM INTO`), and renaming the events table or dropping
/// its columns (its migrations only ever add one).
fn refused(sql: &str) -> Option<&'static str> {
    let w = words(sql);
    let at = |i: usize| w.get(i).map(String::as_str);
    for (i, word) in w.iter().enumerate() {
        match word.as_str() {
            "ATTACH" | "DETACH" => return Some("Other database files cannot be opened here."),
            "VACUUM" => return Some("The database file is copied and compacted by the app."),
            "ALTER" if at(i + 1) == Some("TABLE") => {
                // ALTER TABLE [schema .] name ADD ...
                let name = if at(i + 3) == Some(".") { i + 4 } else { i + 2 };
                if at(name) == Some(EVENTS) && at(name + 1) != Some("ADD") {
                    return Some("The history table can only gain columns.");
                }
            }
            _ => {}
        }
    }
    None
}

/// What SQLite may do while it runs a statement from the page: no other database files, no
/// dropping the events table or its append-only trigger, no editing the schema by hand.
fn page_authorizer(ctx: AuthContext<'_>) -> Authorization {
    let events = |t: &str| t.eq_ignore_ascii_case(EVENTS);
    match ctx.action {
        AuthAction::Attach { .. } | AuthAction::Detach { .. } => Authorization::Deny,
        AuthAction::DropTable { table_name } | AuthAction::DropTempTable { table_name }
            if events(table_name) =>
        {
            Authorization::Deny
        }
        AuthAction::DropTrigger { table_name, .. }
        | AuthAction::DropTempTrigger { table_name, .. }
            if events(table_name) =>
        {
            Authorization::Deny
        }
        AuthAction::Pragma {
            pragma_name,
            pragma_value: Some(_),
        } if pragma_name.eq_ignore_ascii_case("writable_schema") => Authorization::Deny,
        AuthAction::Function { function_name }
            if function_name.eq_ignore_ascii_case("load_extension") =>
        {
            Authorization::Deny
        }
        _ => Authorization::Allow,
    }
}

/// A statement (or script) from the web app: `exec` behind the guards above. The app's own
/// operations in Rust (backup copies, moving the file) do not go through here.
pub fn page_exec(conn: &Connection, sql: &str, params: &[Json]) -> Result<Vec<Json>, String> {
    if let Some(why) = refused(sql) {
        return Err(why.into());
    }
    conn.authorizer(Some(page_authorizer));
    let result = exec(conn, sql, params);
    conn.authorizer(None::<fn(AuthContext<'_>) -> Authorization>);
    result
}

/// Statements from the web app one after the other; the rows of the last one. The first that fails
/// ends it, and those before it stay done: the page sends them inside a transaction.
pub fn page_exec_many(
    conn: &Connection,
    list: &[(String, Vec<Json>)],
) -> Result<Vec<Json>, String> {
    let mut rows = vec![];
    for (sql, params) in list {
        rows = page_exec(conn, sql, params)?;
    }
    Ok(rows)
}

pub fn open_conn(path: &Path) -> Result<Connection, String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)
            .map_err(|e| format!("Could not create the folder {}: {e}", dir.display()))?;
    }
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )
    .map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    // A rollback journal, not WAL: one file (plus a short-lived journal) is what sync tools and
    // "copy the folder" backups handle well.
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "journal_mode", "DELETE")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| e.to_string())?;
    Ok(conn)
}

/// `page` opens the data that `owner` had. The connection outlives a reload, so a page that went
/// in the middle of a write leaves its transaction open, and nobody else can end it: roll it back.
/// The page that has the data keeps its own transaction when it asks again.
pub fn page_takes(conn: &Connection, owner: &mut String, page: &str) -> Result<(), String> {
    if owner == page {
        return Ok(());
    }
    if !conn.is_autocommit() {
        conn.execute_batch("ROLLBACK").map_err(|e| e.to_string())?;
    }
    *owner = page.to_string();
    Ok(())
}

/// A consistent copy of the whole database (no transaction may be open).
pub fn export(conn: &Connection, scratch: &Path) -> Result<Vec<u8>, String> {
    let _ = fs::remove_file(scratch);
    conn.execute("VACUUM INTO ?1", [scratch.to_string_lossy()])
        .map_err(|e| e.to_string())?;
    let bytes = fs::read(scratch).map_err(|e| e.to_string());
    let _ = fs::remove_file(scratch);
    bytes
}

/// What a restore says of a file it does not take, as `backup.ts` does.
const NOT_A_BACKUP: &str = "This file is not a Vuurtoren backup. Choose another file.";
const NEWER_BACKUP: &str =
    "This backup is from a newer Vuurtoren. Update Vuurtoren, then restore it again.";

/// Check a candidate backup file (same rules as `inspectBackup` in packages/db/src/backup.ts)
/// and prepare it for use as `prepareImported` in that file does: a new device id, the backup's
/// events not yet sent moved to it, and no projection version so every projection is rebuilt
/// from the event log.
pub fn prepare_import(path: &Path, max_schema: i64, device_id: &str) -> Result<(), String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(|_| NOT_A_BACKUP.to_string())?;
    if version > max_schema {
        return Err(NEWER_BACKUP.to_string());
    }
    for table in ["meta", "events"] {
        let found: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [table],
                |r| r.get(0),
            )
            .map_err(|_| NOT_A_BACKUP.to_string())?;
        if found == 0 {
            return Err(NOT_A_BACKUP.to_string());
        }
    }
    const DAMAGED: &str =
        "This backup file is damaged. Your data has not changed. Choose another backup file.";
    let found: String = conn
        .query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))
        .map_err(|e| match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::DatabaseCorrupt) => DAMAGED.to_string(),
            _ => e.to_string(),
        })?;
    if found != "ok" {
        return Err(DAMAGED.into());
    }
    move_unsent(&conn, device_id).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES ('device_id', ?1)",
        [serde_json::to_string(device_id).unwrap_or_default()],
    )
    .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM meta WHERE key = 'projection_version'", [])
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "journal_mode", "DELETE")
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Where a restore keeps the old file: `vuurtoren.sqlite.before-restore`.
pub fn before_restore_path(db: &Path) -> PathBuf {
    let mut name = db.file_name().unwrap_or_default().to_os_string();
    name.push(".before-restore");
    db.with_file_name(name)
}

/// Where a restore keeps the checked backup until it takes the data file's place.
pub fn restore_path(db: &Path) -> PathBuf {
    let mut name = db.file_name().unwrap_or_default().to_os_string();
    name.push(".restore");
    db.with_file_name(name)
}

/// What a restore that stopped leaves at the backup's name: the file and what SQLite kept next
/// to it while it was prepared.
fn clear_restore(db: &Path) {
    let restore = restore_path(db);
    for end in ["", "-journal", "-wal", "-shm"] {
        let mut name = restore.file_name().unwrap_or_default().to_os_string();
        name.push(end);
        let _ = fs::remove_file(restore.with_file_name(name));
    }
}

/// Write the backup next to the data file (`.restore`), check it and prepare it. The data file
/// is not touched. What an earlier restore that stopped left there goes first: its journal must
/// never reach this file.
pub fn prepare_restore(
    db: &Path,
    bytes: &[u8],
    max_schema: i64,
    device_id: &str,
) -> Result<(), String> {
    if !db.exists() {
        return Err(NO_DATA_FILE.into());
    }
    clear_restore(db);
    let restore = restore_path(db);
    let done = fs::write(&restore, bytes)
        .map_err(|e| e.to_string())
        .and_then(|()| prepare_import(&restore, max_schema, device_id));
    if done.is_err() {
        clear_restore(db);
    }
    done
}

/// The data file is gone: a restore stopped with the old file still aside. Nothing is created and
/// nothing deleted, so the next start puts the old file back.
const NO_DATA_FILE: &str =
    "Vuurtoren could not find its data file. Close Vuurtoren and open it again.";

/// The old file could not go back after a failed restore. The next start puts it back
/// (`put_back_before_restore`), so the data has not changed.
const RESTORE_NOT_FINISHED: &str =
    "The restore did not finish. Your data has not changed. Close Vuurtoren and open it again.";

/// Open the data file, which must be there (`open_conn` creates a missing one).
fn open_existing(db: &Path) -> Result<Connection, String> {
    if !db.exists() {
        return Err(NO_DATA_FILE.into());
    }
    open_conn(db)
}

/// Put the prepared backup in the data file's place, the data file aside as `.before-restore`,
/// and open it. The connection to the data file is closed before this. When a step fails, the
/// old file goes back and is opened. No connection means that it could not go back: both files
/// are still there, and the next start finds them (`put_back_before_restore`).
pub fn swap_and_open(db: &Path) -> (Option<Connection>, Result<(), String>) {
    swap_and_open_with(db, |from, to| fs::rename(from, to))
}

/// `swap_and_open` with the rename given, so a test can make one fail.
fn swap_and_open_with(
    db: &Path,
    rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> (Option<Connection>, Result<(), String>) {
    if !db.exists() {
        return (None, Err(NO_DATA_FILE.into()));
    }
    let before = before_restore_path(db);
    let _ = fs::remove_file(&before);
    if let Err(e) = rename(db, &before) {
        clear_restore(db);
        return (open_existing(db).ok(), Err(e.to_string()));
    }
    let failed = match rename(&restore_path(db), db) {
        Err(e) => e.to_string(),
        Ok(()) => match open_existing(db) {
            Ok(conn) => return (Some(conn), Ok(())),
            Err(e) => e,
        },
    };
    if rename(&before, db).is_err() {
        return (None, Err(RESTORE_NOT_FINISHED.into()));
    }
    clear_restore(db);
    (open_existing(db).ok(), Err(failed))
}

/// A restore moves the data file aside (`.before-restore`) and then the backup (`.restore`) in
/// its place. Only between the two is there no data file while `.restore` is there. Then the old
/// file goes back, before anything creates an empty database. A journal, WAL or SHM file at the
/// data file's name can only belong to the old file, so it stays, and SQLite rolls a half-done
/// write back. An old `.before-restore` alone is never moved: a synced folder can bring it, or
/// lack the data file for a moment. Otherwise the data file is the one in use, and a `.restore`
/// left by a restore that stopped before its renames is deleted.
/// Returns whether the old file was put back.
pub fn put_back_before_restore(db: &Path) -> Result<bool, String> {
    let before = before_restore_path(db);
    if db.exists() {
        clear_restore(db);
        return Ok(false);
    }
    if !before.exists() || !restore_path(db).exists() {
        return Ok(false);
    }
    // main.tsx puts "Vuurtoren could not open its data file: " before this text.
    fs::rename(&before, db).map_err(|_| {
        format!(
            "the last restore stopped, and your data is still in {}. Rename that file to {} and open Vuurtoren again.",
            before.display(),
            db.file_name().unwrap_or_default().to_string_lossy()
        )
    })?;
    clear_restore(db);
    Ok(true)
}

/// Sync sends a device's own events. So that the backup's events not yet sent still reach the
/// other devices, they move to the new id (same event ids, so a device that has them skips
/// them), and the old id's events up to the last one sent count as received. Without any sync
/// bookkeeping, all of the old id's events move: none were sent. The clock of a moved event names
/// the new id too, and `sent` goes: see `prepareImported` in packages/db/src/backup.ts.
fn move_unsent(conn: &Connection, device_id: &str) -> rusqlite::Result<()> {
    let meta = |key: &str| -> Option<Json> {
        conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| {
            r.get::<_, String>(0)
        })
        .ok()
        .and_then(|v| serde_json::from_str(&v).ok())
    };
    let Some(Json::String(old)) = meta("device_id") else {
        return Ok(());
    };
    if old == device_id {
        return Ok(());
    }
    let state = meta("sync_state");
    let sent = match state.as_ref().and_then(|s| s.get("sent")) {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    // The log is append-only (no UPDATE): copy the unsent rows out, then back in with the new id.
    conn.execute_batch("BEGIN; DROP TABLE IF EXISTS temp.unsent;")?;
    let moved = (|| {
        conn.execute(
            "CREATE TEMP TABLE unsent AS SELECT * FROM events WHERE device_id = ?1 AND id > ?2",
            [&old, &sent],
        )?;
        conn.execute(
            "DELETE FROM events WHERE id IN (SELECT id FROM temp.unsent)",
            [],
        )?;
        conn.execute(
            "UPDATE temp.unsent SET device_id = ?1, hlc = substr(hlc, 1, 22) || ?1",
            [device_id],
        )?;
        conn.execute_batch(
            "INSERT INTO events SELECT * FROM temp.unsent; DROP TABLE temp.unsent;",
        )?;
        if let Some(Json::Object(mut next)) = state {
            let mut received = match next.get("received") {
                Some(Json::Object(r)) => r.clone(),
                _ => Map::new(),
            };
            if !sent.is_empty() {
                received.insert(old.clone(), Json::String(sent.clone()));
            }
            next.insert("received".into(), Json::Object(received));
            next.remove("sent");
            conn.execute(
                "UPDATE meta SET value = ?1 WHERE key = 'sync_state'",
                [Json::Object(next).to_string()],
            )?;
        }
        Ok(())
    })();
    conn.execute_batch(if moved.is_ok() { "COMMIT" } else { "ROLLBACK" })?;
    moved
}

// ------------------------------------------------------------------------------- the lock

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LockInfo {
    pub app: String,
    pub host: String,
    pub pid: u32,
    /// Unix seconds: when the file was opened, and the last sign of life (every minute).
    pub since: u64,
    pub seen: u64,
}

pub fn lock_path(db: &Path) -> PathBuf {
    let mut name = db.file_name().unwrap_or_default().to_os_string();
    name.push(".lock");
    db.with_file_name(name)
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn hostname() -> String {
    gethostname::gethostname().to_string_lossy().into_owned()
}

pub fn read_lock(db: &Path) -> Option<LockInfo> {
    serde_json::from_slice(&fs::read(lock_path(db)).ok()?).ok()
}

/// Take the lock for `me`. Fails with the current holder when another computer holds it, unless
/// `force`. A lock from this computer is stale: the app runs once per user (single-instance
/// plugin), so it was left by a crash.
pub fn acquire_lock(db: &Path, me: &LockInfo, force: bool) -> Result<(), LockInfo> {
    if let Some(other) = read_lock(db) {
        if other.host != me.host && !force {
            return Err(other);
        }
    }
    write_lock(db, me);
    Ok(())
}

pub fn write_lock(db: &Path, me: &LockInfo) {
    if let Some(dir) = db.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(
        lock_path(db),
        serde_json::to_vec_pretty(me).unwrap_or_default(),
    );
}

/// Remove the lock if it is still ours (another computer may have taken it over by force).
pub fn release_lock(db: &Path, me: &LockInfo) {
    if read_lock(db).is_some_and(|l| l.host == me.host && l.pid == me.pid) {
        let _ = fs::remove_file(lock_path(db));
    }
}

/// Copies of the database that sync tools leave next to it when two computers changed it:
/// Dropbox `vuurtoren (Anna's conflicted copy 2026-11-18).sqlite`, Syncthing
/// `vuurtoren.sync-conflict-20261118-101010-ABCDEF.sqlite`, OneDrive `vuurtoren-LAPTOP.sqlite`,
/// Google Drive / Nextcloud `vuurtoren (1).sqlite`, `vuurtoren (conflicted copy ...).sqlite`.
pub fn conflict_copies(db: &Path) -> Vec<String> {
    let Some(dir) = db.parent() else {
        return vec![];
    };
    let main = db
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let stem = main.trim_end_matches(".sqlite").to_lowercase();
    let mut found: Vec<String> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|name| name != &main && is_conflict_name(&name.to_lowercase(), &stem))
        .collect();
    found.sort();
    found
}

fn is_conflict_name(name: &str, stem: &str) -> bool {
    let Some(rest) = name.strip_prefix(stem) else {
        return false;
    };
    if !(name.ends_with(".sqlite") || name.contains(".sqlite.") || name.contains("conflict")) {
        return false;
    }
    if name.ends_with(".lock") || name.ends_with("-journal") || name.ends_with(".before-restore") {
        return false;
    }
    rest.contains("conflict")
        || (rest.starts_with(" (") && rest[2..].starts_with(|c: char| c.is_ascii_digit()))
        || (rest.starts_with('-') && rest.ends_with(".sqlite") && rest.len() > "-.sqlite".len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        Connection::open_in_memory().unwrap()
    }

    #[test]
    fn values_round_trip_through_json() {
        let c = mem();
        exec(&c, "CREATE TABLE t (a, b, c, d, e)", &[]).unwrap();
        let big = json!({ "$i": "9007199254740993" });
        let blob = json!({ "$b": B64.encode([0u8, 1, 255]) });
        exec(
            &c,
            "INSERT INTO t VALUES (?, ?, ?, ?, ?)",
            &[
                json!(42),
                json!(1.5),
                json!("hé"),
                blob.clone(),
                big.clone(),
            ],
        )
        .unwrap();
        let rows = exec(&c, "SELECT * FROM t", &[]).unwrap();
        assert_eq!(
            rows[0],
            json!({ "a": 42, "b": 1.5, "c": "hé", "d": blob, "e": big })
        );
        let nulls = exec(&c, "SELECT NULL AS n, ? AS t", &[json!(true)]).unwrap();
        assert_eq!(nulls[0], json!({ "n": null, "t": 1 }));
    }

    #[test]
    fn scripts_and_statements_without_rows() {
        let c = mem();
        let rows = exec(
            &c,
            "CREATE TABLE a (x); CREATE TABLE b (y); INSERT INTO a VALUES (1);",
            &[],
        )
        .unwrap();
        assert!(rows.is_empty());
        assert!(exec(&c, "INSERT INTO b VALUES (?)", &[json!(2)])
            .unwrap()
            .is_empty());
        let back = exec(&c, "INSERT INTO b VALUES (3) RETURNING y", &[]).unwrap();
        assert_eq!(back, vec![json!({ "y": 3 })]);
        assert_eq!(
            exec(&c, "PRAGMA user_version", &[]).unwrap(),
            vec![json!({ "user_version": 0 })]
        );
        assert!(exec(&c, "SELEC nonsense", &[]).is_err());
        assert!(to_value(&json!([1])).is_err());
    }

    #[test]
    fn many_statements_in_one_message() {
        let c = mem();
        page_exec(&c, "CREATE TABLE t (x)", &[]).unwrap();
        let many = |list: Json| -> Result<Vec<Json>, String> {
            page_exec_many(&c, &serde_json::from_value::<Vec<_>>(list).unwrap())
        };
        let rows = many(json!([
            ["INSERT INTO t VALUES (?)", [1]],
            ["INSERT INTO t VALUES (?)", ["b"]],
            ["SELECT x FROM t", []],
        ]));
        assert_eq!(rows.unwrap(), vec![json!({ "x": 1 }), json!({ "x": "b" })]);
        assert!(many(json!([])).unwrap().is_empty());
        // The one that fails ends it, and every statement passes the guards.
        for bad in ["INSERT INTO nope VALUES (1)", "ATTACH 'x.db' AS y"] {
            many(json!([
                ["DELETE FROM t", []],
                [bad, []],
                ["INSERT INTO t VALUES (3)", []],
            ]))
            .unwrap_err();
            assert!(page_exec(&c, "SELECT x FROM t", &[]).unwrap().is_empty());
        }
    }

    #[test]
    fn transactions_are_plain_statements() {
        let c = mem();
        exec(&c, "CREATE TABLE t (x)", &[]).unwrap();
        exec(&c, "BEGIN IMMEDIATE", &[]).unwrap();
        exec(&c, "INSERT INTO t VALUES (1)", &[]).unwrap();
        exec(&c, "ROLLBACK", &[]).unwrap();
        assert_eq!(
            exec(&c, "SELECT count(*) AS n FROM t", &[]).unwrap(),
            vec![json!({ "n": 0 })]
        );
    }

    #[test]
    fn a_new_page_ends_what_the_last_one_left_open() {
        let dir = tempfile::tempdir().unwrap();
        let c = open_conn(&dir.path().join("k.sqlite")).unwrap();
        let count = || exec(&c, "SELECT count(*) AS n FROM t", &[]).unwrap()[0]["n"].clone();
        page_exec(&c, "CREATE TABLE t (x)", &[]).unwrap();
        page_exec(&c, "INSERT INTO t VALUES (1)", &[]).unwrap();
        let mut owner = "first".to_string();
        page_exec(&c, "BEGIN IMMEDIATE", &[]).unwrap();
        page_exec(&c, "INSERT INTO t VALUES (2)", &[]).unwrap();
        // The page that has the data asks again: its write goes on.
        page_takes(&c, &mut owner, "first").unwrap();
        assert!(!c.is_autocommit());
        assert_eq!(count(), json!(2));
        // The page reloaded: the half write goes, what was saved stays, and a write works.
        page_takes(&c, &mut owner, "second").unwrap();
        assert_eq!(owner, "second");
        assert_eq!(count(), json!(1));
        page_exec(&c, "BEGIN IMMEDIATE", &[]).unwrap();
        page_exec(&c, "INSERT INTO t VALUES (3)", &[]).unwrap();
        page_exec(&c, "COMMIT", &[]).unwrap();
        // Nothing left open: only the owner changes.
        page_takes(&c, &mut owner, "third").unwrap();
        assert_eq!(count(), json!(2));
    }

    fn vuurtoren_db(path: &Path, version: i64) {
        let c = Connection::open(path).unwrap();
        c.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE events (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, hlc TEXT NOT NULL);
             INSERT INTO meta VALUES ('device_id', '\"old\"'), ('projection_version', '3');",
        )
        .unwrap();
        c.pragma_update(None, "user_version", version).unwrap();
    }

    #[test]
    fn export_and_import_checks() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("k.sqlite");
        vuurtoren_db(&file, 2);
        let conn = open_conn(&file).unwrap();
        let bytes = export(&conn, &dir.path().join("scratch")).unwrap();
        assert!(bytes.starts_with(b"SQLite format 3\0"));

        let candidate = dir.path().join("restore.sqlite");
        fs::write(&candidate, &bytes).unwrap();
        prepare_import(&candidate, 5, "new-device").unwrap();
        let c = Connection::open(&candidate).unwrap();
        let id: String = c
            .query_row("SELECT value FROM meta WHERE key = 'device_id'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(id, "\"new-device\"");
        let pv: i64 = c
            .query_row(
                "SELECT count(*) FROM meta WHERE key = 'projection_version'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(pv, 0);

        let newer = dir.path().join("newer.sqlite");
        vuurtoren_db(&newer, 9);
        assert!(prepare_import(&newer, 5, "x")
            .unwrap_err()
            .contains("newer Vuurtoren"));
        let other = dir.path().join("other.sqlite");
        Connection::open(&other)
            .unwrap()
            .execute_batch("CREATE TABLE meta (key, value)")
            .unwrap();
        assert!(prepare_import(&other, 5, "x")
            .unwrap_err()
            .contains("not a Vuurtoren backup"));
        let junk = dir.path().join("junk.sqlite");
        fs::write(&junk, b"not a database at all, really not").unwrap();
        assert!(prepare_import(&junk, 5, "x").is_err());
    }

    /// A backup of device `oldoldoldold` with three words, the first two already sent when
    /// `synced` (the same cases as packages/db/src/backup.test.ts, so both restores agree).
    fn backup_with_events(path: &Path, synced: bool) -> Vec<String> {
        let c = Connection::open(path).unwrap();
        c.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
             CREATE TABLE events (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, hlc TEXT NOT NULL, payload TEXT);
             CREATE TRIGGER events_no_update BEFORE UPDATE ON events
               BEGIN SELECT RAISE(ABORT, 'events is append-only'); END;
             INSERT INTO meta VALUES ('device_id', '\"oldoldoldold\"'), ('projection_version', '3');",
        )
        .unwrap();
        c.pragma_update(None, "user_version", 2).unwrap();
        let ids: Vec<String> = ["01A", "01B", "01C"].map(String::from).to_vec();
        for (id, word) in ids.iter().zip(["fiets", "huis", "boom"]) {
            c.execute(
                "INSERT INTO events VALUES (?1, 'oldoldoldold', '001793534400000-00002-oldoldoldold', ?2)",
                [id.as_str(), word],
            )
            .unwrap();
        }
        if synced {
            let state = json!({ "vault": "v", "sent": ids[1], "received": { "other": "x" } });
            c.execute(
                "INSERT INTO meta VALUES ('sync_state', ?1)",
                [state.to_string()],
            )
            .unwrap();
        }
        ids
    }

    fn device_of(c: &Connection) -> Vec<(String, String)> {
        let mut q = c
            .prepare("SELECT id, device_id FROM events ORDER BY id")
            .unwrap();
        q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    }

    fn sync_state(c: &Connection) -> Option<Json> {
        c.query_row("SELECT value FROM meta WHERE key = 'sync_state'", [], |r| {
            r.get::<_, String>(0)
        })
        .ok()
        .map(|v| serde_json::from_str(&v).unwrap())
    }

    #[test]
    fn a_restore_moves_the_events_not_yet_sent_to_the_new_device_id() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("b.sqlite");
        let ids = backup_with_events(&file, true);
        prepare_import(&file, 5, "newnewnewnew").unwrap();
        let c = Connection::open(&file).unwrap();
        // The new id has just the third word, and has sent nothing yet (no `sent`).
        assert_eq!(
            device_of(&c),
            vec![
                (ids[0].clone(), "oldoldoldold".into()),
                (ids[1].clone(), "oldoldoldold".into()),
                (ids[2].clone(), "newnewnewnew".into()),
            ]
        );
        assert_eq!(
            sync_state(&c),
            Some(json!({
                "vault": "v",
                "received": { "other": "x", "oldoldoldold": ids[1] },
            }))
        );
    }

    #[test]
    fn a_restore_moves_every_event_when_the_backup_never_synced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("b.sqlite");
        let ids = backup_with_events(&file, false);
        prepare_import(&file, 5, "newnewnewnew").unwrap();
        let c = Connection::open(&file).unwrap();
        let new: Vec<(String, String)> = ids
            .iter()
            .map(|id| (id.clone(), "newnewnewnew".into()))
            .collect();
        assert_eq!(device_of(&c), new);
        assert_eq!(sync_state(&c), None);
        // The clock names the new id too, else the other devices refuse the event.
        let clocks: Vec<String> = c
            .prepare("SELECT DISTINCT hlc FROM events")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect();
        assert_eq!(clocks, vec!["001793534400000-00002-newnewnewnew"]);
    }

    /// The three files of a restore: the live one, the old one moved aside, the backup.
    fn restore_files(dir: &Path) -> (PathBuf, PathBuf, PathBuf) {
        let db = dir.join(DB_FILE);
        (
            db.clone(),
            db.with_file_name("vuurtoren.sqlite.before-restore"),
            db.with_file_name("vuurtoren.sqlite.restore"),
        )
    }

    fn device_id(db: &Path) -> String {
        open_conn(db)
            .unwrap()
            .query_row("SELECT value FROM meta WHERE key = 'device_id'", [], |r| {
                r.get(0)
            })
            .unwrap()
    }

    #[test]
    fn a_restore_stopped_between_its_two_renames_puts_the_old_file_back() {
        let dir = tempfile::tempdir().unwrap();
        let (db, before, restore) = restore_files(dir.path());
        vuurtoren_db(&before, 2);
        fs::write(&restore, b"the prepared backup").unwrap();
        assert!(put_back_before_restore(&db).unwrap());
        assert!(!before.exists());
        assert!(!restore.exists());
        assert_eq!(device_id(&db), "\"old\"");
    }

    /// A file and its journal as they were when the app stopped in the middle of a write that
    /// spilled to the file: the write sets the device id to "half".
    fn stopped_in_a_write(file: &Path) -> (Vec<u8>, Vec<u8>) {
        let conn = Connection::open(file).unwrap();
        conn.execute_batch(
            "PRAGMA journal_mode = DELETE; PRAGMA cache_size = 1; BEGIN;
             UPDATE meta SET value = '\"half\"' WHERE key = 'device_id';
             CREATE TABLE filler (x);
             WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 2000)
             INSERT INTO filler SELECT randomblob(500) FROM c;",
        )
        .unwrap();
        let mut journal = file.as_os_str().to_os_string();
        journal.push("-journal");
        let then = (fs::read(file).unwrap(), fs::read(&journal).unwrap());
        conn.execute_batch("ROLLBACK").unwrap();
        then
    }

    #[test]
    fn a_hot_journal_of_the_old_file_is_rolled_back_after_the_put_back() {
        let dir = tempfile::tempdir().unwrap();
        let (db, before, restore) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        let (file_then, journal_then) = stopped_in_a_write(&db);
        // Without its journal the file holds the half-done write.
        let alone = dir.path().join("alone.sqlite");
        fs::write(&alone, &file_then).unwrap();
        assert_eq!(device_id(&alone), "\"half\"");

        let journal = dir.path().join("vuurtoren.sqlite-journal");
        fs::remove_file(&db).unwrap();
        fs::write(&before, file_then).unwrap();
        fs::write(&journal, journal_then).unwrap();
        fs::write(&restore, b"the prepared backup").unwrap();

        assert!(put_back_before_restore(&db).unwrap());
        assert_eq!(device_id(&db), "\"old\"");
        assert_eq!(integrity(&db), "ok");
        assert!(!journal.exists());
    }

    fn integrity(db: &Path) -> String {
        Connection::open(db)
            .unwrap()
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap()
    }

    /// The files a restore makes next to the data file, besides `.before-restore`.
    fn restore_leftovers(dir: &Path) -> Vec<String> {
        let mut found: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains("restore"))
            .collect();
        found.sort();
        found
    }

    /// A backup from another device, as bytes.
    fn a_backup(dir: &Path) -> Vec<u8> {
        let file = dir.join("backup-source.sqlite");
        vuurtoren_db(&file, 2);
        Connection::open(&file)
            .unwrap()
            .execute_batch(
                "UPDATE meta SET value = '\"backup\"' WHERE key = 'device_id';
                 WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 500)
                 INSERT INTO events SELECT printf('%026d', n), 'phone', '001793534400000-00000-phone' FROM c;",
            )
            .unwrap();
        let bytes = fs::read(&file).unwrap();
        fs::remove_file(file).unwrap();
        bytes
    }

    /// The restored data file: the new device id, every event of the backup, nothing damaged.
    fn assert_restored(db: &Path) {
        assert_eq!(integrity(db), "ok");
        assert_eq!(device_id(db), "\"new-device\"");
        let events: i64 = Connection::open(db)
            .unwrap()
            .query_row("SELECT count(*) FROM events", [], |r| r.get(0))
            .unwrap();
        assert_eq!(events, 500);
    }

    #[test]
    fn a_restore_killed_before_its_renames_leaves_nothing_that_comes_back() {
        for killed in ["while writing the backup", "while preparing the backup"] {
            let dir = tempfile::tempdir().unwrap();
            let (db, before, restore) = restore_files(dir.path());
            vuurtoren_db(&db, 2);
            // An earlier restore's old file.
            vuurtoren_db(&before, 1);
            let backup = a_backup(dir.path());
            if killed == "while writing the backup" {
                fs::write(&restore, &backup[..backup.len() / 2]).unwrap();
            } else {
                fs::write(&restore, &backup).unwrap();
                let (file_then, journal_then) = stopped_in_a_write(&restore);
                fs::write(&restore, file_then).unwrap();
                fs::write(
                    dir.path().join("vuurtoren.sqlite.restore-journal"),
                    journal_then,
                )
                .unwrap();
            }

            // The next start: the data file is fine, and what the restore left goes.
            assert!(!put_back_before_restore(&db).unwrap(), "{killed}");
            assert_eq!(
                restore_leftovers(dir.path()),
                ["vuurtoren.sqlite.before-restore"]
            );
            assert_eq!(device_id(&db), "\"old\"");

            // A second restore.
            prepare_restore(&db, &backup, 5, "new-device").unwrap();
            swap_and_open(&db).1.unwrap();
            assert_restored(&db);
            assert_eq!(device_id(&before), "\"old\"");
            assert_eq!(
                restore_leftovers(dir.path()),
                ["vuurtoren.sqlite.before-restore"]
            );
        }
    }

    #[test]
    fn a_restore_left_by_a_kill_never_brings_an_old_file_back_later() {
        let dir = tempfile::tempdir().unwrap();
        let (db, before, restore) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        vuurtoren_db(&before, 1);
        fs::write(&restore, b"half a backup").unwrap();
        assert!(!put_back_before_restore(&db).unwrap());
        // Later the sync tool takes the data file away for a moment.
        fs::remove_file(&db).unwrap();
        assert!(!put_back_before_restore(&db).unwrap());
        assert!(!db.exists());
        assert!(before.exists());
    }

    #[test]
    fn a_restore_without_a_start_in_between_ignores_what_the_last_one_left() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _, restore) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        // A hot journal of another file at the name the backup is written to.
        let other = dir.path().join("other.sqlite");
        vuurtoren_db(&other, 2);
        let (_, journal_then) = stopped_in_a_write(&other);
        fs::write(
            dir.path().join("vuurtoren.sqlite.restore-journal"),
            journal_then,
        )
        .unwrap();
        fs::write(&restore, b"half a backup").unwrap();
        prepare_restore(&db, &a_backup(dir.path()), 5, "new-device").unwrap();
        swap_and_open(&db).1.unwrap();
        assert_restored(&db);
    }

    #[test]
    fn when_the_old_file_cannot_go_back_nothing_is_created_and_the_next_start_finds_it() {
        let dir = tempfile::tempdir().unwrap();
        let (db, before, restore) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        let backup = a_backup(dir.path());
        prepare_restore(&db, &backup, 5, "new-device").unwrap();
        // Only the first rename works: the backup cannot take the place, nor the old file go back.
        let (conn, result) = swap_and_open_with(&db, |from, to| {
            if to == db {
                return Err(std::io::Error::other("the disk is gone"));
            }
            fs::rename(from, to)
        });
        assert!(conn.is_none());
        assert_eq!(
            result.unwrap_err(),
            "The restore did not finish. Your data has not changed. Close Vuurtoren and open it again."
        );
        assert!(!db.exists());
        // Another restore before the next start keeps the good copy.
        assert!(prepare_restore(&db, &backup, 5, "new-device").is_err());
        let (conn, result) = swap_and_open(&db);
        assert!(conn.is_none() && result.is_err());
        assert!(before.exists() && restore.exists() && !db.exists());
        // The next start.
        assert!(put_back_before_restore(&db).unwrap());
        assert_eq!(device_id(&db), "\"old\"");
        assert_eq!(integrity(&db), "ok");
    }

    #[test]
    fn when_only_the_backup_cannot_take_the_place_the_old_file_is_open_again() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _, restore) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        prepare_restore(&db, &a_backup(dir.path()), 5, "new-device").unwrap();
        let (conn, result) = swap_and_open_with(&db, |from, to| {
            if from == restore {
                return Err(std::io::Error::other("refused"));
            }
            fs::rename(from, to)
        });
        assert!(conn.is_some());
        assert!(result.unwrap_err().contains("refused"));
        assert_eq!(device_id(&db), "\"old\"");
    }

    #[test]
    fn a_damaged_backup_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _, _) = restore_files(dir.path());
        vuurtoren_db(&db, 2);
        let mut backup = a_backup(dir.path());
        // A table's page overwritten in the middle.
        let pages = backup.len() / 4096;
        assert!(pages >= 2);
        for b in &mut backup[4096 + 8..4096 + 200] {
            *b = 0xEE;
        }
        let err = prepare_restore(&db, &backup, 5, "new-device").unwrap_err();
        assert_eq!(
            err,
            "This backup file is damaged. Your data has not changed. Choose another backup file."
        );
        assert_eq!(device_id(&db), "\"old\"");
    }

    #[test]
    fn a_finished_restore_and_a_first_start_are_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let (db, before, _) = restore_files(dir.path());
        // A first start: neither file.
        assert!(!put_back_before_restore(&db).unwrap());
        assert!(!db.exists());
        // After a restore: the restored file and the old one next to it.
        vuurtoren_db(&db, 2);
        fs::write(&before, b"the old data").unwrap();
        assert!(!put_back_before_restore(&db).unwrap());
        assert_eq!(fs::read(&before).unwrap(), b"the old data");
        assert!(fs::read(&db).unwrap().starts_with(b"SQLite format 3\0"));
    }

    #[test]
    fn an_old_before_restore_without_a_restore_in_progress_is_left_alone() {
        // A synced folder on another computer, or one whose sync tool removed the data file
        // for a moment: the old file of a restore months ago stays where it is.
        let dir = tempfile::tempdir().unwrap();
        let (db, before, _) = restore_files(dir.path());
        vuurtoren_db(&before, 2);
        assert!(!put_back_before_restore(&db).unwrap());
        assert!(!db.exists());
        assert!(before.exists());
    }

    fn me(host: &str, pid: u32) -> LockInfo {
        LockInfo {
            app: "vuurtoren".into(),
            host: host.into(),
            pid,
            since: 1,
            seen: 1,
        }
    }

    #[test]
    fn lock_file_guards_against_a_second_computer() {
        let dir = tempfile::tempdir().unwrap();
        // First start: the folder does not exist yet.
        let db = dir.path().join("Vuurtoren").join(DB_FILE);
        assert_eq!(
            lock_path(&db),
            dir.path().join("Vuurtoren").join("vuurtoren.sqlite.lock")
        );

        acquire_lock(&db, &me("laptop", 10), false).unwrap();
        assert_eq!(read_lock(&db).unwrap().host, "laptop");
        // Same computer: a leftover from a crash, taken over.
        acquire_lock(&db, &me("laptop", 11), false).unwrap();
        assert_eq!(read_lock(&db).unwrap().pid, 11);
        // Another computer (synced folder): refused unless forced.
        let held = acquire_lock(&db, &me("desktop", 5), false).unwrap_err();
        assert_eq!(held.host, "laptop");
        acquire_lock(&db, &me("desktop", 5), true).unwrap();
        // The laptop no longer owns it, so its release leaves the lock alone.
        release_lock(&db, &me("laptop", 11));
        assert!(lock_path(&db).exists());
        release_lock(&db, &me("desktop", 5));
        assert!(!lock_path(&db).exists());
    }

    #[test]
    fn sync_conflict_copies_are_found() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join(DB_FILE);
        for name in [
            "vuurtoren.sqlite",
            "vuurtoren.sqlite.lock",
            "vuurtoren.sqlite-journal",
            "vuurtoren.sqlite.before-restore",
            "vuurtoren (Anna's conflicted copy 2026-11-18).sqlite",
            "vuurtoren.sync-conflict-20261118-101010-ABCDEF.sqlite",
            "vuurtoren-LAPTOP.sqlite",
            "vuurtoren (1).sqlite",
            "vuurtoren-2026-11-18.sqlite.txt",
            "notes.txt",
            "other.sqlite",
        ] {
            fs::write(dir.path().join(name), b"x").unwrap();
        }
        assert_eq!(
            conflict_copies(&db),
            vec![
                "vuurtoren (1).sqlite",
                "vuurtoren (Anna's conflicted copy 2026-11-18).sqlite",
                "vuurtoren-LAPTOP.sqlite",
                "vuurtoren.sync-conflict-20261118-101010-ABCDEF.sqlite",
            ]
        );
    }

    #[test]
    fn the_page_runs_the_apps_sql_but_cannot_reach_other_files_or_reshape_the_history() {
        let dir = tempfile::tempdir().unwrap();
        let c = open_conn(&dir.path().join(DB_FILE)).unwrap();
        // The app's own kind of statements: schema, migrations, compaction, pragmas.
        for sql in [
            "CREATE TABLE events (id TEXT PRIMARY KEY, payload TEXT NOT NULL)",
            "CREATE TRIGGER events_no_update BEFORE UPDATE ON events
               BEGIN SELECT RAISE(ABORT, 'events is append-only'); END",
            "CREATE TABLE notes (x); ALTER TABLE notes ADD COLUMN y TEXT; DROP TABLE notes;",
            "ALTER TABLE events ADD COLUMN v INTEGER NOT NULL DEFAULT 1",
            "PRAGMA user_version = 3",
            "INSERT INTO events (id, payload) VALUES ('a', 'attach vacuum'), ('b', '{}')",
            "DELETE FROM events WHERE id = 'b'",
        ] {
            page_exec(&c, sql, &[]).unwrap_or_else(|e| panic!("{sql}: {e}"));
        }
        assert_eq!(
            page_exec(&c, "SELECT count(*) AS n FROM events", &[]).unwrap(),
            vec![json!({ "n": 1 })]
        );
        let outside = dir.path().join("outside.sqlite");
        for sql in [
            format!("ATTACH '{}' AS x", outside.display()),
            "ATTACH ? AS x".into(),
            format!("VACUUM INTO '{}'", outside.display()),
            "vacuum".into(),
            "DROP TABLE events".into(),
            "DROP TABLE IF EXISTS main.\"events\"".into(),
            "DROP TRIGGER events_no_update".into(),
            "ALTER TABLE events RENAME TO old".into(),
            "ALTER TABLE main.[events] DROP COLUMN v".into(),
            "ALTER TABLE events RENAME COLUMN payload TO p".into(),
            "PRAGMA writable_schema = ON".into(),
            "SELECT load_extension('x')".into(),
            "SELECT 1; /* a script */ DROP TABLE events;".into(),
        ] {
            let params = if sql.contains('?') {
                vec![json!(outside.to_string_lossy())]
            } else {
                vec![]
            };
            assert!(
                page_exec(&c, &sql, &params).is_err(),
                "{sql} should be refused"
            );
        }
        assert!(!outside.exists());
        assert_eq!(
            page_exec(&c, "SELECT count(*) AS n FROM events", &[]).unwrap(),
            vec![json!({ "n": 1 })]
        );
        // The guard is for the page only: the app's own backup copy still works.
        assert!(!export(&c, &dir.path().join("copy.sqlite"))
            .unwrap()
            .is_empty());
        // Words inside literals and comments do not count.
        assert_eq!(refused("SELECT 'VACUUM' -- ATTACH\n /* DETACH */"), None);
    }

    #[test]
    fn default_location_is_documents_vuurtoren() {
        assert_eq!(
            default_path(Path::new("/home/a/Documents")),
            PathBuf::from("/home/a/Documents/Vuurtoren/vuurtoren.sqlite")
        );
    }
}
