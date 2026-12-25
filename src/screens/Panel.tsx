import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { api, type Boot, type Progress, type Settings, type Status } from "../lib/api";
import { ago } from "../lib/format";
import { applyTheme } from "../lib/store";
import { UI, type Theme } from "../lib/tokens";
import { Amount, Meter, Switch } from "../ui/bits";

function themeOf(setting: string): Theme {
  if (setting === "light" || setting === "dark") return setting;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** The menu bar panel. Opening it reads the disk and the stored summary; it never scans. */
export function Panel() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [autostart, setAutostart] = useState(false);
  const [theme, setTheme] = useState<Theme>("dark");

  useEffect(() => {
    document.body.style.background = "transparent";
    const use = (setting: string) => {
      const t = themeOf(setting);
      applyTheme(t);
      setTheme(t);
    };
    void api.boot().then((b) => {
      setBoot(b);
      setStatus(b.status);
      setAutostart(b.autostart);
      use(b.settings.theme);
    });
    void api.scanProgress().then(setProgress);
    const refresh = () => void api.status().then(setStatus);
    const offs = [
      listen("panel-open", refresh),
      listen<Status>("status", (e) => setStatus(e.payload)),
      listen<Progress>("scan-progress", (e) => setProgress(e.payload)),
      listen<Settings>("settings", (e) => use(e.payload.theme)),
    ];
    return () => {
      for (const off of offs) void off.then((f) => f());
    };
  }, []);

  if (!boot || !status) return <div className="panel" />;
  const { disk, summary } = status;
  const ui = UI[theme];
  const can = Math.min(status.freeable ?? 0, disk.used);
  const scanning = !!progress && !progress.done;

  return (
    <div className="panel">
      <div className="panel-top">
        <div>
          <label>Free on this Mac</label>
          <Amount bytes={disk.free} className="big" />
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          of <Amount bytes={disk.total} />
        </span>
      </div>
      <div style={{ display: "grid", gap: 10 }}>
        <Meter
          total={disk.total}
          height={8}
          parts={[
            { value: disk.used - can, color: ui.muted, label: "used" },
            { value: can, color: ui.accent, label: "can be freed" },
          ]}
        />
        <div className="panel-figs">
          <div>
            <label>
              <i style={{ background: ui.muted }} />
              Used
            </label>
            <Amount bytes={disk.used} />
          </div>
          <div>
            <label>
              <i style={{ background: ui.accent }} />
              Can be freed
            </label>
            {status.freeable == null ? <span className="amount"><span className="num">–</span></span> : <Amount bytes={status.freeable} />}
          </div>
          <div>
            <label>
              <i style={{ background: ui.line }} />
              Free
            </label>
            <Amount bytes={disk.free} />
          </div>
        </div>
      </div>
      <p className="panel-note" role="status">
        {scanning ? (
          <>
            Scanning · <Amount bytes={progress.bytes} /> measured
          </>
        ) : summary.scan_time > 0 ? (
          `Last scan ${ago(summary.scan_time)}. Scans run only when you ask.`
        ) : (
          "Not scanned yet. Scans run only when you ask."
        )}
      </p>
      <div className="panel-actions">
        <button className="btn primary" onClick={() => void api.showMain("clean")} disabled={status.freeable == null && !scanning}>
          Review in app
        </button>
        {scanning ? (
          <button className="panel-row" onClick={() => void api.cancelScan()}>
            Stop scan
          </button>
        ) : (
          <button className="panel-row" onClick={() => void api.startScan("home").then(setProgress)}>
            Scan now
          </button>
        )}
        <label className="panel-row">
          Start at login
          <Switch
            on={autostart}
            label="Start at login"
            onChange={(on) =>
              void api
                .setAutostart(on)
                .then(setAutostart)
                .catch(() => setAutostart(false))
            }
          />
        </label>
        <button className="panel-row" onClick={() => void api.quit()}>
          Quit Mac Cleaner
        </button>
      </div>
    </div>
  );
}
