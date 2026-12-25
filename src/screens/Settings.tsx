import { useEffect, type ReactNode } from "react";
import { useApp } from "../lib/store";
import { Switch } from "../ui/bits";

export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="dialog-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal aria-label={title}>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

const THEMES = [
  ["auto", "Match system"],
  ["dark", "Dark"],
  ["light", "Light"],
] as const;

export function SettingsSheet() {
  const settings = useApp((s) => s.settings);
  const autostart = useApp((s) => s.autostart);
  const boot = useApp((s) => s.boot)!;
  const app = useApp.getState();
  const close = () => app.show(null);
  return (
    <Dialog title="Settings" onClose={close}>
      <div className="setting">
        <div>Appearance</div>
        <div className="seg" role="group" aria-label="Appearance" style={{ flex: "none", display: "inline-flex" }}>
          {THEMES.map(([id, label]) => (
            <button key={id} className={settings.theme === id ? "on" : ""} onClick={() => void app.saveSettings({ theme: id })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <div>
          Show in menu bar
          <small>A small meter with free space. It reads the disk each minute and never starts a scan.</small>
        </div>
        <Switch on={settings.menu_bar} onChange={(on) => void app.saveSettings({ menu_bar: on })} label="Show in menu bar" />
      </div>
      <div className="setting">
        <div>
          Start at login
          <small>Opens in the menu bar only.</small>
        </div>
        <Switch on={autostart} onChange={(on) => void app.setAutostart(on)} label="Start at login" />
      </div>
      <div className="setting">
        <div>
          Check pull requests with gh
          <small>For the Worktrees screen. Uses the network through GitHub’s own tool.</small>
        </div>
        <Switch on={settings.gh_check} onChange={(on) => void app.saveSettings({ gh_check: on })} label="Check pull requests with gh" />
      </div>
      <div className="setting">
        <div>
          Mac Cleaner {boot.version}
          <small>No analytics, no account. Nothing about your files leaves this Mac.</small>
        </div>
        <button className="btn" onClick={() => app.show("updates")}>
          Check for Updates…
        </button>
      </div>
      <div className="dialog-foot">
        <button className="btn primary" onClick={close}>
          Done
        </button>
      </div>
    </Dialog>
  );
}
