# Mac Cleaner: plan

Working name "Mac Cleaner" (repo `mac-cleaner`, bundle id `com.ratulhasan.maccleaner`).
Tauri v2. Rust owns everything that touches the disk. React + TypeScript draws the window.
Mac only.

## Shape

```
src-tauri/src
  kinds.rs      the nine kinds of data; extension and folder-context classification
  scan.rs       parallel scanner, in-memory tree, map views, search, trace
  guard.rs      Ctx (home, roots), never-touch list, real-path checks, manual eligibility
  rules.rs      the rules table below, evaluated into findings
  remove.rs     the only module that removes anything; one entry point `remove::run`
  tools.rs      fixed-argument calls: brew, git, gh, xcrun, docker, mysql, open, qlmanage
  worktrees.rs  git worktree inspection (read only)
  disk.rs       statfs: total, used, free
  tray.rs       menu bar item, meter icon, panel window
  settings.rs   settings + stored summary (summary, scan time, free space only)
  updates.rs    Tauri updater, feed + key empty until release
  lib.rs        state, commands, menu, events
src
  lib/          api, tokens (colour), contrast, squarify, format, store
  screens/      Clean, Map (+ Find, selection), Review, Depth, Worktrees, Panel, Updates
```

## Rules

Risk: **Safe** is ticked for the person. **Check first** and **Yours** are never ticked.
"Delete" means deleted for good. Everything else goes to the Trash.

| Group | Place | What it is | Removal | Risk |
|---|---|---|---|---|
| App caches | `~/Library/Caches/<app>` (not claimed below) | Files apps keep to start faster | Delete each folder | Safe |
| App caches | `~/Library/Caches/com.apple.*` | macOS caches | Delete what macOS allows | Check first |
| App caches | `~/.cache/<tool>` (not claimed below) | Command-line tool caches | Delete each folder | Safe |
| Logs | `~/Library/Logs` | App logs and crash reports | Empty the folder | Safe |
| Logs | `<brew>/var/log` | Homebrew service logs | Truncate files, keep them | Safe |
| Xcode | `~/Library/Developer/Xcode/DerivedData` | Xcode build output | Empty the folder | Safe |
| Xcode | `~/Library/Developer/Xcode/iOS DeviceSupport` (+ watchOS, tvOS) | Debug symbols per device OS | Delete | Safe |
| Xcode | `~/Library/Developer/CoreSimulator/Caches` | Simulator caches | Empty the folder | Safe |
| Xcode | unavailable simulators | Simulators Xcode can no longer run | `xcrun simctl delete unavailable` | Safe |
| Xcode | `~/Library/Developer/Xcode/Archives` | Past app archives | Trash | Yours |
| Build output | `target` beside a `Cargo.toml`, with `CACHEDIR.TAG`, git-ignored | Rust build output | Delete | Safe |
| Build output | `node_modules` untouched 60+ days, git-ignored | Installed packages | Delete | Safe |
| Package caches | `~/.npm/_cacache` | npm cache | Delete | Safe |
| Package caches | `~/Library/pnpm/store`, `~/.pnpm-store`, `~/.local/share/pnpm/store` | pnpm store | Delete | Safe |
| Package caches | `~/Library/Caches/Yarn`, `~/.yarn/berry/cache` | Yarn cache | Delete | Safe |
| Package caches | `~/.cargo/registry/cache`, `~/.cargo/registry/src`, `~/.cargo/git/checkouts` | Cargo downloads | Delete | Safe |
| Package caches | `~/Library/Caches/pip` | pip cache | Delete | Safe |
| Package caches | `~/Library/Caches/Homebrew` + old versions | Homebrew downloads | `brew cleanup --prune=all` | Safe |
| Package caches | `~/Library/Caches/go-build`, `~/.gradle/caches`, `~/Library/Caches/CocoaPods`, `~/Library/Caches/composer` | Go, Gradle, CocoaPods, Composer | Delete | Safe |
| Browsers | `~/Library/Caches/{Google/Chrome, Firefox, com.apple.Safari, Microsoft Edge, BraveSoftware, Arc, company.thebrowser.Browser}` | Browser caches | Delete | Safe |
| AI models | `~/.ollama/models`, `~/.cache/huggingface/hub`, `~/.lmstudio/models`, `~/.cache/lm-studio/models` | Downloaded models | Trash | Check first |
| Trash | `~/.Trash` | Things already thrown away | Empty the folder | Check first |
| Downloads | items in `~/Downloads` over 100 MB, untouched 90+ days | Large old downloads | Trash | Yours |
| Backups | `~/Library/Application Support/MobileSync/Backup/<id>` | iPhone and iPad backups | Trash | Yours |
| Docker | Docker's disk image, when Docker is installed | Unused images, stopped containers, build cache | `docker system prune --force` | Check first |
| Debug data | `telescope_*` tables of a local MySQL database named in a project `.env` | Laravel Telescope history | `TRUNCATE` the three tables | Check first |
| Needs admin | `/Library/Caches`, `/Library/Logs`, `/private/var/log` | System-wide caches and logs | Shown, never removed | n/a |

A place counts once: the first rule that names it claims it.

## Safety, as built

- `remove::run(ctx, env, findings, request, mode)` is the only code that removes.
  `mode` is `DryRun` or `Real`. Review shows the dry-run; only its last button calls `Real`.
- The window never sends paths for rule removals. It sends finding ids; Rust evaluates the
  rules again and uses its own paths. Paths from the map are Trash only.
- Before each removal: `lstat` (refuse a symlink), resolve the real path, check it sits under
  the rule's root, check the never-touch list. Walks never follow a symlink and never leave
  the volume.
- From the map: only inside the home folder, not hidden, not under `~/Library`, not a standard
  home folder, not an app bundle, nothing owned by another user, nothing holding a `.git` or a
  `.env`, nothing the app could not read in full.
- Apps in use: the rule is skipped and the result names the app to quit. No process is killed.
- Debug builds and tests can remove only inside a sandbox folder (`MACCLEANER_HOME`, a temp
  folder). Outside it they answer as a dry-run, and tools never run. Real removal exists only
  in a release build.
- No `sudo`, no helper. No shell: tools are run with argument lists.
- A `.env` inside a folder a rule names (a package's fixture in `node_modules`) goes with the
  folder. Everywhere else `.env` files are refused.

## Screens

1. **Clean** (opens here): total that is safe, groups, rows (what, size, after, risk,
   Show on map), one button "Free N GB".
2. **Map**: treemap, breadcrumb, footer, context menu, Find bar, selection bar.
3. **Review**: paths, total, method per item, Back, then Remove. Then removing, done, failed.
4. **Depth**: 3D stack of the folders above a file; flat list with Reduce Motion or no WebGL.
5. **Worktrees**: path, size, branch, last commit, merged; optional `gh` check.
6. **Menu bar panel**: meter (used, can be freed, free), Scan now, Review in app, Start at
   login, Quit.
7. **Updates**: version, notes, Install, Restart.

States designed for each: scanning, empty, no access, nothing to clean, reviewing, removing,
done, failed, update ready.

## Build order

1. Scan and map.
2. Rules and Clean, dry-run only.
3. Review and removal.
4. Find and selection.
5. Menu bar.
6. Worktrees.
7. Depth view.
8. Updates.
9. Polish, screenshots in dark and light, measured scan time in the README.

## Known limits, decided up front

- Files under 32 KB are kept as one "small files" entry per folder to hold memory down.
  Their bytes are counted; their names are not searchable.
- APFS clones are counted once per copy (macOS gives no cheap way to tell).
- Without full Xcode the simulator rule cannot be exercised on this machine.
- "Free" is what `statfs` reports. Finder adds purgeable space, so its number is higher.
