import { api, type Finding, type Group } from "../lib/api";
import { ago, count, duration, parent, tilde } from "../lib/format";
import { useApp } from "../lib/store";
import { Amount, Check, Empty, Icon, RiskMark } from "../ui/bits";

const GROUPS: { id: Group; name: string }[] = [
  { id: "app_caches", name: "App caches" },
  { id: "browsers", name: "Browser caches" },
  { id: "logs", name: "Logs" },
  { id: "xcode", name: "Xcode" },
  { id: "build", name: "Build output" },
  { id: "packages", name: "Package caches" },
  { id: "models", name: "Local AI models" },
  { id: "docker", name: "Docker" },
  { id: "debug", name: "Debug data" },
  { id: "trash", name: "Trash" },
  { id: "downloads", name: "Large old downloads" },
  { id: "backups", name: "iOS backups" },
  { id: "admin", name: "Needs admin" },
];

/** Why macOS keeps some folders closed, and the one place to open them. */
export function AccessNotice({ count: n }: { count: number }) {
  if (n === 0) return null;
  return (
    <div className="notice">
      <Icon name="lock" />
      <p>
        <b>
          {n} {n === 1 ? "folder" : "folders"} could not be read.
        </b>{" "}
        macOS keeps Mail, Messages, Safari and a few others closed to apps until you allow Full Disk Access. They are
        shown as “No access”, not counted as empty.
      </p>
      <button className="btn" onClick={() => void api.fullDiskAccess()}>
        Open Settings
      </button>
    </div>
  );
}

function Row({ f, plain }: { f: Finding; plain: boolean }) {
  const ticked = useApp((s) => s.ticked.includes(f.id));
  const home = useApp((s) => s.boot?.home ?? "");
  const inUse = useApp((s) => s.findings?.in_use.includes(f.id) ?? false);
  const ready = f.status.state === "ready";
  const onMap = f.paths.length > 0 && f.paths[0].startsWith(home);
  return (
    <div className={`row ${ready ? "" : "off"}`}>
      <Check checked={ready && ticked} disabled={!ready} label={`Remove ${f.title}`} onChange={(on) => useApp.getState().tick(f.id, on)} />
      <div className="row-main">
        <div className="row-title">
          <span>{f.title}</span>
          {onMap && (
            <button
              className="link"
              onClick={() => useApp.getState().openMap(parent(f.paths[0]), { path: f.paths[0], size: f.paths.length === 1 ? f.size : 0 })}
            >
              Show on map
            </button>
          )}
        </div>
        {plain ? (
          <div className="row-what">
            {f.paths.length > 0 ? tilde(f.paths[0], home) : ""}
            {f.paths.length > 1 ? ` and ${f.paths.length - 1} more` : ""}
          </div>
        ) : (
          <div className="row-what">
            {f.what} <em>{f.after}</em>
          </div>
        )}
        {f.status.state === "no_access" && (
          <div className="row-note">
            No access, so not removed.
            <button className="link" onClick={() => void api.fullDiskAccess()}>
              Allow Full Disk Access
            </button>
          </div>
        )}
        {f.status.state === "needs_admin" && <div className="row-note">Needs admin, not removed.</div>}
        {f.status.state === "unavailable" && <div className="row-note">{f.status.why}</div>}
        {ready && inUse && <div className="row-note">{f.app ?? f.title} is open. Quit it first, or this one is skipped.</div>}
      </div>
      <RiskMark risk={f.risk} />
      <Amount bytes={f.size} approx={f.at_least} />
    </div>
  );
}

function Scanning() {
  const p = useApp((s) => s.progress)!;
  const home = useApp((s) => s.boot?.home ?? "");
  return (
    <div className="clean-inner">
      <div className="scan-card" role="status" aria-live="off">
        <header>
          <div>
            <label>Measured so far</label>
            <Amount bytes={p.bytes} className="xl" />
          </div>
          <button className="btn" onClick={() => useApp.getState().cancel()}>
            <Icon name="stop" size={12} /> Stop
          </button>
        </header>
        <div className="progress-line" />
        <div className="scan-path">
          <bdi>
            {count(p.files)} files · {tilde(p.current || p.root, home)}
          </bdi>
        </div>
      </div>
      <p className="muted" style={{ textAlign: "center" }}>
        Reading sizes only. Nothing is changed and nothing leaves this Mac.{" "}
        <button className="link" onClick={() => useApp.getState().go("map")}>
          Watch the map fill in
        </button>
      </p>
    </div>
  );
}

export function Clean() {
  const boot = useApp((s) => s.boot)!;
  const progress = useApp((s) => s.progress);
  const data = useApp((s) => s.findings);
  const ticked = useApp((s) => s.ticked);
  const failed = useApp((s) => s.failed);
  const app = useApp.getState();

  if (failed) {
    return (
      <Empty icon="warn" title="The scan did not finish">
        <p>{failed}</p>
        <button className="btn primary" onClick={() => void app.scan("home")}>
          Try again
        </button>
      </Empty>
    );
  }
  if (!progress) {
    const last = boot.status.summary.scan_time;
    return (
      <Empty icon="sparkle" title="See what can go">
        <p>
          Mac Cleaner measures your home folder and lists what is safe to remove: caches, logs, old build output.
          Nothing is removed until you review it and press the button.
        </p>
        <button className="btn primary large" onClick={() => void app.scan("home")}>
          Scan home folder
        </button>
        <p style={{ fontSize: 12 }}>
          {last > 0 ? `Last scan ${ago(last)}. ` : ""}macOS may ask for access to Documents, Desktop and Downloads.
        </p>
      </Empty>
    );
  }
  if (!progress.done) return <div className="clean"><Scanning /></div>;
  if (progress.cancelled) {
    return (
      <Empty icon="stop" title="Scan stopped">
        <p>Nothing was changed. Cleaning needs a finished scan.</p>
        <button className="btn primary" onClick={() => void app.scan()}>
          Scan again
        </button>
      </Empty>
    );
  }
  if (!data) return <div className="clean" />;

  const list = data.findings;
  const ready = list.filter((f) => f.status.state === "ready");
  const chosen = ready.filter((f) => ticked.includes(f.id));
  const total = chosen.reduce((sum, f) => sum + f.size, 0);
  const blocked = progress.no_access;

  if (list.length === 0) {
    return (
      <div className="clean">
        <div className="clean-inner">
          <Empty icon="check" title="Nothing to clean">
            <p>No caches, logs or build output worth removing. The map shows where the rest of the space went.</p>
            <button className="btn" onClick={() => app.go("map")}>
              Open the map
            </button>
          </Empty>
          <AccessNotice count={blocked} />
        </div>
      </div>
    );
  }

  return (
    <div className="clean">
      <div className="clean-inner">
        <section className="hero">
          <div className="hero-text">
            <Amount bytes={total} className="xl" />
            <p>
              {chosen.length === 0 ? (
                "Nothing ticked. Tick what you want to remove."
              ) : (
                <>
                  ticked in <b>{chosen.length}</b> of {ready.length} places. Only safe ones are ticked for you.
                </>
              )}
            </p>
          </div>
          <div className="hero-side">
            <button
              className="btn primary large"
              disabled={chosen.length === 0}
              onClick={() => app.startReview({ rules: chosen.map((f) => f.id), manual: [] })}
            >
              Free <Amount bytes={total} />
            </button>
            <small>
              You review the list first · scanned in {duration(progress.elapsed_ms)}{" "}
              <button className="link" onClick={() => void app.scan()}>
                Rescan
              </button>
            </small>
          </div>
        </section>

        <AccessNotice count={blocked} />

        {GROUPS.map((g) => {
          const rows = list.filter((f) => f.group === g.id);
          if (rows.length === 0) return null;
          const sum = rows.reduce((n, f) => n + f.size, 0);
          // When every row says the same thing, say it once for the group.
          const shared = rows.length > 1 && rows.every((f) => f.what === rows[0].what && f.after === rows[0].after);
          return (
            <section className="group" key={g.id} aria-label={g.name}>
              <header>
                <h3>{g.name}</h3>
                <Amount bytes={sum} />
              </header>
              {shared && (
                <p className="group-what">
                  {rows[0].what} {rows[0].after}
                </p>
              )}
              <div className="rows">
                {rows.map((f) => (
                  <Row key={f.id} f={f} plain={shared} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
