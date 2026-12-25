//! What may be removed, checked on the real path right before it happens.

use std::fs;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};

/// Where the app is working. Tests and debug runs point `home` at a temp folder and set
/// `sandbox` to it; then nothing outside that folder can be removed.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub home: PathBuf,
    pub uid: u32,
    pub now: i64,
    pub sandbox: Option<PathBuf>,
}

impl Ctx {
    /// The person's own home, or the folder named by `MACCLEANER_HOME` as a sandbox.
    pub fn from_env() -> Ctx {
        if let Some(fake) = std::env::var_os("MACCLEANER_HOME")
            && let Ok(home) = fs::canonicalize(&fake)
        {
            return Ctx::sandboxed(&home);
        }
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .and_then(|h| fs::canonicalize(h).ok())
            .unwrap_or_else(|| PathBuf::from("/var/empty"));
        Ctx {
            home,
            uid: unsafe { libc::getuid() },
            now: now(),
            sandbox: None,
        }
    }

    pub fn sandboxed(home: &Path) -> Ctx {
        let home = fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
        Ctx {
            sandbox: Some(home.clone()),
            home,
            uid: unsafe { libc::getuid() },
            now: now(),
        }
    }

    /// Whether this run is allowed to remove `real` for real.
    /// A debug build may do so only inside its sandbox.
    pub fn may_remove(&self, real: &Path) -> Result<(), String> {
        match &self.sandbox {
            Some(root) if real.starts_with(root) && real != root => Ok(()),
            Some(_) => Err("outside the test folder".into()),
            None if cfg!(debug_assertions) => Err(
                "this is a development build: it shows what would be removed, and removes nothing"
                    .into(),
            ),
            None => Ok(()),
        }
    }

    /// Tools that change things (brew, docker, mysql, simctl) run only in a release build
    /// working on the real home folder.
    pub fn may_run_tools(&self) -> bool {
        self.sandbox.is_none() && !cfg!(debug_assertions)
    }
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

const STANDARD_HOME: [&str; 10] = [
    "Desktop",
    "Documents",
    "Downloads",
    "Movies",
    "Music",
    "Pictures",
    "Public",
    "Library",
    "Applications",
    "Sites",
];

const PRIVATE_LIBRARY: [&str; 12] = [
    "Keychains",
    "Mail",
    "Messages",
    "Mobile Documents",
    "CloudStorage",
    "Photos",
    "Accounts",
    "Calendars",
    "Contacts",
    "Safari",
    "Cookies",
    "Passes",
];

/// Places nothing may ever remove, rule or not. `real` must be a resolved path.
pub fn never_touch(ctx: &Ctx, real: &Path) -> Option<&'static str> {
    for sys in ["/System", "/usr", "/bin", "/sbin"] {
        // Homebrew on Intel lives in /usr/local, which is not Apple's.
        if real.starts_with(sys) && !real.starts_with("/usr/local") {
            return Some("part of macOS");
        }
    }
    if real == ctx.home || ctx.home.starts_with(real) {
        return Some("your home folder or above it");
    }
    if let Ok(rel) = real.strip_prefix(&ctx.home) {
        let comps: Vec<&str> = rel
            .components()
            .filter_map(|c| c.as_os_str().to_str())
            .collect();
        if comps.len() == 1 && STANDARD_HOME.contains(&comps[0]) {
            return Some("a standard home folder");
        }
        if comps.first() == Some(&"Library") {
            if comps.len() == 2 {
                return Some("a Library folder macOS expects to exist");
            }
            if PRIVATE_LIBRARY.contains(&comps[1]) {
                return Some("personal data (mail, messages, keychains, iCloud)");
            }
        }
    }
    for comp in real.components().filter_map(|c| c.as_os_str().to_str()) {
        if comp == ".ssh" || comp == ".gnupg" {
            return Some("keys");
        }
        if comp.ends_with(".app") {
            return Some("an app");
        }
        if comp.ends_with(".photoslibrary") {
            return Some("a Photos library");
        }
    }
    if is_env_file(real) {
        return Some("a .env file");
    }
    None
}

fn is_env_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n == ".env" || n.starts_with(".env."))
}

/// Resolve `path` and confirm it is a real entry under `root`, not a link, not protected.
/// `allow_root` lets a rule that empties a folder name the folder itself.
pub fn check_rule_path(
    ctx: &Ctx,
    path: &Path,
    root: &Path,
    allow_root: bool,
) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "already gone".to_string())?;
    if meta.file_type().is_symlink() {
        return Err("a link to somewhere else; links are never followed".into());
    }
    let real = fs::canonicalize(path).map_err(|_| "could not resolve the real path".to_string())?;
    let real_root =
        fs::canonicalize(root).map_err(|_| "the rule's folder is missing".to_string())?;
    if !real.starts_with(&real_root) {
        return Err("resolves outside the folder this rule may clear".into());
    }
    if real == real_root && !allow_root {
        return Err("the rule's own folder is kept".into());
    }
    // A rule that empties a folder names the folder itself (`~/Library/Caches`); what it
    // removes are the entries inside, and each of those is checked on its own.
    if real != real_root
        && let Some(why) = never_touch(ctx, &real)
    {
        return Err(format!("protected: {why}"));
    }
    Ok(real)
}

/// Whether a person may move `path` to the Trash from the map.
pub fn check_manual(ctx: &Ctx, path: &Path) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(path).map_err(|_| "no longer there".to_string())?;
    if meta.file_type().is_symlink() {
        return Err("a link to somewhere else; links are never followed".into());
    }
    let real = fs::canonicalize(path).map_err(|_| "could not resolve the real path".to_string())?;
    let rel = real
        .strip_prefix(&ctx.home)
        .map_err(|_| "outside your home folder".to_string())?;
    if let Some(why) = never_touch(ctx, &real) {
        return Err(format!("protected: {why}"));
    }
    let comps: Vec<&str> = rel
        .components()
        .filter_map(|c| c.as_os_str().to_str())
        .collect();
    if comps.iter().any(|c| c.starts_with('.')) {
        return Err("hidden; only a rule on the Clean screen may remove it".into());
    }
    if comps.first() == Some(&"Library") {
        return Err("inside Library; use the Clean screen for what is safe there".into());
    }
    if comps.first() == Some(&"Public") {
        return Err("shared with other people".into());
    }
    if meta.uid() != ctx.uid {
        return Err("belongs to another user".into());
    }
    let mut up = real.parent();
    while let Some(dir) = up {
        if !dir.starts_with(&ctx.home) {
            break;
        }
        if dir.join(".git").exists() {
            return Err("part of a git checkout".into());
        }
        up = dir.parent();
    }
    if meta.is_dir() {
        inspect_inside(ctx, &real, meta.dev())?;
    }
    Ok(real)
}

/// Look through a folder before it goes to the Trash.
fn inspect_inside(ctx: &Ctx, dir: &Path, dev: u64) -> Result<(), String> {
    let rd = fs::read_dir(dir).map_err(|_| {
        format!(
            "could not read everything inside ({})",
            dir.file_name().unwrap_or_default().to_string_lossy()
        )
    })?;
    for entry in rd.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == ".git" {
            return Err("holds a git checkout".into());
        }
        if name == ".env" || name.starts_with(".env.") {
            return Err("holds a .env file".into());
        }
        if name == ".ssh" || name == ".gnupg" {
            return Err("holds keys".into());
        }
        if name.ends_with(".app") {
            return Err("holds an app".into());
        }
        if name.ends_with(".photoslibrary") {
            return Err("holds a Photos library".into());
        }
        let Ok(md) = entry.metadata() else { continue };
        if md.uid() != ctx.uid {
            return Err("holds files that belong to another user".into());
        }
        if md.is_dir() && md.dev() == dev {
            inspect_inside(ctx, &entry.path(), dev)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn home() -> (tempfile::TempDir, Ctx) {
        let tmp = tempfile::tempdir().unwrap();
        let ctx = Ctx::sandboxed(tmp.path());
        (tmp, ctx)
    }

    fn touch(p: &Path) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"x").unwrap();
    }

    #[test]
    fn system_and_private_places_are_never_touched() {
        let (_t, ctx) = home();
        let h = &ctx.home;
        for p in [
            PathBuf::from("/System/Library/Caches"),
            PathBuf::from("/usr/bin/git"),
            h.clone(),
            h.join("Documents"),
            h.join("Library/Caches"),
            h.join("Library/Keychains/login.keychain-db"),
            h.join("Library/Mail/V10"),
            h.join("Library/Messages/chat.db"),
            h.join("Library/Mobile Documents/x"),
            h.join("Pictures/Photos Library.photoslibrary/database"),
            h.join(".ssh/id_ed25519"),
            h.join(".gnupg"),
            h.join("Sites/app/.env"),
            h.join("Sites/app/.env.local"),
            h.join("Applications/Thing.app/Contents"),
        ] {
            assert!(never_touch(&ctx, &p).is_some(), "{}", p.display());
        }
        assert!(never_touch(&ctx, &h.join("Library/Caches/com.example")).is_none());
        assert!(never_touch(&ctx, &h.join("Downloads/old.dmg")).is_none());
    }

    #[test]
    fn rule_paths_must_resolve_inside_their_root() {
        let (_t, ctx) = home();
        let root = ctx.home.join("Library/Caches");
        touch(&root.join("app/data"));
        let outside = tempfile::tempdir().unwrap();
        touch(&outside.path().join("precious"));
        symlink(outside.path(), root.join("escape")).unwrap();

        assert!(check_rule_path(&ctx, &root.join("app"), &root, false).is_ok());
        let err = check_rule_path(&ctx, &root.join("escape"), &root, false).unwrap_err();
        assert!(err.contains("link"), "{err}");
        // A path reached through a link resolves outside the root.
        let err = check_rule_path(&ctx, &root.join("escape/precious"), &root, false).unwrap_err();
        assert!(err.contains("outside"), "{err}");
        assert!(check_rule_path(&ctx, &root, &root, false).is_err());
        assert!(check_rule_path(&ctx, &root, &root, true).is_ok());
        assert_eq!(
            check_rule_path(&ctx, &root.join("nope"), &root, false).unwrap_err(),
            "already gone"
        );
    }

    #[test]
    fn manual_removal_is_narrow() {
        let (_t, ctx) = home();
        let h = ctx.home.clone();
        touch(&h.join("Downloads/old.dmg"));
        touch(&h.join("Downloads/folder/a.bin"));
        touch(&h.join(".config/tool/state"));
        touch(&h.join("Library/Application Support/App/db.sqlite"));
        touch(&h.join("Sites/proj/.git/HEAD"));
        touch(&h.join("Sites/proj/src/main.rs"));
        touch(&h.join("Movies/shoot/.env"));
        touch(&h.join("Movies/shoot/take.mov"));
        touch(&h.join("Public/drop.txt"));

        assert!(check_manual(&ctx, &h.join("Downloads/old.dmg")).is_ok());
        assert!(check_manual(&ctx, &h.join("Downloads/folder")).is_ok());
        let no = |p: &str, needle: &str| {
            let err = check_manual(&ctx, &h.join(p)).unwrap_err();
            assert!(err.contains(needle), "{p}: {err}");
        };
        no("Downloads", "standard home folder");
        no(".config/tool", "hidden");
        no("Library/Application Support/App", "Library");
        no("Sites/proj/src/main.rs", "git checkout");
        no("Sites/proj", "git checkout");
        no("Movies/shoot", ".env");
        no("Public/drop.txt", "shared");
        assert!(check_manual(&ctx, Path::new("/Applications")).is_err());
    }

    #[test]
    fn debug_and_test_runs_remove_only_inside_the_sandbox() {
        let (_t, ctx) = home();
        assert!(ctx.may_remove(&ctx.home.join("Downloads/x")).is_ok());
        assert!(
            ctx.may_remove(Path::new("/Users/someone/Downloads/x"))
                .is_err()
        );
        assert!(ctx.may_remove(&ctx.home).is_err());
        assert!(!ctx.may_run_tools());
        let real = Ctx {
            sandbox: None,
            ..ctx.clone()
        };
        // Tests are debug builds: without a sandbox nothing is removable.
        assert!(real.may_remove(&ctx.home.join("Downloads/x")).is_err());
    }
}
