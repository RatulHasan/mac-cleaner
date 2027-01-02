//! The rules: exact places that are safe to clear, and how each is cleared.
//! `evaluate` turns them into findings for this Mac. Nothing here removes anything.

use crate::guard::Ctx;
use crate::scan::{Scan, measure};
use crate::tools;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::Relaxed;
use std::time::Duration;

const MB: u64 = 1024 * 1024;
const DAY: i64 = 86_400;
/// Findings smaller than this are not worth a row.
const MIN_ROW: u64 = MB;
/// App caches smaller than this share one row.
const MIN_OWN_ROW: u64 = 20 * MB;
pub const NODE_IDLE_DAYS: i64 = 60;
pub const DOWNLOAD_IDLE_DAYS: i64 = 90;
pub const DOWNLOAD_MIN: u64 = 100 * MB;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Group {
    AppCaches,
    Browsers,
    Logs,
    Xcode,
    Build,
    Packages,
    Models,
    Docker,
    Debug,
    Trash,
    Downloads,
    Backups,
    Admin,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Risk {
    /// Rebuilt or downloaded again without the person doing anything.
    Safe,
    /// Safe for most people; worth a look first.
    Check,
    /// The person's own things. Never ticked for them.
    Yours,
}

#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Method {
    /// Move each path to the Trash.
    Trash,
    /// Move what is inside each path to the Trash; keep the folder.
    TrashContents,
    /// Delete each path for good. No rule uses this: a test holds that.
    Delete,
    /// Delete what is inside each path for good; keep the folder. Only the Trash row uses
    /// this, since what is in the Trash has nowhere further to go.
    Empty,
    /// Cut every log file inside to zero length; keep the files.
    Truncate,
    BrewCleanup,
    SimctlDeleteUnavailable,
    DockerPrune,
    Telescope {
        env_file: PathBuf,
        db: String,
    },
}

impl Method {
    pub fn is_tool(&self) -> bool {
        !matches!(
            self,
            Method::Trash
                | Method::TrashContents
                | Method::Delete
                | Method::Empty
                | Method::Truncate
        )
    }

    /// What Review says will happen.
    pub fn label(&self) -> &'static str {
        match self {
            Method::Trash => "Goes to the Trash",
            Method::TrashContents => "Contents go to the Trash; the folder stays",
            Method::Delete => "Deleted for good",
            Method::Empty => "Emptied and deleted for good; the folder stays",
            Method::Truncate => "Logs cut to zero; the files stay",
            Method::BrewCleanup => "Homebrew removes them: brew cleanup --prune=all",
            Method::SimctlDeleteUnavailable => "Xcode removes them: simctl delete unavailable",
            Method::DockerPrune => "Docker removes them: docker system prune --force",
            Method::Telescope { .. } => "Three debug tables emptied; nothing else in the database",
        }
    }
}

#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(tag = "state", content = "why", rename_all = "snake_case")]
pub enum Status {
    Ready,
    NoAccess,
    NeedsAdmin,
    Unavailable(String),
}

#[derive(Serialize, Clone, Debug)]
pub struct Finding {
    pub id: String,
    pub group: Group,
    pub title: String,
    /// What it is, in plain words.
    pub what: String,
    /// What happens after it is gone.
    pub after: String,
    pub risk: Risk,
    pub method: Method,
    pub method_label: &'static str,
    pub paths: Vec<PathBuf>,
    /// Every path must resolve under this folder at removal time.
    #[serde(skip)]
    pub root: PathBuf,
    pub size: u64,
    /// The size is a floor: part could not be read, or a tool will free more.
    pub at_least: bool,
    pub status: Status,
    /// Bundle ids that must not be running when this is removed.
    pub quit: Vec<String>,
    pub app: Option<String>,
}

impl Finding {
    pub fn ticked_by_default(&self) -> bool {
        self.risk == Risk::Safe && self.status == Status::Ready
    }
}

struct Spec<'a> {
    id: String,
    group: Group,
    title: String,
    what: &'a str,
    after: &'a str,
    risk: Risk,
    method: Method,
    root: PathBuf,
    quit: &'a [&'a str],
    app: Option<&'a str>,
}

struct Eval<'a> {
    ctx: &'a Ctx,
    scan: Option<&'a Scan>,
    claimed: HashSet<PathBuf>,
    out: Vec<Finding>,
}

impl Eval<'_> {
    fn home(&self, rel: &str) -> PathBuf {
        self.ctx.home.join(rel)
    }

    fn size(&self, path: &Path) -> (u64, bool) {
        if let Some(scan) = self.scan
            && scan.covers(path)
            && scan.done.load(Relaxed)
            && let Some(found) = scan.size_of(path)
        {
            return found;
        }
        measure(path)
    }

    /// Add a finding for the paths that exist. Paths are claimed so no later rule repeats them.
    fn place(&mut self, spec: Spec, paths: Vec<PathBuf>) {
        let mut kept = Vec::new();
        let (mut total, mut blocked) = (0u64, false);
        for p in paths {
            let Ok(md) = fs::symlink_metadata(&p) else {
                continue;
            };
            if md.file_type().is_symlink() || self.claimed.contains(&p) {
                // A link is left alone and left unclaimed: the generic rules skip links too.
                self.claimed.insert(p);
                continue;
            }
            let (s, b) = self.size(&p);
            total += s;
            blocked |= b;
            self.claimed.insert(p.clone());
            kept.push(p);
        }
        if kept.is_empty() {
            return;
        }
        let status = if blocked && total == 0 {
            Status::NoAccess
        } else if total < MIN_ROW && !blocked {
            return;
        } else {
            Status::Ready
        };
        self.out.push(Finding {
            id: spec.id,
            group: spec.group,
            title: spec.title,
            what: spec.what.into(),
            after: spec.after.into(),
            risk: spec.risk,
            method_label: spec.method.label(),
            method: spec.method,
            paths: kept,
            root: spec.root,
            size: total,
            at_least: blocked,
            status,
            quit: spec.quit.iter().map(|s| s.to_string()).collect(),
            app: spec.app.map(str::to_string),
        });
    }

    fn children(&self, dir: &Path) -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = fs::read_dir(dir)
            .map(|rd| rd.flatten().map(|e| e.path()).collect())
            .unwrap_or_default();
        v.sort();
        v
    }
}

/// Friendly names for cache folders that are named by bundle id.
fn app_name(folder: &str) -> Option<&'static str> {
    Some(match folder {
        "com.spotify.client" => "Spotify",
        "com.tinyspeck.slackmacgap" | "com.tinyspeck.slackmacgap.ShipIt" => "Slack",
        "com.microsoft.VSCode" | "com.microsoft.VSCode.ShipIt" => "Visual Studio Code",
        "com.todesktop.230313mzl4w4u92" | "com.todesktop.230313mzl4w4u92.ShipIt" => "Cursor",
        "com.figma.Desktop" => "Figma",
        "com.hnc.Discord" | "com.hnc.Discord.ShipIt" => "Discord",
        "us.zoom.xos" => "Zoom",
        "com.microsoft.teams2" | "com.microsoft.teams" => "Microsoft Teams",
        "notion.id" | "notion.id.ShipIt" => "Notion",
        "ru.keepcoder.Telegram" => "Telegram",
        "net.whatsapp.WhatsApp" => "WhatsApp",
        "com.anthropic.claudefordesktop" | "com.anthropic.claudefordesktop.ShipIt" => "Claude",
        "com.openai.chat" => "ChatGPT",
        "Google" => "Google apps",
        "com.apple.dt.Xcode" => "Xcode",
        "ms-playwright" => "Playwright browsers",
        "Cypress" => "Cypress",
        "typescript" => "TypeScript",
        "node-gyp" => "node-gyp",
        "electron" => "Electron downloads",
        "puppeteer" => "Puppeteer browsers",
        _ => return None,
    })
}

/// Find what can be cleared. `scan` supplies sizes and the build folders it came across.
pub fn evaluate(ctx: &Ctx, scan: Option<&Scan>) -> Vec<Finding> {
    let mut e = Eval {
        ctx,
        scan,
        claimed: HashSet::new(),
        out: Vec::new(),
    };
    let caches = e.home("Library/Caches");
    let home = ctx.home.clone();

    // ---- browsers
    let browsers: [(&str, &str, &[&str], &[&str]); 7] = [
        (
            "chrome",
            "Google Chrome",
            &["com.google.Chrome"],
            &["Google/Chrome", "com.google.Chrome"],
        ),
        (
            "safari",
            "Safari",
            &["com.apple.Safari"],
            &["com.apple.Safari"],
        ),
        (
            "firefox",
            "Firefox",
            &["org.mozilla.firefox"],
            &["Firefox", "org.mozilla.firefox"],
        ),
        (
            "edge",
            "Microsoft Edge",
            &["com.microsoft.edgemac"],
            &["Microsoft Edge", "com.microsoft.edgemac"],
        ),
        (
            "brave",
            "Brave",
            &["com.brave.Browser"],
            &["BraveSoftware", "com.brave.Browser"],
        ),
        (
            "arc",
            "Arc",
            &["company.thebrowser.Browser"],
            &["Arc", "company.thebrowser.Browser"],
        ),
        (
            "opera",
            "Opera",
            &["com.operasoftware.Opera"],
            &["com.operasoftware.Opera"],
        ),
    ];
    for (id, name, quit, rels) in browsers {
        e.place(
            Spec {
                id: format!("browser:{id}"),
                group: Group::Browsers,
                title: format!("{name} cache"),
                what: "Copies of pages and images the browser keeps to load sites faster.",
                after: "Sites load a little slower the first time. Logins and history stay.",
                risk: Risk::Safe,
                method: Method::Trash,
                root: caches.clone(),
                quit,
                app: Some(name),
            },
            rels.iter().map(|r| caches.join(r)).collect(),
        );
    }

    // ---- package caches
    let packages: [(&str, &str, &str, &[&str]); 10] = [
        ("npm", "npm cache", "", &[".npm/_cacache"]),
        (
            "pnpm",
            "pnpm store",
            "",
            &[
                "Library/pnpm/store",
                ".pnpm-store",
                ".local/share/pnpm/store",
            ],
        ),
        (
            "yarn",
            "Yarn cache",
            "",
            &["Library/Caches/Yarn", ".yarn/berry/cache"],
        ),
        (
            "cargo",
            "Cargo downloads",
            "",
            &[
                ".cargo/registry/cache",
                ".cargo/registry/src",
                ".cargo/git/checkouts",
            ],
        ),
        ("pip", "pip cache", "", &["Library/Caches/pip"]),
        ("go", "Go build cache", "", &["Library/Caches/go-build"]),
        ("gradle", "Gradle caches", "", &[".gradle/caches"]),
        (
            "cocoapods",
            "CocoaPods cache",
            "",
            &["Library/Caches/CocoaPods"],
        ),
        (
            "composer",
            "Composer cache",
            "",
            &["Library/Caches/composer"],
        ),
        ("bun", "Bun cache", "", &[".bun/install/cache"]),
    ];
    for (id, title, _, rels) in packages {
        e.place(
            Spec {
                id: format!("pkg:{id}"),
                group: Group::Packages,
                title: title.into(),
                what: "Packages already downloaded, kept so installs are quicker.",
                after: "Packages download again when a project needs them.",
                risk: Risk::Safe,
                method: Method::Trash,
                root: home.clone(),
                quit: &[],
                app: None,
            },
            rels.iter().map(|r| home.join(r)).collect(),
        );
    }
    let brew_cache = caches.join("Homebrew");
    if ctx.sandbox.is_none() && tools::brew().is_some() && brew_cache.is_dir() {
        e.place(
            Spec {
                id: "pkg:homebrew".into(),
                group: Group::Packages,
                title: "Homebrew downloads and old versions".into(),
                what: "Installers Homebrew has already used, and versions it has replaced.",
                after: "Nothing changes. Homebrew downloads again if you reinstall.",
                risk: Risk::Safe,
                method: Method::BrewCleanup,
                root: caches.clone(),
                quit: &[],
                app: None,
            },
            vec![brew_cache],
        );
        if let Some(f) = e.out.last_mut().filter(|f| f.id == "pkg:homebrew") {
            f.at_least = true;
        }
    }

    // ---- local AI models
    let models: [(&str, &str, &[&str]); 4] = [
        ("ollama", "Ollama models", &[".ollama/models"]),
        (
            "huggingface",
            "Hugging Face models",
            &[".cache/huggingface/hub"],
        ),
        (
            "lmstudio",
            "LM Studio models",
            &[".lmstudio/models", ".cache/lm-studio/models"],
        ),
        (
            "gpt4all",
            "GPT4All models",
            &["Library/Application Support/nomic.ai/GPT4All"],
        ),
    ];
    for (id, title, rels) in models {
        e.place(
            Spec {
                id: format!("models:{id}"),
                group: Group::Models,
                title: title.into(),
                what: "AI models downloaded to run on this Mac. Often several gigabytes each.",
                after:
                    "A model downloads again the next time you ask for it. That can take a while.",
                risk: Risk::Check,
                method: Method::Trash,
                root: home.clone(),
                quit: &[],
                app: None,
            },
            rels.iter().map(|r| home.join(r)).collect(),
        );
    }

    // ---- Xcode
    let xcode = e.home("Library/Developer/Xcode");
    let xcode_quit: &[&str] = &["com.apple.dt.Xcode"];
    e.place(
        Spec {
            id: "xcode:derived".into(),
            group: Group::Xcode,
            title: "Xcode build output".into(),
            what: "DerivedData: what Xcode builds and indexes for every project you opened.",
            after: "The next build of each project is slower.",
            risk: Risk::Safe,
            method: Method::TrashContents,
            root: xcode.clone(),
            quit: xcode_quit,
            app: Some("Xcode"),
        },
        vec![xcode.join("DerivedData")],
    );
    e.place(
        Spec {
            id: "xcode:devicesupport".into(),
            group: Group::Xcode,
            title: "Device support files".into(),
            what: "Debug symbols Xcode copied from each iPhone, Watch or Apple TV you connected.",
            after: "Xcode copies them again when you connect the device.",
            risk: Risk::Safe,
            method: Method::TrashContents,
            root: xcode.clone(),
            quit: xcode_quit,
            app: Some("Xcode"),
        },
        [
            "iOS DeviceSupport",
            "watchOS DeviceSupport",
            "tvOS DeviceSupport",
        ]
        .iter()
        .map(|d| xcode.join(d))
        .collect(),
    );
    let sim = e.home("Library/Developer/CoreSimulator");
    e.place(
        Spec {
            id: "xcode:simcaches".into(),
            group: Group::Xcode,
            title: "Simulator caches".into(),
            what: "Caches the iOS Simulator rebuilds by itself.",
            after: "The first simulator launch is slower.",
            risk: Risk::Safe,
            method: Method::TrashContents,
            root: sim.clone(),
            quit: &["com.apple.iphonesimulator"],
            app: Some("Simulator"),
        },
        vec![sim.join("Caches")],
    );
    if ctx.sandbox.is_none() {
        old_simulators(&mut e, &sim);
    }
    e.place(
        Spec {
            id: "xcode:archives".into(),
            group: Group::Xcode,
            title: "Xcode archives".into(),
            what: "Apps you archived for the App Store or TestFlight, with their debug symbols.",
            after: "You can no longer symbolicate crash reports for those builds.",
            risk: Risk::Yours,
            method: Method::Trash,
            root: xcode.clone(),
            quit: &[],
            app: None,
        },
        e.children(&xcode.join("Archives")),
    );

    // ---- developer build output found by the scan
    if let Some(scan) = scan {
        build_output(&mut e, scan);
        telescope(&mut e, scan);
    }

    // ---- logs
    e.place(
        Spec {
            id: "logs:user".into(),
            group: Group::Logs,
            title: "App logs and crash reports".into(),
            what: "Notes apps write about what they did, and reports from past crashes.",
            after: "Nothing changes. Apps start new logs.",
            risk: Risk::Safe,
            method: Method::TrashContents,
            root: e.home("Library/Logs"),
            quit: &[],
            app: None,
        },
        vec![e.home("Library/Logs")],
    );
    if ctx.sandbox.is_none()
        && let Some(prefix) = tools::brew_prefix()
    {
        let log = prefix.join("var/log");
        e.place(
            Spec {
                id: "logs:brew".into(),
                group: Group::Logs,
                title: "Homebrew service logs".into(),
                what: "Logs from services Homebrew runs, such as MySQL, nginx and PHP.",
                after: "The files stay, emptied, so running services keep writing to them.",
                risk: Risk::Safe,
                method: Method::Truncate,
                root: log.clone(),
                quit: &[],
                app: None,
            },
            vec![log],
        );
    }

    // ---- generic caches, after every named cache has claimed its place
    generic_caches(&mut e, &caches);
    let dot_cache = e.home(".cache");
    let tool_caches: Vec<PathBuf> = e
        .children(&dot_cache)
        .into_iter()
        .filter(|p| {
            // Folders that hold a claimed place (huggingface/hub) are not swept whole.
            !e.claimed.iter().any(|c| c.starts_with(p))
        })
        .collect();
    e.place(
        Spec {
            id: "cache:tools".into(),
            group: Group::AppCaches,
            title: "Command-line tool caches".into(),
            what: "Caches kept in ~/.cache by developer tools.",
            after: "Tools rebuild or download what they need.",
            risk: Risk::Safe,
            method: Method::Trash,
            root: dot_cache,
            quit: &[],
            app: None,
        },
        tool_caches,
    );

    // ---- Docker
    docker(&mut e);

    // ---- the person's own things
    let trash = e.home(".Trash");
    match fs::read_dir(&trash) {
        Ok(_) => e.place(
            Spec {
                id: "trash".into(),
                group: Group::Trash,
                title: "Trash".into(),
                what: "Things you already moved to the Trash.",
                after: "They are gone for good. This cannot be undone.",
                risk: Risk::Check,
                method: Method::Empty,
                root: trash.clone(),
                quit: &[],
                app: None,
            },
            vec![trash],
        ),
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
            e.out.push(blocked_row(
                "trash",
                Group::Trash,
                "Trash",
                "Things you already moved to the Trash.",
                trash,
            ));
        }
        Err(_) => {}
    }
    old_downloads(&mut e);
    backups(&mut e);

    // ---- shown, never removed
    if ctx.sandbox.is_none() {
        for (id, title, path) in [
            ("admin:caches", "System-wide caches", "/Library/Caches"),
            ("admin:logs", "System-wide logs", "/Library/Logs"),
            ("admin:varlog", "macOS logs", "/private/var/log"),
        ] {
            let p = PathBuf::from(path);
            let (size, _) = e.size(&p);
            if size >= 50 * MB {
                e.out.push(Finding {
                    id: id.into(),
                    group: Group::Admin,
                    title: title.into(),
                    what: "Shared by every user of this Mac and owned by the system.".into(),
                    after: "Needs admin, not removed. This app never asks for a password.".into(),
                    risk: Risk::Check,
                    method: Method::Trash,
                    method_label: "Not removed",
                    paths: vec![p.clone()],
                    root: p,
                    size,
                    at_least: false,
                    status: Status::NeedsAdmin,
                    quit: vec![],
                    app: None,
                });
            }
        }
    }

    e.out
}

/// The last part of a path, for titles.
fn folder_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string())
}

fn blocked_row(id: &str, group: Group, title: &str, what: &str, path: PathBuf) -> Finding {
    Finding {
        id: id.into(),
        group,
        title: title.into(),
        what: what.into(),
        after: "macOS will not let this app look inside without Full Disk Access.".into(),
        risk: Risk::Check,
        method: Method::TrashContents,
        method_label: "Not removed",
        root: path.clone(),
        paths: vec![path],
        size: 0,
        at_least: true,
        status: Status::NoAccess,
        quit: vec![],
        app: None,
    }
}

/// JetBrains IDEs and Android Studio keep Local History, the only copy of earlier versions
/// of a person's files, inside their cache folder. Nothing rebuilds it, so such a folder
/// is not a cache: `<caches>/<maker>/<IDE and version>/LocalHistory`.
fn holds_local_history(e: &Eval, dir: &Path) -> bool {
    dir.file_name().is_some_and(|n| n == "JetBrains")
        || dir.join("LocalHistory").exists()
        || e.children(dir)
            .iter()
            .any(|ide| ide.join("LocalHistory").exists())
}

fn generic_caches(e: &mut Eval, caches: &Path) {
    let mut small = Vec::new();
    let mut apple = Vec::new();
    for p in e.children(caches) {
        if e.claimed.contains(&p) || e.claimed.iter().any(|c| c.starts_with(&p)) {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        let Ok(md) = fs::symlink_metadata(&p) else {
            continue;
        };
        if md.file_type().is_symlink() || holds_local_history(e, &p) {
            continue;
        }
        if name.starts_with("com.apple.") && name != "com.apple.dt.Xcode" {
            apple.push(p);
            continue;
        }
        let (size, _) = e.size(&p);
        if size < MIN_OWN_ROW {
            small.push(p);
            continue;
        }
        let friendly = app_name(&name);
        e.place(
            Spec {
                id: format!("cache:{name}"),
                group: Group::AppCaches,
                title: friendly.map(str::to_string).unwrap_or_else(|| name.clone()),
                what: "Files this app keeps so it opens and loads faster.",
                after: "The app rebuilds its cache the next time you open it.",
                risk: Risk::Safe,
                method: Method::Trash,
                root: caches.to_path_buf(),
                quit: &[name.as_str()],
                app: Some(friendly.unwrap_or(name.as_str())),
            },
            vec![p],
        );
    }
    let count = small.len();
    e.place(
        Spec {
            id: "cache:small".into(),
            group: Group::AppCaches,
            title: if count == 1 {
                "1 smaller app cache".into()
            } else {
                format!("{count} smaller app caches")
            },
            what: "Caches under 20 MB each, from apps and background helpers.",
            after: "Each app rebuilds its cache when it next runs.",
            risk: Risk::Safe,
            method: Method::Trash,
            root: caches.to_path_buf(),
            quit: &[],
            app: None,
        },
        small,
    );
    e.place(
        Spec {
            id: "cache:apple".into(),
            group: Group::AppCaches,
            title: "macOS caches".into(),
            what: "Caches kept by macOS and Apple's own apps. Some are protected and stay.",
            after: "macOS rebuilds them. A few apps may feel slower for a moment.",
            risk: Risk::Check,
            method: Method::Trash,
            root: caches.to_path_buf(),
            quit: &[],
            app: None,
        },
        apple,
    );
}

/// True when `path` is ignored by the checkout around it, or is not in a checkout at all.
/// Build output that someone committed is theirs, and is left alone.
fn ignored_or_untracked(path: &Path) -> bool {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str()))
    else {
        return false;
    };
    let Some(git) = tools::git() else {
        // No git to ask: fall back to looking for a checkout by hand.
        let mut up = Some(parent);
        while let Some(d) = up {
            if d.join(".git").exists() {
                return false;
            }
            up = d.parent();
        }
        return true;
    };
    let args = [
        "-c",
        "core.fsmonitor=false",
        "check-ignore",
        "-q",
        "--",
        name,
    ];
    match tools::run(&git, &args, Some(parent), &[], Duration::from_secs(5)) {
        // 0: ignored. 128: not a repository. 1: tracked or not ignored.
        Ok(ran) => ran.code == Some(0) || ran.code == Some(128),
        Err(_) => false,
    }
}

fn build_output(e: &mut Eval, scan: &Scan) {
    let home = e.ctx.home.clone();
    let mut targets = scan
        .cargo_targets
        .lock()
        .map(|v| v.clone())
        .unwrap_or_default();
    targets.sort();
    for target in targets {
        let Some(project) = target.parent() else {
            continue;
        };
        if !target.starts_with(&home)
            || !project.join("Cargo.toml").is_file()
            || !target.join("CACHEDIR.TAG").is_file()
            || e.size(&target).0 < MIN_ROW
            || !ignored_or_untracked(&target)
        {
            continue;
        }
        e.place(
            Spec {
                id: format!("cargo:{}", target.display()),
                group: Group::Build,
                title: format!("{} · Rust build output", folder_name(project)),
                what: "Rust build output: the target folder beside Cargo.toml.",
                after: "The next build of this project is slower.",
                risk: Risk::Safe,
                method: Method::Trash,
                root: project.to_path_buf(),
                quit: &[],
                app: None,
            },
            vec![target.clone()],
        );
    }

    let mut modules = scan
        .node_modules
        .lock()
        .map(|v| v.clone())
        .unwrap_or_default();
    modules.sort();
    let cutoff = e.ctx.now - NODE_IDLE_DAYS * DAY;
    for (dir, mtime) in modules {
        let Some(project) = dir.parent() else {
            continue;
        };
        // The newest of the folder and the markers an install rewrites.
        let newest = [".package-lock.json", ".modules.yaml", ".yarn-integrity"]
            .iter()
            .filter_map(|f| fs::metadata(dir.join(f)).ok())
            .map(|m| m.mtime())
            .fold(mtime, i64::max);
        if !dir.starts_with(&home)
            || dir
                .strip_prefix(&home)
                .is_ok_and(|r| r.starts_with("Library"))
            || newest > cutoff
            || e.size(&dir).0 < MIN_ROW
            || !ignored_or_untracked(&dir)
        {
            continue;
        }
        let days = (e.ctx.now - newest) / DAY;
        e.place(
            Spec {
                id: format!("node:{}", dir.display()),
                group: Group::Build,
                title: format!("{} · node_modules", folder_name(project)),
                what: &format!("node_modules, not installed into for {days} days."),
                after: "Run npm, pnpm or yarn install to bring it back.",
                risk: Risk::Safe,
                method: Method::Trash,
                root: project.to_path_buf(),
                quit: &[],
                app: None,
            },
            vec![dir.clone()],
        );
    }
}

fn env_value(text: &str, key: &str) -> Option<String> {
    text.lines()
        .filter_map(|l| l.trim().strip_prefix(key)?.strip_prefix('='))
        .next_back()
        .map(|v| v.trim().trim_matches(|c| c == '"' || c == '\'').to_string())
        .filter(|v| !v.is_empty())
}

/// Connection settings for the Telescope rule, read from a project's `.env`.
pub struct DbSettings {
    pub host: String,
    pub port: String,
    pub user: String,
    pub password: String,
}

pub fn db_settings(env_file: &Path) -> Option<DbSettings> {
    let text = fs::read_to_string(env_file).ok()?;
    Some(DbSettings {
        host: env_value(&text, "DB_HOST").unwrap_or_else(|| "127.0.0.1".into()),
        port: env_value(&text, "DB_PORT").unwrap_or_else(|| "3306".into()),
        user: env_value(&text, "DB_USERNAME").unwrap_or_else(|| "root".into()),
        password: env_value(&text, "DB_PASSWORD").unwrap_or_default(),
    })
}

/// A database name the rule will act on: plain characters only.
pub fn plain_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn telescope(e: &mut Eval, scan: &Scan) {
    if e.ctx.sandbox.is_some() {
        return;
    }
    let (Some(prefix), Some(_)) = (tools::brew_prefix(), tools::mysql()) else {
        return;
    };
    let data = prefix.join("var/mysql");
    let mut repos = scan.repos.lock().map(|v| v.clone()).unwrap_or_default();
    repos.sort();
    let mut seen = HashSet::new();
    for repo in repos {
        let env_file = repo.join(".env");
        let Some(db) = fs::read_to_string(&env_file)
            .ok()
            .and_then(|t| env_value(&t, "DB_DATABASE"))
        else {
            continue;
        };
        let dir = data.join(&db);
        if !plain_name(&db)
            || !dir.join("telescope_entries.ibd").is_file()
            || !seen.insert(db.clone())
        {
            continue;
        }
        let size: u64 = fs::read_dir(&dir)
            .map(|rd| {
                rd.flatten()
                    .filter(|f| {
                        let n = f.file_name();
                        let n = n.to_string_lossy();
                        n.starts_with("telescope_") && n.ends_with(".ibd")
                    })
                    .filter_map(|f| f.metadata().ok())
                    .map(|m| m.blocks() * 512)
                    .sum()
            })
            .unwrap_or(0);
        if size < MIN_ROW {
            continue;
        }
        e.out.push(Finding {
            id: format!("telescope:{db}"),
            group: Group::Debug,
            title: format!("Telescope history in “{db}”"),
            what: "Laravel Telescope's record of past requests, in your local MySQL database."
                .into(),
            after: "The debug history is gone. Your app's own tables are not touched.".into(),
            risk: Risk::Check,
            method_label: Method::Telescope {
                env_file: PathBuf::new(),
                db: String::new(),
            }
            .label(),
            method: Method::Telescope {
                env_file,
                db: db.clone(),
            },
            paths: vec![dir.clone()],
            root: dir,
            size,
            at_least: false,
            status: Status::Ready,
            quit: vec![],
            app: None,
        });
    }
}

fn old_simulators(e: &mut Eval, sim: &Path) {
    let Some(simctl) = tools::simctl() else {
        return;
    };
    let args = ["list", "devices", "unavailable", "-j"];
    let Ok(ran) = tools::run(&simctl, &args, None, &[], Duration::from_secs(20)) else {
        return;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&ran.stdout) else {
        return;
    };
    let mut paths = Vec::new();
    if let Some(runtimes) = json.get("devices").and_then(|d| d.as_object()) {
        for list in runtimes.values().filter_map(|v| v.as_array()) {
            for dev in list {
                if let Some(udid) = dev.get("udid").and_then(|u| u.as_str())
                    && udid.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
                {
                    paths.push(sim.join("Devices").join(udid));
                }
            }
        }
    }
    e.place(
        Spec {
            id: "xcode:oldsims".into(),
            group: Group::Xcode,
            title: "Old simulators".into(),
            what: "Simulators for OS versions this Xcode can no longer run.",
            after: "Nothing changes. Xcode could not start them anyway.",
            risk: Risk::Safe,
            method: Method::SimctlDeleteUnavailable,
            root: sim.join("Devices"),
            quit: &[],
            app: None,
        },
        paths,
    );
}

fn docker(e: &mut Eval) {
    let raw = e.home("Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw");
    if e.ctx.sandbox.is_some() || !raw.is_file() {
        return;
    }
    let Some(bin) = tools::docker() else { return };
    let mut finding = Finding {
        id: "docker".into(),
        group: Group::Docker,
        title: "Unused Docker data".into(),
        what: "Stopped containers, images nothing uses, and build cache.".into(),
        after: "Images download and build again when you need them. Volumes are kept.".into(),
        risk: Risk::Check,
        method: Method::DockerPrune,
        method_label: Method::DockerPrune.label(),
        root: raw.clone(),
        paths: vec![raw],
        size: 0,
        at_least: true,
        status: Status::Ready,
        quit: vec![],
        app: None,
    };
    let args = ["system", "df", "--format", "{{json .}}"];
    match tools::run(&bin, &args, None, &[], Duration::from_secs(8)) {
        Ok(ran) if ran.ok => {
            finding.size = ran
                .stdout
                .lines()
                .filter_map(|l| serde_json::from_str::<serde_json::Value>(l).ok())
                .filter(|v| v.get("Type").and_then(|t| t.as_str()) != Some("Local Volumes"))
                .filter_map(|v| v.get("Reclaimable")?.as_str().map(parse_docker_size))
                .sum();
            if finding.size < MIN_ROW {
                return;
            }
        }
        _ => {
            finding.status =
                Status::Unavailable("Start Docker to see how much it can free.".into());
        }
    }
    e.out.push(finding);
}

/// "1.2GB (40%)" → bytes. Docker reports decimal units.
fn parse_docker_size(text: &str) -> u64 {
    let token = text.split_whitespace().next().unwrap_or("");
    let split = token
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(token.len());
    let value: f64 = token[..split].parse().unwrap_or(0.0);
    let unit = match token[split..].to_ascii_lowercase().as_str() {
        "kb" => 1e3,
        "mb" => 1e6,
        "gb" => 1e9,
        "tb" => 1e12,
        _ => 1.0,
    };
    (value * unit) as u64
}

fn old_downloads(e: &mut Eval) {
    let dir = e.home("Downloads");
    let cutoff = e.ctx.now - DOWNLOAD_IDLE_DAYS * DAY;
    for p in e.children(&dir) {
        let Ok(md) = fs::symlink_metadata(&p) else {
            continue;
        };
        let name = p
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        if md.file_type().is_symlink() || name.starts_with('.') || name.ends_with(".app") {
            continue;
        }
        let touched = md.mtime().max(md.atime()).max(md.ctime());
        if touched > cutoff {
            continue;
        }
        if e.size(&p).0 < DOWNLOAD_MIN {
            continue;
        }
        let days = (e.ctx.now - touched) / DAY;
        e.place(
            Spec {
                id: format!("download:{name}"),
                group: Group::Downloads,
                title: name.clone(),
                what: &format!("In Downloads, not opened or changed for {days} days."),
                after: "It waits in the Trash until you empty it.",
                risk: Risk::Yours,
                method: Method::Trash,
                root: dir.clone(),
                quit: &[],
                app: None,
            },
            vec![p],
        );
    }
}

fn backups(e: &mut Eval) {
    let dir = e.home("Library/Application Support/MobileSync/Backup");
    match fs::read_dir(&dir) {
        Ok(rd) => {
            let mut all: Vec<PathBuf> = rd.flatten().map(|d| d.path()).collect();
            all.sort();
            for p in all {
                let name = p
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                let short: String = name.chars().take(8).collect();
                e.place(
                    Spec {
                        id: format!("backup:{name}"),
                        group: Group::Backups,
                        title: format!("iPhone or iPad backup {short}…"),
                        what: "A backup of a device made by Finder on this Mac.",
                        after: "You can no longer restore that device from this backup.",
                        risk: Risk::Yours,
                        method: Method::Trash,
                        root: dir.clone(),
                        quit: &[],
                        app: None,
                    },
                    vec![p],
                );
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => {
            e.out.push(blocked_row(
                "backup",
                Group::Backups,
                "iPhone and iPad backups",
                "Backups of devices made by Finder on this Mac.",
                dir,
            ));
        }
        Err(_) => {}
    }
}

/// Bytes that are safe to free now with no decision from the person.
pub fn freeable(findings: &[Finding]) -> u64 {
    findings
        .iter()
        .filter(|f| f.ticked_by_default())
        .map(|f| f.size)
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    pub fn write(path: &Path, bytes: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![3u8; bytes]).unwrap();
    }

    fn scanned(ctx: &Ctx) -> Arc<Scan> {
        let scan = Scan::new(1, &ctx.home);
        scan.run();
        scan
    }

    fn by_id<'a>(f: &'a [Finding], id: &str) -> Option<&'a Finding> {
        f.iter().find(|f| f.id == id)
    }

    #[test]
    fn a_cache_folder_holding_local_history_is_never_offered() {
        let tmp = tempfile::tempdir().unwrap();
        let ctx = Ctx::sandboxed(tmp.path());
        let caches = ctx.home.join("Library/Caches");
        let big = 30 * MB as usize;
        write(&caches.join("JetBrains/WebStorm2026.2/index/x"), big);
        write(&caches.join("Maker/Studio2026.1/LocalHistory/changes"), 64);
        write(&caches.join("Maker/Studio2026.1/index/x"), big);
        write(&caches.join("SmallMaker/IDE1/LocalHistory/changes"), 64);
        write(&caches.join("com.spotify.client/data"), big);
        let scan = scanned(&ctx);
        let f = evaluate(&ctx, Some(&scan));

        assert!(by_id(&f, "cache:com.spotify.client").is_some());
        for maker in ["JetBrains", "Maker", "SmallMaker"] {
            let dir = caches.join(maker);
            assert!(
                f.iter()
                    .flat_map(|x| &x.paths)
                    .all(|p| !p.starts_with(&dir) && !dir.starts_with(p)),
                "{maker} was offered"
            );
        }
    }

    #[test]
    fn named_places_become_findings_with_method_and_risk() {
        let tmp = tempfile::tempdir().unwrap();
        let ctx = Ctx::sandboxed(tmp.path());
        let h = &ctx.home;
        write(
            &h.join("Library/Caches/com.spotify.client/data"),
            30 * MB as usize,
        );
        write(&h.join("Library/Caches/com.tiny.app/data"), 2 * MB as usize);
        write(
            &h.join("Library/Caches/com.apple.bird/data"),
            2 * MB as usize,
        );
        write(
            &h.join("Library/Caches/Google/Chrome/Default/Cache/f"),
            3 * MB as usize,
        );
        write(&h.join("Library/Caches/pip/http/x"), 2 * MB as usize);
        write(&h.join("Library/Logs/App/app.log"), 2 * MB as usize);
        write(&h.join(".npm/_cacache/content/x"), 2 * MB as usize);
        write(
            &h.join(".cache/huggingface/hub/model.safetensors"),
            4 * MB as usize,
        );
        write(&h.join(".cache/prettier/x"), 2 * MB as usize);
        write(&h.join(".ollama/models/blobs/sha"), 4 * MB as usize);
        write(&h.join(".Trash/old.zip"), 2 * MB as usize);
        write(
            &h.join("Library/Developer/Xcode/DerivedData/App-abc/Build/x"),
            2 * MB as usize,
        );
        let scan = scanned(&ctx);
        let f = evaluate(&ctx, Some(&scan));

        let spotify = by_id(&f, "cache:com.spotify.client").unwrap();
        assert_eq!(spotify.title, "Spotify");
        assert_eq!(
            (spotify.risk, &spotify.method),
            (Risk::Safe, &Method::Trash)
        );
        assert_eq!(spotify.quit, ["com.spotify.client"]);
        assert!(spotify.size >= 30 * MB);

        assert_eq!(by_id(&f, "cache:small").unwrap().paths.len(), 1);
        assert_eq!(by_id(&f, "cache:apple").unwrap().risk, Risk::Check);
        assert_eq!(by_id(&f, "browser:chrome").unwrap().group, Group::Browsers);
        assert_eq!(
            by_id(&f, "logs:user").unwrap().method,
            Method::TrashContents
        );
        assert_eq!(
            by_id(&f, "xcode:derived").unwrap().method,
            Method::TrashContents
        );
        // Nothing is deleted for good except what is already in the Trash.
        for x in &f {
            assert_ne!(x.method, Method::Delete, "{}", x.id);
            assert_eq!(
                x.method == Method::Empty,
                x.group == Group::Trash,
                "{}",
                x.id
            );
        }
        assert_eq!(by_id(&f, "models:ollama").unwrap().method, Method::Trash);
        assert_eq!(by_id(&f, "models:huggingface").unwrap().risk, Risk::Check);
        let trash = by_id(&f, "trash").unwrap();
        assert!(!trash.ticked_by_default());

        // ~/.cache/huggingface holds a claimed place and must not be swept by the generic rule.
        let tools = by_id(&f, "cache:tools").unwrap();
        assert_eq!(tools.paths, [h.join(".cache/prettier")]);

        // No path is claimed twice.
        let mut seen = HashSet::new();
        for p in f.iter().flat_map(|f| &f.paths) {
            assert!(seen.insert(p.clone()), "{} listed twice", p.display());
        }
        assert!(freeable(&f) >= 40 * MB);
        assert!(freeable(&f) < f.iter().map(|f| f.size).sum());
    }

    #[test]
    fn build_output_needs_its_markers() {
        let tmp = tempfile::tempdir().unwrap();
        let mut ctx = Ctx::sandboxed(tmp.path());
        let h = ctx.home.clone();
        // A real Rust target folder.
        write(&h.join("code/app/Cargo.toml"), 10);
        write(&h.join("code/app/target/CACHEDIR.TAG"), 10);
        write(&h.join("code/app/target/debug/app"), 2 * MB as usize);
        // A folder that only happens to be called target.
        write(&h.join("code/archery/Cargo.toml"), 10);
        write(&h.join("code/archery/target/scores.bin"), 2 * MB as usize);
        // node_modules: one fresh, one made to look old.
        write(
            &h.join("code/web/node_modules/pkg/index.js"),
            2 * MB as usize,
        );
        write(
            &h.join("code/old/node_modules/pkg/index.js"),
            2 * MB as usize,
        );
        write(
            &h.join("code/old/node_modules/pkg/node_modules/deep/i.js"),
            100,
        );
        let scan = scanned(&ctx);

        let f = evaluate(&ctx, Some(&scan));
        assert_eq!(f.iter().filter(|f| f.group == Group::Build).count(), 1);
        assert!(
            by_id(
                &f,
                &format!("cargo:{}", h.join("code/app/target").display())
            )
            .is_some()
        );

        // 61 days later both node_modules folders are idle; nested ones are not listed apart.
        ctx.now += 61 * DAY;
        let f = evaluate(&ctx, Some(&scan));
        let nodes: Vec<_> = f.iter().filter(|f| f.id.starts_with("node:")).collect();
        assert_eq!(nodes.len(), 2);
        assert!(nodes.iter().all(|n| n.method == Method::Trash));
    }

    #[test]
    fn old_downloads_are_yours_and_never_ticked() {
        let tmp = tempfile::tempdir().unwrap();
        let mut ctx = Ctx::sandboxed(tmp.path());
        write(&ctx.home.join("Downloads/installer.dmg"), 101 * MB as usize);
        write(&ctx.home.join("Downloads/small.pdf"), MB as usize);
        let scan = scanned(&ctx);
        assert!(
            evaluate(&ctx, Some(&scan))
                .iter()
                .all(|f| f.group != Group::Downloads)
        );
        ctx.now += 91 * DAY;
        let f = evaluate(&ctx, Some(&scan));
        let d = by_id(&f, "download:installer.dmg").unwrap();
        assert_eq!((d.risk, &d.method), (Risk::Yours, &Method::Trash));
        assert!(!d.ticked_by_default());
        assert!(by_id(&f, "download:small.pdf").is_none());
    }

    #[test]
    fn env_values_and_docker_sizes_parse() {
        let env = "APP=x\nDB_DATABASE=\"shop_dev\"\nDB_PASSWORD='s3 cret'\nDB_DATABASE=shop\n";
        assert_eq!(env_value(env, "DB_DATABASE").as_deref(), Some("shop"));
        assert_eq!(env_value(env, "DB_PASSWORD").as_deref(), Some("s3 cret"));
        assert_eq!(env_value(env, "DB_HOST"), None);
        assert!(plain_name("shop_dev-2"));
        assert!(!plain_name("shop; DROP"));
        assert!(!plain_name("../x"));
        assert_eq!(parse_docker_size("1.5GB (40%)"), 1_500_000_000);
        assert_eq!(parse_docker_size("0B"), 0);
    }
}
