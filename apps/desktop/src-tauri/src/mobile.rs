//! What only a phone has: the QR scanner (to connect to a server), Android App Links
//! and, on Android, the sync key in the Android Keystore through the Kotlin plugin
//! `KeystorePlugin` (gen/android/app/src/main/java/app/vuurtoren/KeystorePlugin.kt), and the
//! page scanner through `PageScanPlugin` (Google's document scanner, pages read with ML Kit on
//! the phone; the photos stay in the app's private files).

use std::sync::Arc;

use tauri::{AppHandle, Wry};
use tauri_plugin_deep_link::DeepLinkExt;

use crate::keys;

/// Leave the app: the page's answer to Android Back when nothing is open and there is no page to
/// go back to (the page listens for Back itself, so the system no longer does this on its own).
#[tauri::command]
pub fn app_exit(app: AppHandle) {
    app.exit(0);
}

/// The phone's plugins: the QR scanner, links, the key store and the page scanner.
pub fn plugins(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .plugin(tauri_plugin_deep_link::init());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(android::plugin())
        .plugin(android::page_scan_plugin());
    builder
}

/// One call to the Kotlin `PageScanPlugin` (Android), or the answer that there is none.
#[cfg(target_os = "android")]
async fn page_scan_call(
    app: &AppHandle,
    command: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use tauri::Manager as _;
    let scan = app.state::<android::PageScan>();
    scan.0
        .run_mobile_plugin_async::<serde_json::Value>(command, args)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
async fn page_scan_call(
    _app: &AppHandle,
    _command: &str,
    _args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    Err("Scanning pages needs Android.".into())
}

/// Google Play services are there: `{ok: true}` or `{ok: false, reason: "no-play-services"}`.
#[tauri::command]
pub async fn page_scan_available(app: AppHandle) -> Result<serde_json::Value, String> {
    page_scan_call(&app, "available", serde_json::json!({})).await
}

/// Open Google's scanner: `{id, pages}`, `{cancelled: true}` or `{unavailable: reason}`.
#[tauri::command]
pub async fn page_scan(app: AppHandle) -> Result<serde_json::Value, String> {
    page_scan_call(&app, "scan", serde_json::json!({})).await
}

/// The scans kept on the phone, newest first: `{scans: [{id, created, pages, text, title}]}`.
#[tauri::command]
pub async fn page_scan_list(app: AppHandle) -> Result<serde_json::Value, String> {
    page_scan_call(&app, "list", serde_json::json!({})).await
}

/// Page `n` of scan `id` read on the phone: `{n, width, height, words}`.
#[tauri::command]
pub async fn page_scan_read(
    app: AppHandle,
    id: String,
    n: u32,
) -> Result<serde_json::Value, String> {
    page_scan_call(&app, "read", serde_json::json!({ "id": id, "n": n })).await
}

/// Page `n` of scan `id` as a JPEG data URL: `{src, width, height}`, long side 1400 for the
/// check screen, or `long_side` (200 to 2000) for the server to read.
#[tauri::command]
pub async fn page_scan_photo(
    app: AppHandle,
    id: String,
    n: u32,
    long_side: Option<u32>,
) -> Result<serde_json::Value, String> {
    page_scan_call(
        &app,
        "photo",
        serde_json::json!({ "id": id, "n": n, "longSide": long_side }),
    )
    .await
}

/// Keep `text`, checked on the check screen, with scan `id` (`checked.txt`), and the server's
/// `title` of it (`title.txt`), when it could not be added because no language server answered.
#[tauri::command]
pub async fn page_scan_keep_text(
    app: AppHandle,
    id: String,
    text: String,
    title: Option<String>,
) -> Result<(), String> {
    page_scan_call(
        &app,
        "keepText",
        serde_json::json!({ "id": id, "text": text, "title": title }),
    )
    .await
    .map(|_| ())
}

/// Delete scan `id` from the phone.
#[tauri::command]
pub async fn page_scan_discard(app: AppHandle, id: String) -> Result<(), String> {
    page_scan_call(&app, "discard", serde_json::json!({ "id": id }))
        .await
        .map(|_| ())
}

/// Test app only: copy every page read to the app's external files (ML Kit vs RapidOCR bench).
#[tauri::command]
pub async fn page_scan_bench_mirror(app: AppHandle, on: bool) -> Result<(), String> {
    page_scan_call(&app, "benchMirror", serde_json::json!({ "on": on }))
        .await
        .map(|_| ())
}

/// The link the app was opened with, and every link that opens it later, go to the page.
pub fn after_window(app: &AppHandle) {
    let deep = app.deep_link();
    if let Ok(Some(urls)) = deep.get_current() {
        for url in urls {
            crate::link_arrived(app, url.to_string());
        }
    }
    let handle = app.clone();
    deep.on_open_url(move |event| {
        for url in event.urls() {
            crate::link_arrived(&handle, url.to_string());
        }
    });
}

#[cfg(target_os = "android")]
pub fn key_store(app: &tauri::App) -> tauri::Result<Arc<dyn keys::KeyStore>> {
    use tauri::Manager as _;
    Ok(Arc::new(
        app.state::<android::AndroidKeys>().inner().clone(),
    ))
}

#[cfg(not(target_os = "android"))]
pub fn key_store(app: &tauri::App) -> tauri::Result<Arc<dyn keys::KeyStore>> {
    use tauri::Manager as _;
    Ok(Arc::new(keys::FileKeys(app.path().app_data_dir()?)))
}

#[cfg(target_os = "android")]
mod android {
    use serde::{Deserialize, Serialize};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{Manager as _, Wry};

    use crate::keys::{self, Kept};

    /// The Kotlin plugin's package and class.
    const PACKAGE: &str = "app.vuurtoren";
    const CLASS: &str = "KeystorePlugin";

    /// The sync key sealed by the Android Keystore (the Kotlin plugin does the sealing).
    #[derive(Clone)]
    pub struct AndroidKeys(PluginHandle<Wry>);

    #[derive(Serialize)]
    struct SaveArgs<'a> {
        name: &'a str,
        key: &'a str,
    }

    #[derive(Serialize)]
    struct NameArgs<'a> {
        name: &'a str,
    }

    #[derive(Deserialize)]
    struct Loaded {
        key: Option<String>,
    }

    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("vuurtoren-keystore")
            .setup(|app, api| {
                let handle = api.register_android_plugin(PACKAGE, CLASS)?;
                app.manage(AndroidKeys(handle));
                Ok(())
            })
            .build()
    }

    /// The Kotlin page scanner (`PageScanPlugin`).
    pub struct PageScan(pub PluginHandle<Wry>);

    pub fn page_scan_plugin() -> TauriPlugin<Wry> {
        Builder::new("vuurtoren-pagescan")
            .setup(|app, api| {
                let handle = api.register_android_plugin(PACKAGE, "PageScanPlugin")?;
                app.manage(PageScan(handle));
                Ok(())
            })
            .build()
    }

    fn failed(what: &str, e: impl std::fmt::Display) -> String {
        format!("The Android Keystore could not {what} the sync key: {e}")
    }

    impl keys::KeyStore for AndroidKeys {
        fn save(&self, name: &str, key: &str) -> Result<Kept, String> {
            keys::check(key)?;
            self.0
                .run_mobile_plugin::<serde_json::Value>("save", SaveArgs { name, key })
                .map_err(|e| failed("keep", e))?;
            Ok(Kept::Keystore)
        }

        fn load(&self, name: &str) -> Result<Option<String>, String> {
            let loaded: Loaded = self
                .0
                .run_mobile_plugin("load", NameArgs { name })
                .map_err(|e| failed("open", e))?;
            Ok(loaded.key.filter(|k| !k.is_empty()))
        }

        fn forget(&self, name: &str) -> Result<(), String> {
            self.0
                .run_mobile_plugin::<serde_json::Value>("forget", NameArgs { name })
                .map_err(|e| failed("forget", e))?;
            Ok(())
        }
    }
}
