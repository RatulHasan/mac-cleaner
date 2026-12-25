//! Updates through the Tauri updater and a signed feed.
//!
//! The feed address and the public key are left empty until release. They are read at build
//! time from `MACCLEANER_UPDATE_FEED` and `MACCLEANER_UPDATE_PUBKEY`; a debug build also
//! reads them at run time so a local stand-in can be tested. Nothing is checked, fetched or
//! installed until the person asks.

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct Pending(pub Mutex<Option<Update>>);

#[derive(Serialize, Clone, Debug)]
pub struct UpdateInfo {
    pub configured: bool,
    pub available: bool,
    pub current: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub date: Option<String>,
}

fn setting(build_time: Option<&'static str>, name: &str) -> Option<String> {
    let runtime = if cfg!(debug_assertions) {
        std::env::var(name).ok()
    } else {
        None
    };
    runtime
        .or(build_time.map(str::to_string))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn feed() -> Option<String> {
    setting(
        option_env!("MACCLEANER_UPDATE_FEED"),
        "MACCLEANER_UPDATE_FEED",
    )
}

pub fn pubkey() -> Option<String> {
    setting(
        option_env!("MACCLEANER_UPDATE_PUBKEY"),
        "MACCLEANER_UPDATE_PUBKEY",
    )
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let mut info = UpdateInfo {
        configured: false,
        available: false,
        current,
        version: None,
        notes: None,
        date: None,
    };
    let (Some(feed), Some(key)) = (feed(), pubkey()) else {
        return Ok(info);
    };
    info.configured = true;
    let url =
        tauri::Url::parse(&feed).map_err(|e| format!("The update address is not valid: {e}"))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        .pubkey(key)
        .build()
        .map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|e| e.to_string())?;
    if let Some(update) = found {
        info.available = true;
        info.version = Some(update.version.clone());
        info.notes = update.body.clone();
        info.date = update.date.map(|d| d.date().to_string());
        *app.state::<Pending>().0.lock().map_err(|e| e.to_string())? = Some(update);
    }
    Ok(info)
}

/// Download and install the update found by the last check. Called only from the Install button.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app
        .state::<Pending>()
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("Check for updates first.")?;
    let progress = app.clone();
    let mut got: u64 = 0;
    update
        .download_and_install(
            move |chunk, total| {
                got += chunk as u64;
                let _ = progress.emit("update-progress", (got, total));
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())
}

/// Restart into the installed update. Called only from the Restart button.
#[tauri::command]
pub fn restart(app: AppHandle) {
    app.restart();
}
