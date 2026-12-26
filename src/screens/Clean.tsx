import type { MouseEvent, ReactNode } from "react";
import { create } from "zustand";
import { api, type Finding, type Group, type Kind } from "../lib/api";
import { ago, count, duration, parent, tilde } from "../lib/format";
import { useApp } from "../lib/store";
import { swatch, tileColor } from "../lib/tokens";
import { Amount, Check, Empty, Icon, RiskMark } from "../ui/bits";

/** Each group borrows the colour of the kind of data it holds, the same one the map uses. */
const GROUPS: { id: Group; name: string; kind: Kind; icon: string }[] = [
  { id: "app_caches", name: "App caches", kind: "caches", icon: "box" },
  { id: "browsers", name: "Browser caches", kind: "caches", icon: "globe" },
  { id: "logs", name: "Logs", kind: "system", icon: "lines" },
  { id: "xcode", name: "Xcode", kind: "developer", icon: "hammer" },
  { id: "build", name: "Build output", kind: "developer", icon: "hammer" },
  { id: "packages", name: "Package caches", kind: "developer", icon: "box" },
  { id: "models", name: "Local AI models", kind: "audio", icon: "chip" },
  { id: "docker", name: "Docker", kind: "developer", icon: "box" },
  { id: "debug", name: "Debug data", kind: "system", icon: "lines" },
  { id: "trash", name: "Trash", kind: "other", icon: "trash" },
  { id: "downloads", name: "Large old downloads", kind: "archives", icon: "down" },
  { id: "backups", name: "iOS backups", kind: "documents", icon: "phone" },
  { id: "admin", name: "Needs admin", kind: "other", icon: "lock" },
];

/** A screen: its title bar, which also moves the window, and what is under it. */
export function Screen({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="screen">
      <header className="head" data-tauri-drag-region>
        <h1 data-tauri-drag-region>{title}</h1>
        <div className="head-space" data-tauri-drag-region />
        {actions}
      </header>
      {children}
    </div>
  );
}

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
          <div className="row-what path">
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
            <span className="eyebrow">Measured so far</span>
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

/** What the ticked total is made of, one segment per group. */
function Mix({ parts }: { parts: { id: string; name: string; kind: Kind; size: number; ticked: number }[] }) {
  const theme = useApp((s) => s.theme);
  const shown = parts.filter((p) => p.size > 0).sort((a, b) => b.size - a.size);
  if (shown.length === 0) return null;
  const top = shown.slice(0, 5);
  return (
    <div className="mix">
      <div className="mix-bar" aria-hidden>
        {shown.map((p) => (
          <span key={p.id} className={p.ticked === 0 ? "off" : ""} title={p.name} style={{ flexGrow: p.size, background: swatch(p.kind, theme) }} />
        ))}
      </div>
      <div className="mix-legend">
        {top.map((p) => (
          <span key={p.id}>
            <i className="dot" style={{ background: swatch(p.kind, theme) }} aria-hidden />
            {p.name} <Amount bytes={p.size} />
          </span>
        ))}
        {shown.length > top.length && <span>and {shown.length - top.length} more</span>}
      </div>
    </div>
  );
}

function GroupIcon({ kind, icon }: { kind: Kind; icon: string }) {
  const theme = useApp((s) => s.theme);
  const c = tileColor(kind, 0, theme);
  return (
    <span className="chip-icon" style={{ background: `linear-gradient(180deg, ${c.top}, ${c.bottom})` }} aria-hidden>
      <Icon name={icon} size={14} />
    </span>
  );
}

const FOLDED = "clean.folded";

function remembered(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDED) ?? "[]");
    return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Which groups are folded shut. Remembered, so the list opens the way it was left. */
export const useFolds = create<{ folded: string[]; save(next: string[]): void }>((set) => ({
  folded: remembered(),
  save(next) {
    set({ folded: next });
    try {
      localStorage.setItem(FOLDED, JSON.stringify(next));
    } catch {
      // Not remembered this time; the list still folds.
    }
  },
}));

export function Clean() {
  const boot = useApp((s) => s.boot)!;
  const progress = useApp((s) => s.progress);
  const data = useApp((s) => s.findings);
  const ticked = useApp((s) => s.ticked);
  const failed = useApp((s) => s.failed);
  const app = useApp.getState();
  const { folded, save } = useFolds();

  if (failed) {
    return (
      <Screen title="Clean">
        <Empty icon="warn" title="The scan did not finish">
          <p>{failed}</p>
          <button className="btn primary" onClick={() => void app.scan("home")}>
            Try again
          </button>
        </Empty>
      </Screen>
    );
  }
  if (!progress) {
    const last = boot.status.summary.scan_time;
    return (
      <Screen title="">
        <div className="welcome">
          <h2>See what is taking the space.</h2>
          <p>Mac Cleaner measures your home folder and lists what is safe to remove: caches, logs, old build output.</p>
          <button className="btn primary large" autoFocus onClick={() => void app.scan("home")}>
            Scan home folder
          </button>
          <small>
            {last > 0 ? `Last scan ${ago(last)}. ` : ""}macOS may ask for access to Documents, Desktop and Downloads.
          </small>
          <div className="promises">
            <div>
              <Icon name="shield" size={18} />
              <span>
                <b>You decide</b>Nothing is removed until you review the list and press the button.
              </span>
            </div>
            <div>
              <Icon name="trash" size={18} />
              <span>
                <b>Trash, not delete</b>What you remove goes to the Trash, so you can put it back.
              </span>
            </div>
            <div>
              <Icon name="lock" size={18} />
              <span>
                <b>Stays here</b>No account, no analytics. Nothing about your files leaves this Mac.
              </span>
            </div>
          </div>
        </div>
      </Screen>
    );
  }
  if (!progress.done) {
    return (
      <Screen title="Scanning">
        <div className="clean">
          <Scanning />
        </div>
      </Screen>
    );
  }
  if (progress.cancelled) {
    return (
      <Screen title="Clean">
        <Empty icon="stop" title="Scan stopped">
          <p>Nothing was changed. Cleaning needs a finished scan.</p>
          <button className="btn primary" onClick={() => void app.scan()}>
            Scan again
          </button>
        </Empty>
      </Screen>
    );
  }
  const rescan = (
    <>
      <small>Scanned in {duration(progress.elapsed_ms)}</small>
      <button className="ghost" onClick={() => void app.scan()} title="Rescan ⌘R">
        <Icon name="refresh" /> Rescan
      </button>
    </>
  );
  if (!data) return <Screen title="Clean">{<div className="clean" />}</Screen>;

  const list = data.findings;
  const ready = list.filter((f) => f.status.state === "ready");
  const chosen = ready.filter((f) => ticked.includes(f.id));
  const total = chosen.reduce((sum, f) => sum + f.size, 0);
  const blocked = progress.no_access;

  if (list.length === 0) {
    return (
      <Screen title="Clean" actions={rescan}>
        <div className="clean">
          <div className="clean-inner" style={{ minHeight: "100%" }}>
            <Empty icon="check" title="Nothing to clean">
              <p>No caches, logs or build output worth removing. The map shows where the rest of the space went.</p>
              <button className="btn" onClick={() => app.go("map")}>
                Open the map
              </button>
            </Empty>
            <AccessNotice count={blocked} />
          </div>
        </div>
      </Screen>
    );
  }

  const groups = GROUPS.map((g) => ({ ...g, rows: list.filter((f) => f.group === g.id) })).filter((g) => g.rows.length > 0);
  const parts = groups.map((g) => {
    const mine = g.rows.filter((f) => f.status.state === "ready");
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      size: mine.reduce((n, f) => n + f.size, 0),
      ticked: mine.filter((f) => ticked.includes(f.id)).length,
    };
  });

  return (
    <Screen title="Clean" actions={rescan}>
      <div className="clean">
        <div className="clean-inner">
          <section className="hero">
            <div className="hero-figure">
              <span className="eyebrow">Ready to free</span>
              <Amount bytes={total} className="xl" />
              <p>
                {chosen.length === 0 ? (
                  "Nothing ticked. Tick what you want to remove."
                ) : (
                  <>
                    Ticked in <b>{chosen.length}</b> of {ready.length} places. Only the safe ones are ticked for you.
                  </>
                )}
              </p>
            </div>
            <Mix parts={parts} />
          </section>

          <AccessNotice count={blocked} />

          {groups.map((g) => {
            const rows = g.rows;
            const sum = rows.reduce((n, f) => n + f.size, 0);
            // When every row says the same thing, say it once for the group.
            const shared = rows.length > 1 && rows.every((f) => f.what === rows[0].what && f.after === rows[0].after);
            const shut = folded.includes(g.id);
            const ready = rows.filter((f) => f.status.state === "ready");
            const on = ready.filter((f) => ticked.includes(f.id)).length;
            const safe = ready.filter((f) => f.risk === "safe").map((f) => f.id);
            const open = () => save(folded.filter((id) => id !== g.id));
            // Option-click folds or opens every group at once, as in a Finder list.
            const fold = (e: MouseEvent) => {
              if (e.altKey) save(shut ? [] : groups.map((x) => x.id));
              else if (shut) open();
              else save([...folded, g.id]);
            };
            // The heading's box never ticks what a person should look at first: it ticks the
            // safe rows, and where there are none it opens the group so they choose row by row.
            const tickGroup = (want: boolean) => {
              if (!want) app.tickMany(ready.map((f) => f.id), false);
              else if (safe.length > 0) app.tickMany(safe, true);
              else open();
            };
            return (
              <section className={`group ${shut ? "shut" : ""}`} key={g.id} aria-label={g.name}>
                <div className="group-head">
                  {/* The same action as the heading beside it, so the keyboard meets it once. */}
                  <button className="fold" tabIndex={-1} aria-hidden onClick={fold}>
                    <Icon name="chevron" size={11} />
                  </button>
                  <Check
                    checked={on === 0 ? false : on === ready.length ? true : "mixed"}
                    disabled={ready.length === 0}
                    label={`${g.name}: ${on} of ${ready.length} ticked`}
                    onChange={tickGroup}
                  />
                  <button className="group-fold" aria-expanded={!shut} aria-controls={`group-${g.id}`} onClick={fold}>
                    <GroupIcon kind={g.kind} icon={g.icon} />
                    <h3>{g.name}</h3>
                    <small>
                      {rows.length} {rows.length === 1 ? "place" : "places"} · {on} ticked
                    </small>
                    <Amount bytes={sum} />
                  </button>
                </div>
                {!shut && shared && (
                  <p className="group-what">
                    {rows[0].what} {rows[0].after}
                  </p>
                )}
                {!shut && (
                  <div className="rows" id={`group-${g.id}`}>
                    {rows.map((f) => (
                      <Row key={f.id} f={f} plain={shared} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <div className="dock">
          <div className="dock-text">
            <b>{chosen.length === 0 ? "Nothing ticked" : `${chosen.length} ${chosen.length === 1 ? "place" : "places"} ticked`}</b>
            <small>You see the full list before anything is removed.</small>
          </div>
          <button className="btn primary large" disabled={chosen.length === 0} onClick={() => app.startReview({ rules: chosen.map((f) => f.id), manual: [] })}>
            Review <Amount bytes={total} />
          </button>
        </div>
      </div>
    </Screen>
  );
}
