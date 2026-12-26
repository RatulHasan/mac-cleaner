/**
 * A development aid for looking at one screen without clicking to it:
 *   MACCLEANER_DEMO=map:light pnpm tauri dev
 * It only moves around the interface. One screen is the exception: "done" goes through
 * Review and removes for real, and only when the app is working on a pretend home
 * (MACCLEANER_HOME), where every file was made for the purpose.
 */
import { api } from "./api";
import { useFolds } from "../screens/Clean";
import { applyTheme, useApp } from "./store";

/** Set by the "done" demo; the Review screen presses its own last button once and clears it. */
export const demoRemove = { pending: false, ask: false };

function whenScanned(): Promise<void> {
  return new Promise((done) => {
    const check = () => !!useApp.getState().findings && !!useApp.getState().progress?.done;
    if (check()) return done();
    const stop = useApp.subscribe(() => {
      if (check()) {
        stop();
        done();
      }
    });
  });
}

// React's development double-mount would otherwise run a demo twice, and the second
// review would replace the plan the first one is about to remove.
let ran = false;

export async function runDemo(spec: string) {
  if (ran) return;
  ran = true;
  const [screen, theme] = spec.split(":");
  if (theme === "light" || theme === "dark") {
    applyTheme(theme);
    useApp.setState({ theme, settings: { ...useApp.getState().settings, theme } });
  }
  if (screen === "first") return;
  await useApp.getState().scan("home");
  if (screen === "scanning") return;
  await whenScanned();
  // The findings land a moment after the scan says it is done.
  await new Promise((r) => setTimeout(r, 400));
  const s = useApp.getState();
  const home = s.boot!.home;
  switch (screen) {
    case "folded":
      // Every group shut but the second, to see both states.
      return useFolds.getState().save(["app_caches", "logs", "xcode", "build", "packages", "models"]);
    case "open":
      return useFolds.getState().save([]);
    case "map":
      return s.go("map");
    case "hover":
    case "hover-in": {
      // Rest the pointer on a tile, to look at the hover without a hand on the mouse.
      s.go("map");
      await new Promise((r) => setTimeout(r, 900));
      const stage = document.querySelector(".stage");
      if (!stage) return;
      const r = stage.getBoundingClientRect();
      const [fx, fy] = screen === "hover" ? [0.2, 0.06] : [0.12, 0.45];
      stage.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: r.left + r.width * fx, clientY: r.top + r.height * fy }));
      return;
    }
    case "map-in":
      return s.openMap(`${home}/Movies`, { path: `${home}/Movies/Iceland trip.mov`, size: 380e6 });
    case "find":
      s.go("map");
      s.setFind(true);
      s.setQuery({ min_size: 100e6, kinds: ["video", "archives"] });
      return s.setMatchesOnly(true);
    case "review":
      return s.startReview({ rules: s.ticked, manual: [] });
    case "review-map":
      s.go("map");
      return s.startReview({ rules: [], manual: [`${home}/Movies/Wedding`, `${home}/Documents`, `${home}/code/site/index.html`] });
    case "depth": {
      s.go("map");
      const hit = await api.search({ text: "", kinds: [], min_size: 100e6, older_than: null });
      const file = hit.hits.find((h) => !h.dir);
      return file && s.showDepth(file.path);
    }
    case "ask":
      demoRemove.ask = true;
      return s.startReview({ rules: s.ticked, manual: [`${home}/Downloads/installer.dmg`] });
    case "done":
      if (!s.boot!.sandbox) return;
      demoRemove.pending = true;
      return s.startReview({
        rules: s.ticked,
        manual: [`${home}/Downloads/installer.dmg`, `${home}/Documents`, `${home}/code/site/index.html`],
      });
    case "worktrees":
      return s.go("worktrees");
    case "settings":
      return s.show("settings");
    case "updates":
      return s.show("updates");
  }
}
