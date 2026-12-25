//! Other programs the app runs. Each is found at a fixed place and called with an argument
//! list: never through a shell, never with a command built from text.

use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn first_existing(candidates: &[&str]) -> Option<PathBuf> {
    candidates.iter().map(PathBuf::from).find(|p| p.is_file())
}

pub fn brew() -> Option<PathBuf> {
    first_existing(&["/opt/homebrew/bin/brew", "/usr/local/bin/brew"])
}

pub fn brew_prefix() -> Option<PathBuf> {
    brew()?.parent()?.parent().map(Path::to_path_buf)
}

/// A real git, not the `/usr/bin` stub that asks to install developer tools.
pub fn git() -> Option<PathBuf> {
    first_existing(&[
        "/opt/homebrew/bin/git",
        "/usr/local/bin/git",
        "/Library/Developer/CommandLineTools/usr/bin/git",
        "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
    ])
}

pub fn gh() -> Option<PathBuf> {
    first_existing(&["/opt/homebrew/bin/gh", "/usr/local/bin/gh"])
}

pub fn simctl() -> Option<PathBuf> {
    first_existing(&["/Applications/Xcode.app/Contents/Developer/usr/bin/simctl"])
}

pub fn docker() -> Option<PathBuf> {
    first_existing(&[
        "/usr/local/bin/docker",
        "/opt/homebrew/bin/docker",
        "/Applications/Docker.app/Contents/Resources/bin/docker",
    ])
}

pub fn mysql() -> Option<PathBuf> {
    first_existing(&["/opt/homebrew/bin/mysql", "/usr/local/bin/mysql"])
}

pub struct Ran {
    pub ok: bool,
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Run `bin` with `args`, wait at most `timeout`. Interactive prompts are turned off.
pub fn run(
    bin: &Path,
    args: &[&str],
    cwd: Option<&Path>,
    env: &[(&str, &str)],
    timeout: Duration,
) -> Result<Ran, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("HOMEBREW_NO_ANALYTICS", "1");
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().map_err(|e| format!("could not start: {e}"))?;
    let mut out = child.stdout.take();
    let mut err = child.stderr.take();
    let read_out = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(o) = out.as_mut() {
            let _ = o.read_to_string(&mut s);
        }
        s
    });
    let read_err = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if start.elapsed() > timeout => {
                // Our own child, started a moment ago: stopping it is not killing an app.
                let _ = child.kill();
                let _ = child.wait();
                return Err("took too long".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => return Err(e.to_string()),
        }
    };
    Ok(Ran {
        ok: status.success(),
        code: status.code(),
        stdout: read_out.join().unwrap_or_default(),
        stderr: read_err.join().unwrap_or_default(),
    })
}

/// Bundle ids and names of the apps running now, from `lsappinfo`.
pub fn running_apps() -> HashSet<String> {
    let mut set = HashSet::new();
    let Ok(ran) = run(
        Path::new("/usr/bin/lsappinfo"),
        &["list"],
        None,
        &[],
        Duration::from_secs(5),
    ) else {
        return set;
    };
    for line in ran.stdout.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("bundleID=\"")
            && let Some(id) = rest.strip_suffix('"')
        {
            set.insert(id.to_string());
        }
    }
    set
}

pub fn open(path: &Path) -> Result<(), String> {
    spawn_open(&[path.as_os_str()])
}

pub fn reveal(path: &Path) -> Result<(), String> {
    spawn_open(&["-R".as_ref(), path.as_os_str()])
}

pub fn open_full_disk_access() -> Result<(), String> {
    spawn_open(&[
        "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles".as_ref(),
    ])
}

fn spawn_open(args: &[&std::ffi::OsStr]) -> Result<(), String> {
    Command::new("/usr/bin/open")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn quick_look(path: &Path) -> Result<(), String> {
    Command::new("/usr/bin/qlmanage")
        .arg("-p")
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
