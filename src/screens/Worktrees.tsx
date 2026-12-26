import { useEffect, useState } from "react";
import { api, type Worktree, type WorktreeReport } from "../lib/api";
import { ago, tilde } from "../lib/format";
import { useApp } from "../lib/store";
import { Amount, Empty, Icon, Switch } from "../ui/bits";
import { Screen } from "./Clean";

function Merged({ w }: { w: Worktree }) {
  if (w.pr) {
    const state = w.pr.state.toLowerCase();
    return (
      <span className={`pill ${state === "merged" ? "merged" : state === "open" ? "open" : "plain"}`} title={w.pr.title}>
        PR #{w.pr.number} {state}
      </span>
    );
  }
  if (w.main) return <span className="pill plain">Main checkout</span>;
  if (w.missing) return <span className="pill open">Folder is gone</span>;
  if (w.merged === true) return <span className="pill merged">Merged</span>;
  if (w.merged === false) return <span className="pill open">Not merged</span>;
  return <span className="pill plain">Unknown</span>;
}

function Body() {
  const progress = useApp((s) => s.progress);
  const home = useApp((s) => s.boot?.home ?? "");
  const gh = useApp((s) => s.settings.gh_check);
  const [report, setReport] = useState<WorktreeReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const done = !!progress?.done && !progress.cancelled;
  const scanId = progress?.id;

  useEffect(() => {
    if (!done) return;
    let stale = false;
    setReport(null);
    setFailed(null);
    api
      .worktrees()
      .then((r) => !stale && setReport(r))
      .catch((e) => !stale && setFailed(String(e)));
    return () => {
      stale = true;
    };
  }, [done, scanId, gh]);

  const app = useApp.getState();
  if (!progress) {
    return (
      <Empty icon="branch" title="Nothing scanned yet">
        <p>Git worktrees are found during a scan.</p>
        <button className="btn primary" onClick={() => void app.scan("home")}>
          Scan home folder
        </button>
      </Empty>
    );
  }
  if (!done) {
    return (
      <Empty icon="branch" title={progress.cancelled ? "Scan stopped" : "Scanning…"}>
        <p>{progress.cancelled ? "Worktrees are listed after a finished scan." : "Worktrees are listed when the scan finishes."}</p>
        {progress.cancelled && (
          <button className="btn primary" onClick={() => void app.scan()}>
            Scan again
          </button>
        )}
      </Empty>
    );
  }
  if (failed) {
    return (
      <Empty icon="warn" title="Could not read the worktrees">
        <p>{failed}</p>
      </Empty>
    );
  }
  if (!report) return <Empty icon="branch" title="Asking git…" />;
  if (!report.git) {
    return (
      <Empty icon="branch" title="git is not installed">
        <p>Install the Xcode Command Line Tools or Homebrew git to see worktrees.</p>
      </Empty>
    );
  }
  const repos = report.repos.filter((r) => r.worktrees.length > 1);

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
            <p className="muted">
              Extra checkouts of the same repository. This screen only looks: it never fetches, pushes or removes. To
              remove one, run <code className="selectable">git worktree remove</code> in the repository.
            </p>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 9 }} title="Asks GitHub through the gh tool for the pull request of each branch. Off unless you turn it on.">
            Check pull requests with gh
            <Switch on={gh} onChange={(on) => void app.saveSettings({ gh_check: on })} label="Check pull requests with gh" />
          </label>
        </div>
        {report.gh_note && (
          <div className="notice">
            <Icon name="warn" />
            <p>{report.gh_note}</p>
          </div>
        )}
        {repos.length === 0 ? (
          <Empty icon="branch" title="No extra worktrees">
            <p>
              {report.repos.length === 0
                ? "No git repositories were found in what was scanned."
                : `${report.repos.length} ${report.repos.length === 1 ? "repository" : "repositories"} found, none with a second worktree.`}
            </p>
          </Empty>
        ) : (
          repos.map((repo) => (
            <section className="repo" key={repo.path}>
              <header>
                <h3>{repo.name}</h3>
                <span>{tilde(repo.path, home)}</span>
                <Amount bytes={repo.size} />
              </header>
              <div className="rows">
                {repo.worktrees.map((w) => (
                  <div className="wt" key={w.path}>
                    <div className="wt-branch">
                      <b>{w.branch ?? `detached at ${w.head.slice(0, 7)}`}</b>
                      <small>{tilde(w.path, home)}</small>
                    </div>
                    <div className="wt-commit" title={w.commit_subject ?? ""}>
                      {w.commit_time ? `${ago(w.commit_time)} · ` : ""}
                      {w.commit_subject ?? "No commit"}
                    </div>
                    <Merged w={w} />
                    {w.size == null ? <span className="muted" style={{ justifySelf: "end" }}>–</span> : <Amount bytes={w.size} />}
                    <button className="ghost square" title="Show on map" aria-label={`Show ${w.branch ?? "worktree"} on map`} disabled={w.missing || !w.path.startsWith(progress.root)} onClick={() => app.openMap(w.path)}>
                      <Icon name="map" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

export function Worktrees() {
  return (
    <Screen title="Git worktrees">
      <Body />
    </Screen>
  );
}
