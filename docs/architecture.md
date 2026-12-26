# How Mac Cleaner is built

Tauri 2. Rust owns everything that touches the disk. React and TypeScript draw the window.
Mac only.

## Shape

```
src-tauri/src
  kinds.rs      the nine kinds of data; classification by extension and by folder
  scan.rs       parallel scanner, the tree in memory, map views, search, trace
  guard.rs      the home folder and allowed roots, the never-touch list, real-path checks
  rules.rs      the cleanup rules, evaluated into findings
  remove.rs     the only module that removes anything; one entry point, `remove::run`
  tools.rs      the only module that starts a program, with fixed arguments
  worktrees.rs  git worktree inspection (it only reads)
  disk.rs       statfs: total, used, free
  tray.rs       menu bar item, meter icon, panel window
  settings.rs   settings and the stored summary (totals, scan time, free space; no paths)
  updates.rs    the updater; feed and key are compiled in by the release script
  lib.rs        state, commands, menu, events
src
  lib/          api, tokens (colour), contrast, squarify, format, store
  screens/      Clean, Map (with Find and selection), Review, Depth, Worktrees, Panel, Updates
```

## Rules

A rule names exact places, what they are, how they are removed, and a risk:

- **Safe** is ticked for the person.
- **Check first** and **Yours** are never ticked.

How a rule removes (`Method` in `rules.rs`):

| Method | What happens |
|---|---|
| `Trash` | Each path moves to the Trash |
| `TrashContents` | What is inside moves to the Trash; the folder stays |
| `Empty` | Used by one row only, the Trash itself, and only when the person ticks it |
| `Truncate` | Log files are cut to zero length; the files stay |
| `BrewCleanup`, `SimctlDeleteUnavailable`, `DockerPrune` | The tool's own cleanup command, with fixed arguments |

`Delete` (gone for good) exists in the type and no rule uses it; a test holds that.

A place counts once: the first rule that names it claims it. What needs admin rights
(`/Library/Caches`, `/Library/Logs`, `/private/var/log`) is shown and never removed.

The rules themselves are the table in `rules.rs`; the fixture in
`scripts/fixture-home.py` has a file for each, so every rule can be seen in the app.

## Safety, as built

- `remove::run(ctx, env, findings, request, mode)` is the only code that removes. `mode`
  is `DryRun` or `Real`. Review shows the dry run; only the answer to its second question
  calls `Real`.
- The window never sends paths for rule removals. It sends finding ids; Rust evaluates
  the rules again and uses its own paths. Paths picked on the map can only go to the Trash.
- Before each removal: `lstat` (a symlink is refused), resolve the real path, check it sits
  under the rule's root, check the never-touch list. Walks never follow a symlink and
  never leave the volume.
- From the map: only inside the home folder, not hidden, not under `~/Library`, not a
  standard home folder, not an app bundle, nothing owned by another user, nothing holding
  a `.git` or a `.env`, nothing the app could not read in full.
- Apps in use: the rule is skipped and the result names the app to quit. No process is
  killed.
- Debug builds and tests remove only inside a sandbox folder (`MACCLEANER_HOME`, or a
  temporary folder). Outside it they answer as a dry run, and tools never run. Real
  removal exists only in a release build.
- No `sudo`, no helper tool, no shell: tools are run with argument lists.
- A `.env` inside a folder a rule names (a package's fixture in `node_modules`) goes with
  the folder. Everywhere else `.env` files are refused.
- `scripts/guard.mjs` checks on every `pnpm check` that these boundaries still hold in the
  source: one module removes, one module starts programs, nothing reaches the network.

## Known limits

- Files under 32 KB are kept as one "small files" entry per folder to hold memory down.
  Their bytes are counted; their names are not searchable.
- APFS clones are counted once per copy (macOS gives no cheap way to tell them apart).
- "Free" is what `statfs` reports. Finder adds purgeable space, so its number is higher.
