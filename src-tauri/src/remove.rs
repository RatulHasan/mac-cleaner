//! Removal. This is the only module that deletes, empties, truncates or trashes anything,
//! and `run` is its only entry point.
//!
//! `run` takes finding ids and map paths, never a method: how a thing is removed comes from
//! the rule that found it, and map paths can only go to the Trash. `Mode::DryRun` walks the
//! same checks and answers what would happen.

use crate::guard::{self, Ctx};
use crate::rules::{self, Finding, Method, Status};
use crate::scan::measure;
use crate::tools;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::os::unix::fs::{MetadataExt as _, OpenOptionsExt as _};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    DryRun,
    Real,
}

#[derive(Deserialize, Serialize, Clone, Default, Debug)]
pub struct Request {
    /// Ids of findings from the Clean screen.
    #[serde(default)]
    pub rules: Vec<String>,
    /// Paths picked on the map. Trash only.
    #[serde(default)]
    pub manual: Vec<PathBuf>,
}

/// The outside world, so tests can stand in for the Trash, running apps and tools.
pub trait Env {
    fn trash(&self, path: &Path) -> Result<(), String>;
    fn running_apps(&self) -> HashSet<String>;
    fn run_tool(&self, method: &Method) -> Result<(), String>;
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Dry-run: this would be removed.
    Planned,
    Removed,
    /// Some of it is gone; the notes say what stayed.
    Partly,
    /// Left alone for now; the notes say what to do.
    Skipped,
    /// Not allowed, and will not be on a retry.
    Refused,
    Failed,
}

#[derive(Serialize, Clone, Debug)]
pub struct Item {
    pub id: String,
    pub title: String,
    pub how: String,
    /// True when the data does not go to the Trash.
    pub permanent: bool,
    pub paths: Vec<String>,
    pub size: u64,
    pub state: State,
    pub freed: u64,
    pub trashed: u64,
    pub notes: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Outcome {
    pub dry_run: bool,
    pub items: Vec<Item>,
    /// Bytes that will be, or were, removed for good.
    pub freed: u64,
    /// Bytes that will be, or were, moved to the Trash. Free only once the Trash is emptied.
    pub trashed: u64,
    /// Paths whose size changed, for the scan to look at again.
    #[serde(skip)]
    pub touched: Vec<PathBuf>,
}

#[derive(Default)]
struct Stats {
    freed: u64,
    failures: Vec<String>,
    failed: usize,
}

impl Stats {
    fn fail(&mut self, path: &Path, why: &str) {
        self.failed += 1;
        if self.failures.len() < 4 {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            self.failures.push(format!("{name}: {why}"));
        }
    }
}

fn why(e: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    match e.kind() {
        PermissionDenied => "macOS protects it".into(),
        ResourceBusy => "in use".into(),
        _ => e.to_string(),
    }
}

/// Delete `path` and everything in it. Links are unlinked, never followed.
/// Returns true when nothing of it is left.
fn delete_tree(path: &Path, dev: u64, st: &mut Stats) -> bool {
    let Ok(md) = fs::symlink_metadata(path) else {
        return true;
    };
    if md.is_dir() {
        if md.dev() != dev {
            st.fail(path, "on another disk");
            return false;
        }
        let rd = match fs::read_dir(path) {
            Ok(rd) => rd,
            Err(e) => {
                st.fail(path, &why(&e));
                return false;
            }
        };
        let mut all = true;
        for entry in rd.flatten() {
            all &= delete_tree(&entry.path(), dev, st);
        }
        if !all {
            return false;
        }
        match fs::remove_dir(path) {
            Ok(()) => {
                st.freed += md.blocks() * 512;
                true
            }
            Err(e) => {
                st.fail(path, &why(&e));
                false
            }
        }
    } else {
        match fs::remove_file(path) {
            Ok(()) => {
                if md.nlink() <= 1 {
                    st.freed += md.blocks() * 512;
                }
                true
            }
            Err(e) => {
                st.fail(path, &why(&e));
                false
            }
        }
    }
}

/// Delete what is inside `dir`, keep `dir`.
fn empty_folder(dir: &Path, dev: u64, st: &mut Stats) -> bool {
    let rd = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(e) => {
            st.fail(dir, &why(&e));
            return false;
        }
    };
    let mut all = true;
    for entry in rd.flatten() {
        all &= delete_tree(&entry.path(), dev, st);
    }
    all
}

/// Cut every regular file under `dir` to zero length. A service that has a log open keeps
/// writing to the same file.
/// Move everything inside `dir` to the Trash and keep `dir`. A link is moved as a link,
/// never followed, and anything on another disk is left where it is.
fn trash_contents(env: &dyn Env, dir: &Path, dev: u64, trashed: &mut u64, st: &mut Stats) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        st.fail(dir, "could not be read");
        return false;
    };
    let mut all = true;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(md) = fs::symlink_metadata(&path) else {
            continue;
        };
        if md.dev() != dev {
            st.fail(&path, "is on another disk");
            all = false;
            continue;
        }
        let size = if md.file_type().is_symlink() {
            0
        } else {
            measure(&path).0
        };
        match env.trash(&path) {
            Ok(()) => *trashed += size,
            Err(why) => {
                st.fail(&path, &why);
                all = false;
            }
        }
    }
    all
}

fn truncate_files(dir: &Path, dev: u64, st: &mut Stats) -> bool {
    let rd = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(e) => {
            st.fail(dir, &why(&e));
            return false;
        }
    };
    let mut all = true;
    for entry in rd.flatten() {
        let path = entry.path();
        let Ok(md) = fs::symlink_metadata(&path) else {
            continue;
        };
        if md.is_dir() {
            if md.dev() == dev {
                all &= truncate_files(&path, dev, st);
            }
        } else if md.file_type().is_file() && md.len() > 0 {
            let opened = fs::OpenOptions::new()
                .write(true)
                .truncate(true)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&path);
            match opened {
                Ok(_) => st.freed += md.blocks() * 512,
                Err(e) => {
                    st.fail(&path, &why(&e));
                    all = false;
                }
            }
        }
    }
    all
}

fn show(ctx: &Ctx, path: &Path) -> String {
    match path.strip_prefix(&ctx.home) {
        Ok(rel) => format!("~/{}", rel.display()),
        Err(_) => path.display().to_string(),
    }
}

fn rule_item(
    ctx: &Ctx,
    env: &dyn Env,
    f: &Finding,
    mode: Mode,
    running: &HashSet<String>,
    touched: &mut Vec<PathBuf>,
) -> Item {
    let mut item = Item {
        id: f.id.clone(),
        title: f.title.clone(),
        how: f.method.label().to_string(),
        permanent: !matches!(f.method, Method::Trash | Method::TrashContents),
        paths: f.paths.iter().map(|p| show(ctx, p)).collect(),
        size: f.size,
        state: State::Planned,
        freed: 0,
        trashed: 0,
        notes: Vec::new(),
    };
    match &f.status {
        Status::Ready => {}
        Status::NeedsAdmin => {
            item.state = State::Refused;
            item.notes.push("Needs admin, not removed.".into());
            return item;
        }
        Status::NoAccess => {
            item.state = State::Refused;
            item.notes
                .push("No access. Allow Full Disk Access to include it.".into());
            return item;
        }
        Status::Unavailable(why) => {
            item.state = State::Refused;
            item.notes.push(why.clone());
            return item;
        }
    }
    if f.quit.iter().any(|id| running.contains(id)) {
        let app = f.app.as_deref().unwrap_or("the app");
        if mode == Mode::Real {
            item.state = State::Skipped;
            item.notes
                .push(format!("{app} is open. Quit {app}, then try again."));
            return item;
        }
        item.notes
            .push(format!("{app} is open. Quit it first or this is skipped."));
    }

    // Resolve and check every path now, whatever the mode.
    let allow_root = matches!(
        f.method,
        Method::TrashContents | Method::Empty | Method::Truncate
    );
    let mut checked: Vec<PathBuf> = Vec::new();
    for p in &f.paths {
        match guard::check_rule_path(ctx, p, &f.root, allow_root || f.method.is_tool()) {
            Ok(real) => checked.push(real),
            Err(why) => item.notes.push(format!("{}: {why}", show(ctx, p))),
        }
    }
    if checked.is_empty() {
        item.state = State::Refused;
        return item;
    }

    if f.method.is_tool() {
        if mode == Mode::DryRun {
            return item;
        }
        if !ctx.may_run_tools() {
            item.state = State::Skipped;
            item.notes
                .push("Development build: tools are not run.".into());
            return item;
        }
        let before: u64 = checked.iter().map(|p| measure(p).0).sum();
        match env.run_tool(&f.method) {
            Ok(()) => {
                let after: u64 = checked.iter().map(|p| measure(p).0).sum();
                item.freed = before.saturating_sub(after);
                item.state = State::Removed;
                if f.method == Method::DockerPrune {
                    item.notes
                        .push("Docker gives the space back to macOS on its own schedule.".into());
                }
                touched.extend(checked);
            }
            Err(why) => {
                item.state = State::Failed;
                item.notes.push(why);
            }
        }
        return item;
    }

    if mode == Mode::DryRun {
        if let Some(Err(why)) = checked
            .iter()
            .map(|p| ctx.may_remove(p))
            .find(Result::is_err)
        {
            item.notes.push(format!("Note: {why}."));
        }
        return item;
    }

    let (mut done, mut left) = (0usize, 0usize);
    for real in &checked {
        // Empty and Truncate act on what is inside; the sandbox check allows for that.
        let probe = if allow_root {
            real.join("_")
        } else {
            real.clone()
        };
        if let Err(why) = ctx.may_remove(&probe) {
            item.notes.push(format!("{}: {why}", show(ctx, real)));
            left += 1;
            continue;
        }
        let Ok(md) = fs::symlink_metadata(real) else {
            done += 1;
            continue;
        };
        let mut st = Stats::default();
        let gone = match f.method {
            Method::Trash => {
                let size = measure(real).0;
                match env.trash(real) {
                    Ok(()) => {
                        item.trashed += size;
                        true
                    }
                    Err(why) => {
                        st.fail(real, &why);
                        false
                    }
                }
            }
            Method::TrashContents => {
                trash_contents(env, real, md.dev(), &mut item.trashed, &mut st)
            }
            Method::Delete => delete_tree(real, md.dev(), &mut st),
            Method::Empty => empty_folder(real, md.dev(), &mut st),
            Method::Truncate => truncate_files(real, md.dev(), &mut st),
            _ => false,
        };
        item.freed += st.freed;
        if st.failed > st.failures.len() {
            let more = st.failed - st.failures.len();
            st.failures.push(format!("and {more} more"));
        }
        item.notes.extend(st.failures);
        if gone {
            done += 1;
        } else {
            left += 1;
        }
        touched.push(real.clone());
    }
    item.state = match (done, left, item.freed + item.trashed) {
        (_, 0, _) => State::Removed,
        (0, _, 0) => State::Skipped,
        _ => State::Partly,
    };
    item
}

fn manual_item(
    ctx: &Ctx,
    env: &dyn Env,
    path: &Path,
    mode: Mode,
    touched: &mut Vec<PathBuf>,
) -> Item {
    let mut item = Item {
        id: format!("manual:{}", path.display()),
        title: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        how: Method::Trash.label().to_string(),
        permanent: false,
        paths: vec![show(ctx, path)],
        size: 0,
        state: State::Planned,
        freed: 0,
        trashed: 0,
        notes: Vec::new(),
    };
    let real = match guard::check_manual(ctx, path) {
        Ok(real) => real,
        Err(why) => {
            item.state = State::Refused;
            item.notes.push(sentence(&why));
            return item;
        }
    };
    item.size = measure(&real).0;
    if mode == Mode::DryRun {
        if let Err(why) = ctx.may_remove(&real) {
            item.notes.push(format!("Note: {why}."));
        }
        return item;
    }
    if let Err(why) = ctx.may_remove(&real) {
        item.state = State::Skipped;
        item.notes.push(why);
        return item;
    }
    match env.trash(&real) {
        Ok(()) => {
            item.trashed = item.size;
            item.state = State::Removed;
            touched.push(real);
        }
        Err(why) => {
            item.state = State::Failed;
            item.notes.push(why);
        }
    }
    item
}

/// A reason from the guard, as a sentence: "part of a git checkout" reads "Part of a git checkout."
fn sentence(why: &str) -> String {
    let mut chars = why.chars();
    match chars.next() {
        Some(first) => format!("{}{}.", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

/// Remove what `request` names, or with `Mode::DryRun` say what would be removed.
///
/// `findings` must be a fresh evaluation of the rules: the request can only pick from it.
/// `progress` is told the index and title of each item as it starts.
pub fn run(
    ctx: &Ctx,
    env: &dyn Env,
    findings: &[Finding],
    request: &Request,
    mode: Mode,
    progress: &dyn Fn(usize, usize, &str),
) -> Outcome {
    let mut out = Outcome {
        dry_run: mode == Mode::DryRun,
        ..Default::default()
    };
    let running = env.running_apps();

    // A folder and something inside it: keep the folder only.
    let mut manual: Vec<&PathBuf> = request.manual.iter().collect();
    manual.sort();
    manual.dedup();
    let manual: Vec<&PathBuf> = manual
        .iter()
        .filter(|p| !manual.iter().any(|q| q != *p && p.starts_with(q)))
        .copied()
        .collect();

    let mut seen = HashSet::new();
    let mut rule_ids: Vec<&String> = request.rules.iter().filter(|id| seen.insert(*id)).collect();
    // Emptying the Trash comes first, so it takes only what was in the Trash when the person
    // reviewed it. What this run moves there afterwards stays, and can be put back.
    let empties_trash = |id: &&String| {
        findings
            .iter()
            .any(|f| &f.id == *id && f.group == rules::Group::Trash)
    };
    rule_ids.sort_by_key(|id| !empties_trash(id));
    let total = rule_ids.len() + manual.len();

    for (i, id) in rule_ids.iter().enumerate() {
        let item = match findings.iter().find(|f| &f.id == *id) {
            Some(f) => {
                progress(i, total, &f.title);
                rule_item(ctx, env, f, mode, &running, &mut out.touched)
            }
            None => Item {
                id: (*id).clone(),
                title: (*id).clone(),
                how: String::new(),
                permanent: false,
                paths: Vec::new(),
                size: 0,
                state: State::Refused,
                freed: 0,
                trashed: 0,
                notes: vec!["No longer there.".into()],
            },
        };
        out.items.push(item);
    }
    for (i, path) in manual.iter().enumerate() {
        progress(rule_ids.len() + i, total, &path.to_string_lossy());
        out.items
            .push(manual_item(ctx, env, path, mode, &mut out.touched));
    }

    for item in &out.items {
        if mode == Mode::DryRun {
            if item.state == State::Planned {
                if item.permanent {
                    out.freed += item.size;
                } else {
                    out.trashed += item.size;
                }
            }
        } else {
            out.freed += item.freed;
            out.trashed += item.trashed;
        }
    }
    if mode == Mode::Real && out.trashed > 0 {
        out.touched.push(ctx.home.join(".Trash"));
    }
    out
}

/// The real Trash, the real list of running apps, the real tools.
pub struct SystemEnv {
    /// When set, "the Trash" is this folder. Used when working on a sandbox home, so test
    /// files do not land in the person's real Trash.
    pub trash_dir: Option<PathBuf>,
}

impl Env for SystemEnv {
    fn trash(&self, path: &Path) -> Result<(), String> {
        if let Some(dir) = &self.trash_dir {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let name = path.file_name().ok_or("no name")?.to_string_lossy();
            let mut dest = dir.join(&*name);
            let mut n = 2;
            while dest.exists() {
                dest = dir.join(format!("{name} {n}"));
                n += 1;
            }
            return fs::rename(path, dest).map_err(|e| e.to_string());
        }
        // The Finder's own Trash, through macOS: the item can be put back from there.
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let text = path.to_str().ok_or("the path is not valid text")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(text));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| e.localizedDescription().to_string())
    }

    fn running_apps(&self) -> HashSet<String> {
        tools::running_apps()
    }

    fn run_tool(&self, method: &Method) -> Result<(), String> {
        let long = Duration::from_secs(600);
        let ran = match method {
            Method::BrewCleanup => {
                let brew = tools::brew().ok_or("Homebrew is not installed")?;
                tools::run(&brew, &["cleanup", "--prune=all"], None, &[], long)?
            }
            Method::SimctlDeleteUnavailable => {
                let simctl = tools::simctl().ok_or("Xcode is not installed")?;
                tools::run(&simctl, &["delete", "unavailable"], None, &[], long)?
            }
            Method::DockerPrune => {
                let docker = tools::docker().ok_or("Docker is not installed")?;
                tools::run(&docker, &["system", "prune", "--force"], None, &[], long)?
            }
            Method::Telescope { env_file, db } => {
                const SQL: &str = "SET FOREIGN_KEY_CHECKS=0; TRUNCATE telescope_entries_tags; \
                                   TRUNCATE telescope_monitoring; TRUNCATE telescope_entries; \
                                   SET FOREIGN_KEY_CHECKS=1;";
                let mysql = tools::mysql().ok_or("mysql is not installed")?;
                let s = rules::db_settings(env_file).ok_or("could not read the project's .env")?;
                let host_ok = !s.host.is_empty()
                    && s.host
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
                if !rules::plain_name(db)
                    || !rules::plain_name(&s.user)
                    || !host_ok
                    || s.port.parse::<u16>().is_err()
                {
                    return Err(
                        "the database settings in .env are not plain enough to trust".into(),
                    );
                }
                let args = ["-h", &s.host, "-P", &s.port, "-u", &s.user, db, "-e", SQL];
                tools::run(
                    &mysql,
                    &args,
                    None,
                    &[("MYSQL_PWD", &s.password)],
                    Duration::from_secs(120),
                )?
            }
            _ => return Err("not a tool".into()),
        };
        if ran.ok {
            Ok(())
        } else {
            let line = ran.stderr.lines().last().unwrap_or("it failed").trim();
            Err(match method {
                Method::Telescope { .. } => format!("MySQL said: {line}. Is it running?"),
                _ => line.to_string(),
            })
        }
    }
}

#[cfg(test)]
mod tests {
    //! Every test here works in a temp folder made for it. `Ctx::sandboxed` makes that
    //! folder the only place `run` can remove from, and the fake `Env` stands in for the
    //! Trash, so nothing on the machine running the tests is ever touched.

    use super::*;
    use crate::rules::{Group, Risk};
    use std::cell::RefCell;
    use std::os::unix::fs::symlink;

    struct Fake {
        trash: PathBuf,
        running: HashSet<String>,
        tools: RefCell<Vec<Method>>,
    }

    impl Env for Fake {
        fn trash(&self, path: &Path) -> Result<(), String> {
            fs::create_dir_all(&self.trash).unwrap();
            fs::rename(path, self.trash.join(path.file_name().unwrap())).map_err(|e| e.to_string())
        }
        fn running_apps(&self) -> HashSet<String> {
            self.running.clone()
        }
        fn run_tool(&self, method: &Method) -> Result<(), String> {
            self.tools.borrow_mut().push(method.clone());
            Ok(())
        }
    }

    struct World {
        _tmp: tempfile::TempDir,
        ctx: Ctx,
        env: Fake,
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let ctx = Ctx::sandboxed(tmp.path());
        let env = Fake {
            trash: ctx.home.join(".Trash"),
            running: HashSet::new(),
            tools: RefCell::new(Vec::new()),
        };
        World {
            _tmp: tmp,
            ctx,
            env,
        }
    }

    fn write(path: &Path, bytes: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![1u8; bytes]).unwrap();
    }

    fn finding(id: &str, method: Method, root: &Path, paths: &[PathBuf]) -> Finding {
        Finding {
            id: id.into(),
            group: Group::AppCaches,
            title: id.into(),
            what: String::new(),
            after: String::new(),
            risk: Risk::Safe,
            method_label: method.label(),
            method,
            paths: paths.to_vec(),
            root: root.to_path_buf(),
            size: paths.iter().map(|p| measure(p).0).sum(),
            at_least: false,
            status: Status::Ready,
            quit: vec![],
            app: None,
        }
    }

    fn go(
        w: &World,
        findings: &[Finding],
        rules: &[&str],
        manual: &[PathBuf],
        mode: Mode,
    ) -> Outcome {
        let req = Request {
            rules: rules.iter().map(|s| s.to_string()).collect(),
            manual: manual.to_vec(),
        };
        run(&w.ctx, &w.env, findings, &req, mode, &|_, _, _| {})
    }

    #[test]
    fn dry_run_removes_nothing_and_says_what_would_go() {
        let w = world();
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("app/blob"), 200_000);
        write(&w.ctx.home.join("Downloads/old.dmg"), 300_000);
        let f = [finding("c", Method::Delete, &caches, &[caches.join("app")])];
        let out = go(
            &w,
            &f,
            &["c"],
            &[w.ctx.home.join("Downloads/old.dmg")],
            Mode::DryRun,
        );
        assert!(out.dry_run);
        assert!(out.items.iter().all(|i| i.state == State::Planned));
        assert!(out.freed >= 200_000 && out.trashed >= 300_000);
        assert!(out.items[0].permanent && !out.items[1].permanent);
        assert!(caches.join("app/blob").exists());
        assert!(w.ctx.home.join("Downloads/old.dmg").exists());
        assert!(out.touched.is_empty());
    }

    #[test]
    fn delete_removes_the_folder_and_counts_what_was_freed() {
        let w = world();
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("app/a/blob"), 200_000);
        write(&caches.join("app/b"), 50_000);
        write(&caches.join("other/keep"), 10);
        let f = [finding("c", Method::Delete, &caches, &[caches.join("app")])];
        let out = go(&w, &f, &["c"], &[], Mode::Real);
        assert_eq!(out.items[0].state, State::Removed);
        assert!(out.freed >= 250_000);
        assert!(!caches.join("app").exists());
        assert!(caches.join("other/keep").exists());
        assert!(caches.exists());
    }

    #[test]
    fn empty_keeps_the_folder_and_truncate_keeps_the_files() {
        let w = world();
        let logs = w.ctx.home.join("Library/Logs");
        write(&logs.join("App/app.log"), 100_000);
        write(&logs.join("top.log"), 50_000);
        let var = w.ctx.home.join("brew/var/log");
        write(&var.join("mysql/error.log"), 100_000);
        let f = [
            finding("logs", Method::Empty, &logs, std::slice::from_ref(&logs)),
            finding("brew", Method::Truncate, &var, std::slice::from_ref(&var)),
        ];
        let out = go(&w, &f, &["logs", "brew"], &[], Mode::Real);
        assert!(
            out.items.iter().all(|i| i.state == State::Removed),
            "{out:?}"
        );
        assert!(logs.is_dir());
        assert_eq!(fs::read_dir(&logs).unwrap().count(), 0);
        assert_eq!(fs::metadata(var.join("mysql/error.log")).unwrap().len(), 0);
        assert!(out.freed >= 250_000);
    }

    #[test]
    fn contents_go_to_the_trash_and_the_folder_stays() {
        let w = world();
        let h = w.ctx.home.clone();
        let logs = h.join("Library/Logs");
        write(&logs.join("App/app.log"), 100_000);
        write(&logs.join("top.log"), 50_000);
        let kept = h.join("Documents/keep.txt");
        write(&kept, 10);
        std::os::unix::fs::symlink(h.join("Documents"), logs.join("docs")).unwrap();
        let f = [finding(
            "logs",
            Method::TrashContents,
            &logs,
            std::slice::from_ref(&logs),
        )];
        let out = go(&w, &f, &["logs"], &[], Mode::Real);
        assert_eq!(out.items[0].state, State::Removed, "{out:?}");
        assert!(!out.items[0].permanent);
        assert!(logs.is_dir());
        assert_eq!(fs::read_dir(&logs).unwrap().count(), 0);
        assert!(h.join(".Trash/App/app.log").exists());
        assert!(h.join(".Trash/top.log").exists());
        // The link went as a link; what it pointed at is untouched.
        assert!(kept.exists());
        assert_eq!((out.freed, out.trashed >= 150_000), (0, true));
    }

    #[test]
    fn emptying_the_trash_runs_first_and_spares_what_this_run_moves_there() {
        let w = world();
        let h = w.ctx.home.clone();
        let trash = h.join(".Trash");
        write(&trash.join("old.zip"), 1000);
        let caches = h.join("Library/Caches");
        write(&caches.join("app/data"), 5000);
        let mut bin = finding("trash", Method::Empty, &trash, std::slice::from_ref(&trash));
        bin.group = rules::Group::Trash;
        let f = [
            finding("c", Method::Trash, &caches, &[caches.join("app")]),
            bin,
        ];
        let out = go(&w, &f, &["c", "trash"], &[], Mode::Real);
        assert!(
            out.items.iter().all(|i| i.state == State::Removed),
            "{out:?}"
        );
        assert!(!trash.join("old.zip").exists());
        assert!(trash.join("app/data").exists());
    }

    #[test]
    fn links_are_never_followed() {
        let w = world();
        let outside = tempfile::tempdir().unwrap();
        let precious = outside.path().join("precious.txt");
        write(&precious, 1000);
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("app/blob"), 100_000);
        // A link inside a folder being deleted, and a link standing in for a rule path.
        symlink(outside.path(), caches.join("app/out")).unwrap();
        symlink(outside.path(), caches.join("linked")).unwrap();
        let logs = w.ctx.home.join("Library/Logs");
        fs::create_dir_all(&logs).unwrap();
        symlink(&precious, logs.join("sneaky.log")).unwrap();
        let f = [
            finding("app", Method::Delete, &caches, &[caches.join("app")]),
            finding("linked", Method::Delete, &caches, &[caches.join("linked")]),
            finding(
                "through",
                Method::Delete,
                &caches,
                &[caches.join("linked/precious.txt")],
            ),
            finding(
                "trunc",
                Method::Truncate,
                &logs,
                std::slice::from_ref(&logs),
            ),
        ];
        let out = go(
            &w,
            &f,
            &["app", "linked", "through", "trunc"],
            &[],
            Mode::Real,
        );
        assert_eq!(out.items[0].state, State::Removed);
        assert_eq!(out.items[1].state, State::Refused);
        assert!(out.items[1].notes[0].contains("link"));
        assert_eq!(out.items[2].state, State::Refused);
        assert!(out.items[2].notes[0].contains("outside"));
        assert_eq!(fs::read(&precious).unwrap().len(), 1000);
        assert!(!caches.join("app").exists());
    }

    #[test]
    fn nothing_outside_the_sandbox_is_removed() {
        let w = world();
        let elsewhere = tempfile::tempdir().unwrap();
        let root = elsewhere.path().canonicalize().unwrap();
        write(&root.join("cache/blob"), 100_000);
        let f = [finding("x", Method::Delete, &root, &[root.join("cache")])];
        let out = go(&w, &f, &["x"], &[root.join("cache/blob")], Mode::Real);
        assert_eq!(out.items[0].state, State::Skipped);
        assert!(out.items[0].notes[0].contains("outside the test folder"));
        assert_eq!(out.items[1].state, State::Refused);
        assert!(root.join("cache/blob").exists());
        assert_eq!(out.freed + out.trashed, 0);
    }

    #[test]
    fn map_paths_go_to_the_trash_or_are_refused() {
        let w = world();
        let h = w.ctx.home.clone();
        write(&h.join("Downloads/old/a.bin"), 100_000);
        write(&h.join("Sites/proj/.git/HEAD"), 10);
        write(&h.join("Sites/proj/notes.txt"), 10);
        write(&h.join("Library/Application Support/App/data.db"), 10);
        let picks = [
            h.join("Downloads/old"),
            h.join("Downloads/old/a.bin"),
            h.join("Sites/proj/notes.txt"),
            h.join("Library/Application Support/App"),
            h.join("Documents"),
        ];
        let out = go(&w, &[], &[], &picks, Mode::Real);
        // The file inside the picked folder is not a second item.
        assert_eq!(out.items.len(), 4);
        let state = |needle: &str| {
            out.items
                .iter()
                .find(|i| i.paths[0].ends_with(needle))
                .unwrap()
                .state
        };
        assert_eq!(state("Downloads/old"), State::Removed);
        assert_eq!(state("notes.txt"), State::Refused);
        assert_eq!(state("App"), State::Refused);
        assert_eq!(state("Documents"), State::Refused);
        assert!(h.join(".Trash/old/a.bin").exists());
        assert!(h.join("Sites/proj/notes.txt").exists());
        assert!(out.trashed >= 100_000);
        assert_eq!(out.freed, 0);
    }

    #[test]
    fn an_open_app_is_skipped_and_named() {
        let mut w = world();
        w.env.running.insert("com.example.editor".into());
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("com.example.editor/blob"), 100_000);
        let mut f = finding(
            "c",
            Method::Delete,
            &caches,
            &[caches.join("com.example.editor")],
        );
        f.quit = vec!["com.example.editor".into()];
        f.app = Some("Editor".into());
        let plan = go(&w, std::slice::from_ref(&f), &["c"], &[], Mode::DryRun);
        assert_eq!(plan.items[0].state, State::Planned);
        assert!(plan.items[0].notes[0].contains("Editor is open"));
        let out = go(&w, &[f], &["c"], &[], Mode::Real);
        assert_eq!(out.items[0].state, State::Skipped);
        assert!(out.items[0].notes[0].contains("Quit Editor"));
        assert!(caches.join("com.example.editor/blob").exists());
    }

    #[test]
    fn tools_never_run_from_a_test_and_unknown_or_blocked_rules_are_refused() {
        let w = world();
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("Homebrew/x.tar.gz"), 100_000);
        let mut admin = finding("admin", Method::Delete, &caches, &[caches.join("Homebrew")]);
        admin.status = Status::NeedsAdmin;
        let f = [
            finding(
                "brew",
                Method::BrewCleanup,
                &caches,
                &[caches.join("Homebrew")],
            ),
            admin,
        ];
        let out = go(&w, &f, &["brew", "admin", "gone", "brew"], &[], Mode::Real);
        assert_eq!(out.items.len(), 3, "a repeated id is one item");
        assert_eq!(out.items[0].state, State::Skipped);
        assert_eq!(out.items[1].state, State::Refused);
        assert!(out.items[1].notes[0].contains("Needs admin"));
        assert_eq!(out.items[2].state, State::Refused);
        assert!(w.env.tools.borrow().is_empty());
        assert!(caches.join("Homebrew/x.tar.gz").exists());
    }

    #[test]
    fn a_protected_file_makes_the_result_partial_not_a_failure() {
        use std::os::unix::fs::PermissionsExt;
        let w = world();
        let caches = w.ctx.home.join("Library/Caches");
        write(&caches.join("app/free/blob"), 100_000);
        write(&caches.join("app/held/blob"), 100_000);
        fs::set_permissions(caches.join("app/held"), fs::Permissions::from_mode(0o555)).unwrap();
        let f = [finding("c", Method::Delete, &caches, &[caches.join("app")])];
        let out = go(&w, &f, &["c"], &[], Mode::Real);
        fs::set_permissions(caches.join("app/held"), fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(out.items[0].state, State::Partly);
        assert!(out.items[0].freed >= 100_000);
        assert!(out.items[0].notes.iter().any(|n| n.contains("protects")));
        assert!(caches.join("app/held/blob").exists());
    }

    #[test]
    fn the_rules_and_removal_work_end_to_end_on_a_fake_home() {
        let w = world();
        let h = w.ctx.home.clone();
        write(
            &h.join("Library/Caches/com.example.big/data"),
            30 * 1024 * 1024,
        );
        write(&h.join("Library/Logs/App/app.log"), 2 * 1024 * 1024);
        write(&h.join(".Trash/thrown.zip"), 2 * 1024 * 1024);
        write(&h.join("Documents/thesis.pdf"), 2 * 1024 * 1024);
        let scan = crate::scan::Scan::new(1, &h);
        scan.run();
        let findings = rules::evaluate(&w.ctx, Some(&scan));
        let ticked: Vec<&str> = findings
            .iter()
            .filter(|f| f.ticked_by_default())
            .map(|f| f.id.as_str())
            .collect();
        assert!(ticked.contains(&"cache:com.example.big") && ticked.contains(&"logs:user"));
        assert!(
            !ticked.contains(&"trash"),
            "the Trash is never ticked for the person"
        );
        let out = go(&w, &findings, &ticked, &[], Mode::Real);
        // Nothing a rule ticks is deleted for good: it all waits in the Trash.
        assert_eq!(out.freed, 0);
        assert!(out.trashed >= 32 * 1024 * 1024);
        assert!(out.items.iter().all(|i| !i.permanent), "{out:?}");
        assert!(!h.join("Library/Caches/com.example.big").exists());
        assert!(h.join(".Trash/com.example.big/data").exists());
        assert!(h.join("Library/Logs").is_dir());
        assert!(h.join(".Trash/App/app.log").exists());
        assert!(h.join(".Trash/thrown.zip").exists());
        assert!(h.join("Documents/thesis.pdf").exists());
        for p in &out.touched {
            scan.refresh(p);
        }
        assert_eq!(scan.root.size(), measure(&h).0);
    }
}
