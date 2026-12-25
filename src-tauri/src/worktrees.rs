//! Git worktrees found by the scan. Inspection only: every git call here reads, and the app
//! never fetches, pushes or removes a worktree.

use crate::scan::Scan;
use crate::tools;
use rayon::prelude::*;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Serialize, Clone, Debug, Default)]
pub struct Pr {
    pub number: u64,
    pub state: String,
    pub title: String,
    pub url: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Worktree {
    pub path: String,
    /// The checkout the others hang off.
    pub main: bool,
    pub branch: Option<String>,
    pub head: String,
    pub size: Option<u64>,
    pub commit_time: Option<i64>,
    pub commit_subject: Option<String>,
    /// Whether the branch is already in the default branch. None when git could not tell.
    pub merged: Option<bool>,
    pub locked: bool,
    /// Git says the folder is gone and the entry can be pruned.
    pub missing: bool,
    pub pr: Option<Pr>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Repo {
    pub path: String,
    pub name: String,
    pub default_branch: Option<String>,
    pub worktrees: Vec<Worktree>,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Report {
    pub repos: Vec<Repo>,
    pub git: bool,
    /// Why the GitHub check did not run, when it was asked for.
    pub gh_note: Option<String>,
}

const QUICK: Duration = Duration::from_secs(8);

/// Read-only git, with the settings that could run a repository's own programs turned off.
fn git(bin: &Path, repo: &Path, args: &[&str]) -> Option<String> {
    let mut full = vec![
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "--no-pager",
    ];
    full.extend_from_slice(args);
    let ran = tools::run(bin, &full, Some(repo), &[], QUICK).ok()?;
    ran.ok.then_some(ran.stdout)
}

fn is_sha(s: &str) -> bool {
    s.len() >= 7 && s.len() <= 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// Parse `git worktree list --porcelain`.
pub fn parse_porcelain(text: &str) -> Vec<Worktree> {
    let mut out = Vec::new();
    let mut cur: Option<Worktree> = None;
    for line in text.lines() {
        if let Some(path) = line.strip_prefix("worktree ") {
            out.extend(cur.take());
            cur = Some(Worktree {
                path: path.to_string(),
                ..Default::default()
            });
        } else if let Some(wt) = cur.as_mut() {
            if let Some(head) = line.strip_prefix("HEAD ") {
                wt.head = head.to_string();
            } else if let Some(branch) = line.strip_prefix("branch ") {
                wt.branch = Some(branch.trim_start_matches("refs/heads/").to_string());
            } else if line.starts_with("locked") {
                wt.locked = true;
            } else if line.starts_with("prunable") {
                wt.missing = true;
            }
        }
    }
    out.extend(cur);
    if let Some(first) = out.first_mut() {
        first.main = true;
    }
    out
}

fn default_branch(bin: &Path, repo: &Path) -> Option<String> {
    if let Some(out) = git(
        bin,
        repo,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    ) {
        let name = out.trim();
        if !name.is_empty() {
            return Some(name.to_string());
        }
    }
    ["main", "master", "develop"]
        .into_iter()
        .find(|b| {
            let r = format!("refs/heads/{b}");
            git(bin, repo, &["rev-parse", "--verify", "--quiet", &r]).is_some()
        })
        .map(str::to_string)
}

fn inspect(bin: &Path, gh: Option<&Path>, scan: &Scan, repo: &Path) -> Option<Repo> {
    let listed = git(bin, repo, &["worktree", "list", "--porcelain"])?;
    let mut worktrees = parse_porcelain(&listed);
    if worktrees.len() < 2 {
        return None;
    }
    let default = default_branch(bin, repo);
    for wt in &mut worktrees {
        let path = PathBuf::from(&wt.path);
        wt.size = scan.size_of(&path).map(|(s, _)| s);
        if !is_sha(&wt.head) {
            continue;
        }
        if let Some(out) = git(bin, repo, &["log", "-1", "--format=%ct%x09%s", &wt.head])
            && let Some((time, subject)) = out.trim().split_once('\t')
        {
            wt.commit_time = time.parse().ok();
            wt.commit_subject = Some(subject.to_string());
        }
        if let Some(default) = default.as_deref().filter(|_| !wt.main) {
            let args = ["merge-base", "--is-ancestor", &wt.head, default];
            let full = [
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.hooksPath=/dev/null",
                args[0],
                args[1],
                args[2],
                args[3],
            ];
            wt.merged = match tools::run(bin, &full, Some(repo), &[], QUICK) {
                Ok(ran) if ran.code == Some(0) => Some(true),
                Ok(ran) if ran.code == Some(1) => Some(false),
                _ => None,
            };
        }
        if let (Some(gh), Some(branch)) = (gh, wt.branch.as_deref())
            && !wt.main
            && !branch.starts_with('-')
        {
            wt.pr = pull_request(gh, repo, branch);
        }
    }
    let size = worktrees.iter().filter_map(|w| w.size).sum();
    Some(Repo {
        path: repo.to_string_lossy().into_owned(),
        name: repo
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        default_branch: default,
        worktrees,
        size,
    })
}

/// Ask the person's own `gh` for the newest pull request from a branch.
fn pull_request(gh: &Path, repo: &Path, branch: &str) -> Option<Pr> {
    let args = [
        "pr",
        "list",
        "--head",
        branch,
        "--state",
        "all",
        "--limit",
        "1",
        "--json",
        "number,state,title,url",
    ];
    let ran = tools::run(gh, &args, Some(repo), &[], Duration::from_secs(15)).ok()?;
    let list: Vec<serde_json::Value> = serde_json::from_str(ran.stdout.trim()).ok()?;
    let pr = list.first()?;
    Some(Pr {
        number: pr.get("number")?.as_u64()?,
        state: pr.get("state")?.as_str()?.to_lowercase(),
        title: pr.get("title")?.as_str()?.to_string(),
        url: pr.get("url")?.as_str()?.to_string(),
    })
}

pub fn report(scan: &Scan, with_gh: bool) -> Report {
    let Some(bin) = tools::git() else {
        return Report::default();
    };
    let gh = if with_gh { tools::gh() } else { None };
    let gh_note = (with_gh && gh.is_none())
        .then(|| "GitHub's gh tool is not installed, so pull requests are not shown.".to_string());
    let candidates: Vec<PathBuf> = scan
        .repos
        .lock()
        .map(|v| v.clone())
        .unwrap_or_default()
        .into_iter()
        // Only a main checkout that has handed out worktrees is worth asking git about.
        .filter(|p| {
            std::fs::read_dir(p.join(".git/worktrees")).is_ok_and(|mut rd| rd.next().is_some())
        })
        .collect();
    let mut repos: Vec<Repo> = candidates
        .par_iter()
        .filter_map(|repo| inspect(&bin, gh.as_deref(), scan, repo))
        .collect();
    repos.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
    Report {
        repos,
        git: true,
        gh_note,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn porcelain_output_is_read() {
        let text = "worktree /r/app\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n\n\
                    worktree /r/app-fix\nHEAD 2222222222222222222222222222222222222222\nbranch refs/heads/fix/login\nlocked\n\n\
                    worktree /r/app-old\nHEAD 3333333333333333333333333333333333333333\ndetached\nprunable gitdir file points to non-existent location\n";
        let w = parse_porcelain(text);
        assert_eq!(w.len(), 3);
        assert!(w[0].main && !w[1].main);
        assert_eq!(w[1].branch.as_deref(), Some("fix/login"));
        assert!(w[1].locked && w[2].missing && w[2].branch.is_none());
    }

    /// Builds a small repository with one merged and one unmerged worktree in a temp folder.
    #[test]
    fn worktrees_report_branch_commit_and_merged_state() {
        let Some(bin) = tools::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let repo = root.join("app");
        fs::create_dir_all(&repo).unwrap();
        let g = |dir: &Path, args: &[&str]| {
            let mut full = vec![
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@example.com",
                "-c",
                "commit.gpgsign=false",
            ];
            full.extend_from_slice(args);
            let ran = tools::run(&bin, &full, Some(dir), &[], QUICK).unwrap();
            assert!(ran.ok, "git {args:?}: {}", ran.stderr);
        };
        g(&repo, &["init", "-q", "-b", "main"]);
        fs::write(repo.join("a.txt"), "one").unwrap();
        g(&repo, &["add", "."]);
        g(&repo, &["commit", "-q", "-m", "first"]);
        g(
            &repo,
            &["worktree", "add", "-q", "-b", "done", "../app-done"],
        );
        g(&repo, &["worktree", "add", "-q", "-b", "wip", "../app-wip"]);
        fs::write(root.join("app-wip/b.txt"), "two").unwrap();
        g(&root.join("app-wip"), &["add", "."]);
        g(
            &root.join("app-wip"),
            &["commit", "-q", "-m", "work in progress"],
        );

        let scan = Scan::new(1, &root);
        scan.run();
        let report = report(&scan, false);
        assert_eq!(
            report.repos.len(),
            1,
            "linked worktrees are not repos of their own"
        );
        let r = &report.repos[0];
        assert_eq!(r.default_branch.as_deref(), Some("main"));
        let by = |b: &str| {
            r.worktrees
                .iter()
                .find(|w| w.branch.as_deref() == Some(b))
                .unwrap()
        };
        assert_eq!(by("done").merged, Some(true));
        assert_eq!(by("wip").merged, Some(false));
        assert_eq!(
            by("wip").commit_subject.as_deref(),
            Some("work in progress")
        );
        assert!(by("wip").size.unwrap() > 0);
        assert!(by("main").main && by("main").merged.is_none());
        // Nothing was changed by looking.
        assert!(root.join("app-wip/b.txt").exists() && root.join("app-done").exists());
    }
}
