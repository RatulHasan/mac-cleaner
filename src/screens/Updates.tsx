import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { api, type UpdateInfo } from "../lib/api";
import { useApp } from "../lib/store";
import { Dialog } from "./Settings";

type Phase =
  | { at: "checking" }
  | { at: "result"; info: UpdateInfo }
  | { at: "installing"; info: UpdateInfo; got: number; total: number | null }
  | { at: "ready"; info: UpdateInfo }
  | { at: "failed"; why: string };

/** Shows the newest version and its notes. Installs only when Install is pressed. */
export function Updates() {
  const [phase, setPhase] = useState<Phase>({ at: "checking" });
  const close = () => useApp.getState().show(null);

  const check = () => {
    setPhase({ at: "checking" });
    api
      .checkUpdate()
      .then((info) => setPhase({ at: "result", info }))
      .catch((e) => setPhase({ at: "failed", why: String(e) }));
  };
  useEffect(check, []);

  useEffect(() => {
    const off = listen<[number, number | null]>("update-progress", (e) => {
      setPhase((p) => (p.at === "installing" ? { ...p, got: e.payload[0], total: e.payload[1] } : p));
    });
    return () => void off.then((f) => f());
  }, []);

  const install = async (info: UpdateInfo) => {
    setPhase({ at: "installing", info, got: 0, total: null });
    try {
      await api.installUpdate();
      setPhase({ at: "ready", info });
    } catch (e) {
      setPhase({ at: "failed", why: String(e) });
    }
  };

  if (phase.at === "checking") {
    return (
      <Dialog title="Checking for updates…" onClose={close}>
        <div className="progress-line" />
        <div className="dialog-foot">
          <button className="btn" onClick={close}>
            Cancel
          </button>
        </div>
      </Dialog>
    );
  }
  if (phase.at === "failed") {
    return (
      <Dialog title="The update check failed" onClose={close}>
        <p className="muted selectable">{phase.why}</p>
        <div className="dialog-foot">
          <button className="btn" onClick={close}>
            Close
          </button>
          <button className="btn primary" onClick={check}>
            Try again
          </button>
        </div>
      </Dialog>
    );
  }
  const { info } = phase;
  if (phase.at === "result" && !info.configured) {
    return (
      <Dialog title="Updates are not set up yet" onClose={close}>
        <p className="muted">
          This build has no update address. Mac Cleaner {info.current} will check here once a release feed and its
          signing key are set.
        </p>
        <div className="dialog-foot">
          <button className="btn primary" onClick={close}>
            OK
          </button>
        </div>
      </Dialog>
    );
  }
  if (phase.at === "result" && !info.available) {
    return (
      <Dialog title="Mac Cleaner is up to date" onClose={close}>
        <p className="muted">Version {info.current} is the newest.</p>
        <div className="dialog-foot">
          <button className="btn primary" onClick={close}>
            OK
          </button>
        </div>
      </Dialog>
    );
  }
  if (phase.at === "ready") {
    return (
      <Dialog title={`Version ${info.version} is installed`} onClose={close}>
        <p className="muted">It starts the next time Mac Cleaner opens. Restart now, or keep working and restart when you like.</p>
        <div className="dialog-foot">
          <button className="btn" onClick={close}>
            Later
          </button>
          <button className="btn primary" onClick={() => void api.restart()}>
            Restart now
          </button>
        </div>
      </Dialog>
    );
  }
  const installing = phase.at === "installing";
  const pct = installing && phase.total ? Math.min(100, (phase.got / phase.total) * 100) : null;
  return (
    <Dialog title={`Version ${info.version} is available`} onClose={installing ? () => {} : close}>
      <p className="muted">
        You have {info.current}.{info.date ? ` Released ${info.date.slice(0, 10)}.` : ""} Nothing is downloaded until you press Install.
      </p>
      {info.notes && <div className="notes selectable">{info.notes}</div>}
      {installing && (
        <div className={`progress-line ${pct === null ? "" : "fixed"}`} role="progressbar" aria-valuenow={pct ?? undefined}>
          {pct !== null && <span style={{ width: `${pct}%` }} />}
        </div>
      )}
      <div className="dialog-foot">
        <button className="btn" onClick={close} disabled={installing}>
          Not now
        </button>
        <button className="btn primary" onClick={() => void install(info)} disabled={installing}>
          {installing ? "Installing…" : "Install"}
        </button>
      </div>
    </Dialog>
  );
}
