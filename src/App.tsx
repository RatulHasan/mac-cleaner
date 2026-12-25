import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { api, type Progress, type Settings, type Status } from "./lib/api";
import { runDemo } from "./lib/demo";
import { applyTheme, useApp, watchSystemTheme, type Screen } from "./lib/store";
import { UI } from "./lib/tokens";
import { Clean } from "./screens/Clean";
import { Depth } from "./screens/Depth";
import { MapScreen } from "./screens/Map";
import { Review } from "./screens/Review";
import { SettingsSheet } from "./screens/Settings";
import { Updates } from "./screens/Updates";
import { Worktrees } from "./screens/Worktrees";
import { Amount, Icon, Meter } from "./ui/bits";

const TABS: { id: Screen; label: string; icon: string }[] = [
  { id: "clean", label: "Clean", icon: "sparkle" },
  { id: "map", label: "Map", icon: "map" },
  { id: "worktrees", label: "Worktrees", icon: "branch" },
];

/** Used, can be freed, free: always on screen. */
function DiskSummary() {
  const status = useApp((s) => s.status);
  const theme = useApp((s) => s.theme);
  const findings = useApp((s) => s.findings);
  if (!status) return null;
  const { disk } = status;
  const freeable = findings?.scanned ? findings.freeable : status.freeable;
  const ui = UI[theme];
  const can = Math.min(freeable ?? 0, disk.used);
  return (
    <div className="disk" data-tauri-drag-region>
      <div className="disk-figures" data-tauri-drag-region>
        <span className="figure">
          <label>Used</label>
          <Amount bytes={disk.used} />
        </span>
        <span className="figure accent" title={freeable == null ? "Scan to find out" : "What the Clean screen can remove"}>
          <label>Can be freed</label>
          {freeable == null ? <span className="amount"><span className="num">–</span></span> : <Amount bytes={freeable} />}
        </span>
        <span className="figure">
          <label>Free</label>
          <Amount bytes={disk.free} />
        </span>
      </div>
      <Meter
        total={disk.total}
        height={4}
        parts={[
          { value: disk.used - can, color: ui.muted, label: "used" },
          { value: can, color: ui.accent, label: "can be freed" },
        ]}
      />
    </div>
  );
}

export function App() {
  const boot = useApp((s) => s.boot);
  const failed = useApp((s) => s.failed);
  const screen = useApp((s) => s.screen);
  const overlay = useApp((s) => s.overlay);

  useEffect(() => {
    const app = useApp.getState();
    void app.init().then(() => {
      const s = useApp.getState();
      // A Mac that has been scanned before is scanned again on launch. The first scan waits
      // for the person, because macOS may ask for access to folders.
      if (s.boot?.demo && s.boot.dev) void runDemo(s.boot.demo);
      else if (s.boot && !s.progress && s.boot.status.summary.scan_time > 0) void s.scan("home");
    });
    const stopTheme = watchSystemTheme();
    const offs = [
      listen<Progress>("scan-progress", (e) => {
        const current = useApp.getState().progress;
        if (current && e.payload.id < current.id) return;
        useApp.setState({ progress: e.payload });
      }),
      listen("findings", () => void useApp.getState().loadFindings()),
      listen<Status>("status", (e) => useApp.setState({ status: e.payload })),
      listen<Settings>("settings", (e) => {
        const theme = e.payload.theme === "light" || e.payload.theme === "dark" ? e.payload.theme : useApp.getState().theme;
        applyTheme(theme);
        useApp.setState({ settings: e.payload, theme });
      }),
      listen<string>("goto", (e) => {
        if (e.payload === "clean" || e.payload === "map" || e.payload === "worktrees") useApp.getState().go(e.payload);
      }),
      listen<string>("menu", (e) => onMenu(e.payload)),
    ];
    return () => {
      stopTheme();
      for (const off of offs) void off.then((f) => f());
    };
  }, []);

  if (failed && !boot) {
    return (
      <div className="fatal">
        <h2>Mac Cleaner could not start</h2>
        <p>{failed}</p>
      </div>
    );
  }
  if (!boot) return <div className="app" />;

  return (
    <div className="app">
      <header className="bar" data-tauri-drag-region>
        <nav className="tabs" aria-label="Screens">
          {TABS.map((t) => (
            <button key={t.id} className={screen === t.id ? "on" : ""} aria-current={screen === t.id} onClick={() => useApp.getState().go(t.id)}>
              <Icon name={t.icon} />
              {t.label}
            </button>
          ))}
        </nav>
        <div className="bar-space" data-tauri-drag-region />
        {boot.sandbox && <span className="badge" title={boot.home}>Test folder</span>}
        <DiskSummary />
        <button className="ghost square" aria-label="Settings" title="Settings" onClick={() => useApp.getState().show("settings")}>
          <Icon name="gear" />
        </button>
      </header>
      <main inert={overlay !== null}>
        {screen === "clean" && <Clean />}
        {screen === "map" && <MapScreen />}
        {screen === "worktrees" && <Worktrees />}
      </main>
      {overlay === "review" && <Review />}
      {overlay === "depth" && <Depth />}
      {overlay === "settings" && <SettingsSheet />}
      {overlay === "updates" && <Updates />}
    </div>
  );
}

function onMenu(id: string) {
  const s = useApp.getState();
  switch (id) {
    case "go_clean":
      return s.go("clean");
    case "go_map":
      return s.go("map");
    case "go_worktrees":
      return s.go("worktrees");
    case "settings":
      return s.show("settings");
    case "updates":
      return s.show("updates");
    case "scan_home":
      return void s.scan("home");
    case "scan_mac":
      return void s.scan("mac");
    case "rescan":
      return void s.scan();
    case "open":
      return void api.pickFolder().then((path) => {
        if (path) {
          void s.scan(path);
          s.go("map");
        }
      });
    case "find":
      return s.setFind(true);
    default:
      // back, review, copy_path: the screen in front decides.
      window.dispatchEvent(new CustomEvent("app-menu", { detail: id }));
  }
}
