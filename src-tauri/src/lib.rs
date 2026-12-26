//! Mac Cleaner: see where disk space went and free it safely.

pub mod disk;
pub mod guard;
pub mod kinds;
pub mod remove;
pub mod rules;
pub mod scan;
pub mod settings;
pub mod tools;
pub mod tray;
pub mod updates;
pub mod worktrees;

use guard::Ctx;
use remove::{Mode, Outcome, Request, SystemEnv};
use rules::Finding;
use scan::{Filtered, Layer, Marks, Progress, Query, Scan, SearchResult, View};
use serde::Serialize;
use settings::{Settings, Store, Summary};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_dialog::DialogExt as _;

pub struct AppState {
    base: Ctx,
    scan: RwLock<Option<Arc<Scan>>>,
    next_id: AtomicU64,
    findings: RwLock<Vec<Finding>>,
    marks: RwLock<Arc<Marks>>,
    filter: Mutex<Option<(String, Arc<Filtered>)>>,
    plans: Mutex<HashMap<String, Request>>,
    store: Mutex<Store>,
    removing: AtomicBool,
    menu_bar_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

type Shared<'a> = State<'a, Arc<AppState>>;

impl AppState {
    fn ctx(&self) -> Ctx {
        Ctx {
            now: guard::now(),
            ..self.base.clone()
        }
    }

    fn current_scan(&self) -> Option<Arc<Scan>> {
        self.scan.read().ok()?.clone()
    }

    fn env(&self) -> SystemEnv {
        SystemEnv {
            trash_dir: self.base.sandbox.as_ref().map(|s| s.join(".Trash")),
        }
    }

    /// The disk the home folder lives on.
    fn disk(&self) -> disk::Disk {
        disk::usage(&self.base.home)
            .or_else(|| disk::usage(Path::new("/")))
            .unwrap_or_default()
    }

    fn set_findings(&self, findings: Vec<Finding>) {
        let marks = Marks::new(
            findings
                .iter()
                .filter(|f| f.status == rules::Status::Ready)
                .flat_map(|f| f.paths.iter().cloned()),
        );
        if let Ok(mut m) = self.marks.write() {
            *m = Arc::new(marks);
        }
        if let Ok(mut f) = self.findings.write() {
            *f = findings;
        }
    }

    /// Evaluate the rules against the current scan and keep the result.
    fn evaluate(&self) -> Vec<Finding> {
        let scan = self.current_scan();
        let findings = rules::evaluate(&self.ctx(), scan.as_deref());
        self.set_findings(findings.clone());
        findings
    }

    fn remember_summary(&self, findings: &[Finding]) {
        if let Ok(mut store) = self.store.lock() {
            store.data.summary = Summary {
                freeable: Some(rules::freeable(findings)),
                scan_time: guard::now(),
                free: self.disk().free,
            };
            store.save();
        }
    }
}

#[derive(Serialize, Clone)]
struct Status {
    disk: disk::Disk,
    summary: Summary,
    /// Live figure when this run has a finished scan, else the stored one.
    freeable: Option<u64>,
}

fn status(state: &AppState) -> Status {
    let summary = state
        .store
        .lock()
        .map(|s| s.data.summary)
        .unwrap_or_default();
    Status {
        disk: state.disk(),
        summary,
        freeable: summary.freeable,
    }
}

fn push_status(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>();
    let s = status(&state);
    tray::refresh(app, s.disk, s.freeable.unwrap_or(0));
    let _ = app.emit("status", s);
}

#[derive(Serialize)]
struct Boot {
    home: String,
    version: String,
    dev: bool,
    sandbox: bool,
    settings: Settings,
    status: Status,
    autostart: bool,
    demo: Option<String>,
    updates_configured: bool,
}

#[tauri::command]
fn boot(app: AppHandle, state: Shared) -> Boot {
    Boot {
        home: state.base.home.to_string_lossy().into_owned(),
        version: app.package_info().version.to_string(),
        dev: cfg!(debug_assertions),
        sandbox: state.base.sandbox.is_some(),
        settings: state
            .store
            .lock()
            .map(|s| s.data.settings.clone())
            .unwrap_or_default(),
        status: status(&state),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        demo: std::env::var("MACCLEANER_DEMO").ok(),
        updates_configured: updates::feed().is_some() && updates::pubkey().is_some(),
    }
}

#[tauri::command]
fn get_status(app: AppHandle, state: Shared) -> Status {
    let s = status(&state);
    tray::refresh(&app, s.disk, s.freeable.unwrap_or(0));
    s
}

/// Start a scan of "home", "mac", or a folder path. One scan runs at a time.
#[tauri::command]
fn start_scan(app: AppHandle, state: Shared, scope: String) -> Result<Progress, String> {
    let root = match scope.as_str() {
        "home" => state.base.home.clone(),
        "mac" if state.base.sandbox.is_some() => state.base.home.clone(),
        "mac" => PathBuf::from("/"),
        other => {
            std::fs::canonicalize(other).map_err(|_| "That folder is not there.".to_string())?
        }
    };
    if !root.is_dir() {
        return Err("That is not a folder.".into());
    }
    if let Some(old) = state.current_scan() {
        old.cancel.store(true, Relaxed);
    }
    let scan = Scan::new(state.next_id.fetch_add(1, Relaxed) + 1, &root);
    if let Ok(mut slot) = state.scan.write() {
        *slot = Some(scan.clone());
    }
    if let Ok(mut f) = state.filter.lock() {
        *f = None;
    }
    let first = scan.progress();

    let (ticker_app, ticking) = (app.clone(), scan.clone());
    std::thread::spawn(move || {
        while !ticking.done.load(Relaxed) {
            let _ = ticker_app.emit("scan-progress", ticking.progress());
            std::thread::sleep(Duration::from_millis(120));
        }
    });

    let shared = state.inner().clone();
    let covers_home = shared.base.home.starts_with(&root);
    std::thread::spawn(move || {
        scan.run();
        let superseded = shared.current_scan().is_none_or(|s| s.id != scan.id);
        if !superseded && !scan.cancel.load(Relaxed) {
            let findings = shared.evaluate();
            // Only a scan that saw the whole home folder may replace the stored estimate.
            if covers_home {
                shared.remember_summary(&findings);
            }
            let _ = app.emit("findings", ());
            push_status(&app);
        }
        if !superseded {
            let _ = app.emit("scan-progress", scan.progress());
        }
    });
    Ok(first)
}

#[tauri::command]
fn cancel_scan(state: Shared) {
    if let Some(scan) = state.current_scan() {
        scan.cancel.store(true, Relaxed);
    }
}

#[tauri::command]
fn scan_progress(state: Shared) -> Option<Progress> {
    state.current_scan().map(|s| s.progress())
}

fn filtered(state: &AppState, scan: &Scan, query: &Query) -> Arc<Filtered> {
    let key = format!("{}:{}:{:?}", scan.id, scan.done.load(Relaxed), query);
    if let Ok(cache) = state.filter.lock()
        && let Some((k, f)) = cache.as_ref()
        && *k == key
    {
        return f.clone();
    }
    let f = Arc::new(scan.search(query).0);
    if scan.done.load(Relaxed)
        && let Ok(mut cache) = state.filter.lock()
    {
        *cache = Some((key, f.clone()));
    }
    f
}

#[tauri::command]
async fn view(
    state: Shared<'_>,
    path: String,
    budget: usize,
    query: Option<Query>,
) -> Result<Option<View>, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let scan = state.current_scan()?;
        let marks = state.marks.read().ok()?.clone();
        let filter = query
            .filter(|q| !q.is_empty())
            .map(|q| filtered(&state, &scan, &q));
        scan.view(
            Path::new(&path),
            budget.clamp(50, 8000),
            &marks,
            filter.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn search(state: Shared<'_>, query: Query) -> Result<SearchResult, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(scan) = state.current_scan() else {
            return SearchResult::default();
        };
        if query.is_empty() {
            return SearchResult::default();
        }
        scan.search(&query).1
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn trace(state: Shared, path: String) -> Vec<Layer> {
    let Some(scan) = state.current_scan() else {
        return Vec::new();
    };
    let marks = state.marks.read().map(|m| m.clone()).unwrap_or_default();
    scan.trace(Path::new(&path), &marks)
}

#[derive(Serialize)]
struct Findings {
    findings: Vec<Finding>,
    freeable: u64,
    /// Ids ticked for the person: safe ones only.
    ticked: Vec<String>,
    scanned: bool,
    no_access: Vec<String>,
    /// Ids of findings whose app is open right now: those are skipped until it is quit.
    in_use: Vec<String>,
}

#[tauri::command]
fn findings(state: Shared) -> Findings {
    let list = state.findings.read().map(|f| f.clone()).unwrap_or_default();
    let scan = state.current_scan();
    let running = if list.iter().any(|f| !f.quit.is_empty()) {
        tools::running_apps()
    } else {
        Default::default()
    };
    Findings {
        in_use: list
            .iter()
            .filter(|f| f.quit.iter().any(|id| running.contains(id)))
            .map(|f| f.id.clone())
            .collect(),
        freeable: rules::freeable(&list),
        ticked: list
            .iter()
            .filter(|f| f.ticked_by_default())
            .map(|f| f.id.clone())
            .collect(),
        scanned: scan.as_ref().is_some_and(|s| s.done.load(Relaxed)),
        no_access: scan
            .and_then(|s| s.no_access.lock().ok().map(|v| v.clone()))
            .unwrap_or_default()
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect(),
        findings: list,
    }
}

#[derive(Serialize)]
struct Plan {
    token: String,
    outcome: Outcome,
    /// Removal for real is off in this build unless working in a sandbox folder.
    rehearsal: bool,
}

/// The Review screen's content: a dry-run of the request.
#[tauri::command]
async fn plan_removal(state: Shared<'_>, request: Request) -> Result<Plan, String> {
    let state = state.inner().clone();
    // Recorded as the request arrives, not when its dry run ends: two requests close
    // together can finish in either order, and the one asked for last must be the one
    // that can be removed.
    let token = format!("plan-{}", state.next_id.fetch_add(1, Relaxed));
    {
        let mut plans = state.plans.lock().map_err(|e| e.to_string())?;
        plans.clear();
        plans.insert(token.clone(), request.clone());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let ctx = state.ctx();
        let findings = state.evaluate();
        let outcome = remove::run(
            &ctx,
            &state.env(),
            &findings,
            &request,
            Mode::DryRun,
            &|_, _, _| {},
        );
        Plan {
            token,
            outcome,
            rehearsal: cfg!(debug_assertions) && ctx.sandbox.is_none(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Remove what a reviewed plan named. Only the last button on Review calls this.
#[tauri::command]
async fn execute_removal(
    app: AppHandle,
    state: Shared<'_>,
    token: String,
) -> Result<Outcome, String> {
    let state = state.inner().clone();
    let request = state
        .plans
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&token)
        .ok_or("Review it again: the list changed.")?;
    if state.removing.swap(true, Relaxed) {
        return Err("A removal is already running.".into());
    }
    let worker = state.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let ctx = worker.ctx();
        let findings = rules::evaluate(&ctx, worker.current_scan().as_deref());
        let progress_app = app.clone();
        let outcome = remove::run(
            &ctx,
            &worker.env(),
            &findings,
            &request,
            Mode::Real,
            &move |i, n, title| {
                let _ = progress_app.emit("remove-progress", (i, n, title));
            },
        );
        if let Some(scan) = worker.current_scan() {
            for path in &outcome.touched {
                scan.refresh(path);
            }
        }
        if let Ok(mut f) = worker.filter.lock() {
            *f = None;
        }
        let after = worker.evaluate();
        let had_summary = worker
            .store
            .lock()
            .is_ok_and(|s| s.data.summary.freeable.is_some());
        if had_summary {
            worker.remember_summary(&after);
        }
        let _ = app.emit("findings", ());
        push_status(&app);
        outcome
    })
    .await
    .map_err(|e| e.to_string());
    state.removing.store(false, Relaxed);
    result
}

/// For each path, why it cannot be moved to the Trash from the map, or null when it can.
#[tauri::command]
fn eligible(state: Shared, paths: Vec<String>) -> Vec<Option<String>> {
    let ctx = state.ctx();
    paths
        .iter()
        .map(|p| guard::check_manual(&ctx, Path::new(p)).err())
        .collect()
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    tools::open(Path::new(&path))
}

#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    tools::reveal(Path::new(&path))
}

#[tauri::command]
fn quick_look(path: String) -> Result<(), String> {
    tools::quick_look(Path::new(&path))
}

#[tauri::command]
fn open_full_disk_access() -> Result<(), String> {
    tools::open_full_disk_access()
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Choose a folder to scan")
            .blocking_pick_folder()
            .and_then(|f| f.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn worktrees(state: Shared<'_>) -> Result<worktrees::Report, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let with_gh = state.store.lock().is_ok_and(|s| s.data.settings.gh_check);
        match state.current_scan() {
            Some(scan) => worktrees::report(&scan, with_gh),
            None => worktrees::Report::default(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

fn apply_menu_bar(app: &AppHandle, on: bool) {
    if on {
        let _ = tray::enable(app);
        push_status(app);
    } else {
        tray::disable(app);
    }
    let state = app.state::<Arc<AppState>>();
    let item = state.menu_bar_item.lock().ok().and_then(|i| i.clone());
    if let Some(item) = item {
        let _ = item.set_checked(on);
    }
}

#[tauri::command]
fn set_settings(app: AppHandle, state: Shared, settings: Settings) -> Settings {
    let changed_menu_bar = {
        let Ok(mut store) = state.store.lock() else {
            return settings;
        };
        let changed = store.data.settings.menu_bar != settings.menu_bar;
        store.data.settings = settings.clone();
        store.save();
        changed
    };
    if changed_menu_bar {
        apply_menu_bar(&app, settings.menu_bar);
    }
    let _ = app.emit("settings", settings.clone());
    settings
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<bool, String> {
    let auto = app.autolaunch();
    if on {
        auto.enable().map_err(|e| e.to_string())?;
    } else {
        auto.disable().map_err(|e| e.to_string())?;
    }
    auto.is_enabled().map_err(|e| e.to_string())
}

fn show_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// From the menu bar panel: bring the window forward, optionally on a screen.
#[tauri::command]
fn show_main(app: AppHandle, screen: Option<String>) {
    show_main_window(&app);
    if let Some(panel) = app.get_webview_window(tray::PANEL) {
        let _ = panel.hide();
    }
    if let Some(screen) = screen {
        let _ = app.emit_to("main", "goto", screen);
    }
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

fn build_menu(app: &tauri::App, menu_bar: bool) -> tauri::Result<CheckMenuItem<tauri::Wry>> {
    let item = |id: &str, text: &str, key: Option<&str>| {
        let mut b = MenuItemBuilder::with_id(id, text);
        if let Some(key) = key {
            b = b.accelerator(key);
        }
        b.build(app)
    };
    let menu_bar_item = CheckMenuItemBuilder::with_id("menu_bar", "Show in Menu Bar")
        .checked(menu_bar)
        .build(app)?;
    let app_menu = SubmenuBuilder::new(app, "Mac Cleaner")
        .about(None)
        .item(&item("updates", "Check for Updates…", None)?)
        .separator()
        .item(&menu_bar_item)
        .item(&item("settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("open", "Open Folder…", Some("CmdOrCtrl+O"))?)
        .item(&item(
            "scan_home",
            "Scan Home Folder",
            Some("CmdOrCtrl+Shift+H"),
        )?)
        .item(&item(
            "scan_mac",
            "Scan This Mac",
            Some("CmdOrCtrl+Shift+M"),
        )?)
        .separator()
        .item(&item("rescan", "Rescan", Some("CmdOrCtrl+R"))?)
        .separator()
        .close_window()
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item("find", "Find…", Some("CmdOrCtrl+F"))?)
        .item(&item("copy_path", "Copy Path", Some("Alt+CmdOrCtrl+C"))?)
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("go_clean", "Clean", Some("CmdOrCtrl+1"))?)
        .item(&item("go_map", "Map", Some("CmdOrCtrl+2"))?)
        .item(&item("go_worktrees", "Worktrees", Some("CmdOrCtrl+3"))?)
        .separator()
        .item(&item("back", "Back", Some("CmdOrCtrl+["))?)
        .item(&item(
            "review",
            "Review Selection…",
            Some("CmdOrCtrl+Backspace"),
        )?)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().build()?;
    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &view, &window])
        .build()?;
    app.set_menu(menu)?;
    Ok(menu_bar_item)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--menu-bar"]),
        ))
        .manage(updates::Pending::default())
        .setup(|app| {
            let base = Ctx::from_env();
            let file = if base.sandbox.is_some() {
                "state-sandbox.json"
            } else {
                "state.json"
            };
            let store = Store::load(app.path().app_config_dir()?.join(file));
            let menu_bar = store.data.settings.menu_bar;
            let state = Arc::new(AppState {
                base,
                scan: RwLock::new(None),
                next_id: AtomicU64::new(0),
                findings: RwLock::new(Vec::new()),
                marks: RwLock::new(Arc::new(Marks::default())),
                filter: Mutex::new(None),
                plans: Mutex::new(HashMap::new()),
                store: Mutex::new(store),
                removing: AtomicBool::new(false),
                menu_bar_item: Mutex::new(None),
            });
            app.manage(state.clone());
            #[cfg(debug_assertions)]
            if std::env::var("MACCLEANER_DEMO").is_ok_and(|d| d.starts_with("panel")) {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    let app = handle.clone();
                    let _ = handle.run_on_main_thread(move || tray::show_panel_for_demo(&app));
                });
            }
            let item = build_menu(app, menu_bar)?;
            if let Ok(mut slot) = state.menu_bar_item.lock() {
                *slot = Some(item);
            }
            app.on_menu_event(|app, event| {
                let id = event.id().0.as_str();
                if id == "menu_bar" {
                    let state = app.state::<Arc<AppState>>();
                    let next = {
                        let Ok(mut store) = state.store.lock() else {
                            return;
                        };
                        store.data.settings.menu_bar = !store.data.settings.menu_bar;
                        store.save();
                        store.data.settings.clone()
                    };
                    apply_menu_bar(app, next.menu_bar);
                    let _ = app.emit("settings", next);
                } else {
                    show_main_window(app);
                    let _ = app.emit_to("main", "menu", id.to_string());
                }
            });
            if menu_bar {
                tray::enable(app.handle())?;
            }
            // Started at login for the menu bar: stay out of the way.
            if std::env::args().any(|a| a == "--menu-bar") && menu_bar {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
                #[cfg(target_os = "macos")]
                app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            // Disk numbers refresh each minute and after a wake. This reads statfs; it never scans.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let step = Duration::from_secs(5);
                let mut last = std::time::SystemTime::now();
                let mut since_push = Duration::ZERO;
                loop {
                    std::thread::sleep(step);
                    let now = std::time::SystemTime::now();
                    // The clock jumped while this thread was asleep: the Mac just woke.
                    let woke = now.duration_since(last).is_ok_and(|d| d > step * 4);
                    last = now;
                    since_push += step;
                    if woke || since_push >= Duration::from_secs(60) {
                        since_push = Duration::ZERO;
                        push_status(&handle);
                    }
                }
            });
            push_status(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let state = app.state::<Arc<AppState>>();
                let menu_bar = state.store.lock().is_ok_and(|s| s.data.settings.menu_bar);
                if menu_bar {
                    // The menu bar item keeps running; the window only hides.
                    api.prevent_close();
                    let _ = window.hide();
                    #[cfg(target_os = "macos")]
                    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                } else {
                    app.exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            get_status,
            start_scan,
            cancel_scan,
            scan_progress,
            view,
            search,
            trace,
            findings,
            plan_removal,
            execute_removal,
            eligible,
            open_path,
            reveal,
            quick_look,
            open_full_disk_access,
            pick_folder,
            worktrees,
            set_settings,
            set_autostart,
            show_main,
            quit,
            updates::check_update,
            updates::install_update,
            updates::restart,
        ])
        .build(tauri::generate_context!())
        .expect("error while building the app");

    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main_window(app);
        }
        let _ = (app, &event);
    });
}
