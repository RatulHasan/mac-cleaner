# Mac Cleaner

[![Check](https://github.com/RatulHasan/mac-cleaner/actions/workflows/ci.yml/badge.svg)](https://github.com/RatulHasan/mac-cleaner/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/RatulHasan/mac-cleaner)](https://github.com/RatulHasan/mac-cleaner/releases/latest)
[![MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

See where the space on your Mac went, and get it back without losing anything you care about.

Mac Cleaner measures your home folder (or the whole Mac), lists what is safe to remove,
and draws everything as a map you can walk through. Nothing is removed until you have
read the list and pressed the button.

![Clean](docs/screenshots/clean-dark.png)
![Map](docs/screenshots/map-dark.png)

Tauri 2, Rust for everything that touches the disk, React and TypeScript for the window.
Mac only.

## The story behind it

Mac Cleaner began as a shell function called `cleandisk` in my `.zshrc`.

My disk kept filling up with things I never chose to keep: Rust `target` folders,
`node_modules` in projects I had not opened for months, Xcode build data, app caches,
Homebrew downloads. So I wrote a command that found them, measured each one, and let me
move through the list with the arrow keys, tick with space and confirm with enter. It
only ever listed what rebuilds or downloads again by itself.

```
❯ [✔]  9.8G  ~/Sites/app/src-tauri/target          Rust build — next build slower
  [✔]  4.1G  ~/Library/Caches                      All app caches — quit browsers/IDEs first
  [ ]  2.3G  node_modules in 14 projects idle 60+ days   npm/pnpm install restores

  2 selected · 13.9G   ↑/↓ move · space tick · a all · enter confirm · q quit
```

It worked, and I used it for a long time. But it had three limits. It deleted with `rm`,
so one wrong tick was final. A list of paths could not show where the rest of the space
had gone. And nobody but me could use it.

Mac Cleaner is that command grown into an app. The idea is the same: show what is safe,
let the person tick, ask before anything happens. What changed is everything around it.
Removal goes to the Trash. A map shows the whole disk, not only the known places. And the
caution I kept in my head while typing is now written into the code as rules it cannot
break.

## What it does

- **Clean**: app caches, logs, Xcode data, build output, package caches, browser caches,
  local AI models, Trash, large old downloads, iOS backups, Docker. Each row says what it
  is, how big it is, what happens after, and how careful to be: *Safe* (ticked for you),
  *Check first* or *Yours* (never ticked for you).
- **Map**: a treemap of the home folder or the whole Mac. It fills in while the scan runs.
  Click to select, double-click to go in, Esc to go out. Colour is the kind of data.
- **Find**: by name or path, kind, size and age, combined. "Matches only" redraws the map.
- **Review**: every removal passes through one screen that lists each path and how it is
  removed. Its button asks once more, and only the answer to that question removes.
- **Depth**: a large file shown as stacked layers, one per parent folder.
- **Git worktrees**: size, branch, last commit and whether it is merged. It only looks.
- **Menu bar**: an optional meter of used, can be freed and free. It never starts a scan.
- **Updates**: only when you ask, and only installed when you press Install.

![Review](docs/screenshots/review-light.png)
![Done](docs/screenshots/done-dark.png)
![Depth](docs/screenshots/depth-light.png)
![Worktrees](docs/screenshots/worktrees-light.png)

All screenshots show a pretend home folder made by `scripts/fixture-home.py`.

## What it will not do

- Remove anything without the Review screen, a button press and a second "are you sure".
- Delete your files for good. Everything a rule or the map removes, caches and build
  output included, is moved to the Trash and can be put back. The only exceptions cannot
  go through the Trash and Review marks each "deleted for good": emptying the Trash
  itself, service logs cut to zero, and what Homebrew, Docker, Xcode's simulator tool or
  the Telescope rule remove.
- Empty the Trash unless you tick the Trash row yourself.
- Touch `/System`, `/usr`, `/bin`, `/sbin`, app bundles, the standard home folders
  themselves, Keychains, Mail, Messages, Photos libraries, iCloud Drive, `.ssh`, `.gnupg`,
  `.env` files, the working files of a git checkout, shared files, or a folder the scan
  could not finish reading.
- Follow a symlink. Each path is resolved and checked again just before it is removed.
- Ask for an admin password, run `sudo`, or quit an app for you. What needs admin is
  shown as "needs admin, not removed"; a file in use is skipped and the app is named.
- Use the network, apart from the update check you ask for and the optional `gh` check.
  No analytics, no account. Nothing about your files leaves the Mac.

Removal is one Rust module with one entry point, `src-tauri/src/remove.rs`. The rules are
in `src-tauri/src/rules.rs`, the never-touch list in `src-tauri/src/guard.rs`.

## Install

Download the latest `.dmg` from [Releases](https://github.com/RatulHasan/mac-cleaner/releases/latest),
open it and drag Mac Cleaner to Applications. Apple silicon, signed and notarised. After
that the app updates itself when you choose Check for Updates….

## Build it yourself

Needs Rust 1.101 or newer, Node (built with 24), pnpm and the Xcode Command Line Tools.

```sh
pnpm install
pnpm tauri dev
```

A development build on your real home folder scans and shows everything, but Review is a
rehearsal: its last button is off. To try removal, point the app at a pretend home:

```sh
python3 scripts/fixture-home.py /tmp/pretend-home      # about 0.5 GB on disk
MACCLEANER_HOME=/tmp/pretend-home pnpm tauri dev
```

With `MACCLEANER_HOME` set, nothing outside that folder can be removed, and "the Trash" is
a `.Trash` folder inside it.

`MACCLEANER_DEMO=<screen>[:dark|light]` opens one screen directly in a development build:
`first`, `scanning`, `clean`, `map`, `map-in`, `find`, `review`, `review-map`, `depth`,
`worktrees`, `settings`, `updates`, `panel`, and `done` (which removes for real, and only
on a pretend home).

## Check it

```sh
pnpm check                                         # typecheck, tests, fmt, clippy, cargo test
cd src-tauri && cargo run --example removal_demo   # removal, shown on a temp folder
```

`removal_demo` builds a small home in a temporary folder, prints the dry run, checks that
nothing changed, removes for real, and prints what is left. Every test of removal runs in
a temporary folder too. No test, script or command here deletes a real path.

Tile text is checked with numbers: `src/lib/tokens.test.ts` computes the WCAG contrast of
the name and size against every tile colour at its lightest point, for each kind, depth
and theme. The lowest is 5.67:1 (AA needs 4.5:1).

## Scan time

| Machine | macOS | Folder | Files | Size on disk | Time |
| --- | --- | --- | --- | --- | --- |
| MacBook Pro, Apple M4 Pro, 24 GB | 27.2.1 | home folder | 3,518,316 files in 412,085 folders | 298.4 GB | 14.7 to 15.1 s |

Measured on 26 December 2026 with `cargo run --release --example scan_time`, three runs,
file cache warm, run from a terminal without Full Disk Access (549 folders unreadable).
The scan counts allocated size, counts hard links once, stays on one volume and skips
cloud placeholders.

## Keys

| Key | Does |
| --- | --- |
| Arrows | Move between tiles |
| Enter | Go into the folder |
| Esc or ⌘[ | Clear the selection, then go out |
| Space | Quick Look |
| ⌘⌫ | Send the selection to Review |
| ⌘F | Find |
| ⌘R | Scan again |
| ⌘O | Scan another folder |
| ⌥⌘C | Copy the path |

## Updates

The app uses the Tauri updater with a signed feed. The feed address and public key are
compiled in by `pnpm release` ([RELEASE_GUIDE.md](RELEASE_GUIDE.md)); a build made any
other way has neither, and "Check for Updates…" says updates are not set up.

A development build also reads `MACCLEANER_UPDATE_FEED` and `MACCLEANER_UPDATE_PUBKEY`
at run time, so the check can be tried against a local stand-in.

## What was checked, and what was not

Looked at in the running app, on the pretend home: first run, Clean, Map, Find with
"Matches only", Review (rules, and map picks with refusals), a real removal through to
Done, Clean afterwards, Depth, Worktrees, Settings, the menu bar panel, and the update
check against a local stand-in feed. Dark and light.

Not checked:

- **The real Trash.** Moving to the Trash uses `NSFileManager`. Every run so far used the
  `.Trash` folder inside a pretend home, so that call has not been exercised.
- **Installing an update.** The check was tried; download, signature check and restart
  need a signed release bundle and were not.
- **Simulators.** The rule calls `xcrun simctl delete unavailable`. This Mac has no Xcode.
- **Docker.** Not installed here.
- **The menu bar meter on screen.** Its pixels are tested; it was not seen in a menu bar.
- **VoiceOver.** Each tile has a spoken label (name, size, share); it was not listened to.
- **Whole-Mac scan** and **Full Disk Access** granted to the app itself.
- **5,000 tiles.** The map was only looked at with a few hundred.

"Mac Cleaner" is a working name. Apple's guidelines discourage "Mac" in a third-party app
name, so it may have to change before it ships.

## Contributing

Bug reports, cleanup rules and fixes are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md)
first, above all the rules that do not bend. Anything that could make the app remove what
it should not goes through [SECURITY.md](SECURITY.md), not a public issue. What changed in
each version is in [CHANGELOG.md](CHANGELOG.md); how a release is made is in
[RELEASE_GUIDE.md](RELEASE_GUIDE.md).

## Licence

[MIT](LICENSE)
