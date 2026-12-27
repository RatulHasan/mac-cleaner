# Mac Cleaner

[![Check](https://github.com/RatulHasan/mac-cleaner/actions/workflows/ci.yml/badge.svg)](https://github.com/RatulHasan/mac-cleaner/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/RatulHasan/mac-cleaner)](https://github.com/RatulHasan/mac-cleaner/releases/latest)
[![MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

See where the space on your Mac went, and get it back without losing anything you care about.

Mac Cleaner measures your home folder (or the whole Mac), lists what is safe to remove,
and draws everything as a map you can walk through. Nothing is removed until you have
read the list and pressed the button.

<a href="https://www.youtube.com/watch?v=Cp1-mRpeYl8"><img src="docs/intro-poster.jpg" alt="Watch the one minute introduction to Mac Cleaner"></a>

**[Watch the one minute introduction](https://www.youtube.com/watch?v=Cp1-mRpeYl8)** on YouTube, or [the file here](docs/intro.mp4). Music: "Dreamer" by Kevin MacLeod
(incompetech.com), [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/map-light.png">
  <img src="docs/screenshots/map-dark.png" alt="The map: every folder in the home folder as a tile sized by the space it takes, coloured by kind of data">
</picture>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/clean-light.png">
  <img src="docs/screenshots/clean-dark.png" alt="Clean: what is safe to remove, in groups, with the total ready to free">
</picture>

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

## A look around

Every picture here is of a pretend home folder made by `scripts/fixture-home.py`.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/clean-dark.png" alt="Clean"><br><b>Clean.</b> What is safe to remove, grouped, with what happens after.</td>
    <td width="50%"><img src="docs/screenshots/clean-folded-dark.png" alt="Groups folded"><br><b>Groups folded.</b> A tick, a dash or an empty box says what is chosen inside.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/map-dark.png" alt="Map"><br><b>Map.</b> The home folder, each tile sized by the space it takes.</td>
    <td width="50%"><img src="docs/screenshots/map-in-dark.png" alt="Inside a folder"><br><b>Inside a folder.</b> Double-click to go in. Select a file to trash it or see its depth.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/find-dark.png" alt="Find"><br><b>Find.</b> By name, kind, size and age. "Matches only" redraws the map.</td>
    <td width="50%"><img src="docs/screenshots/depth-dark.png" alt="Depth"><br><b>Depth.</b> A large file under the folders that hold it, in 3D.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/review-dark.png" alt="Review"><br><b>Review.</b> Every path and how it is removed, before anything happens.</td>
    <td width="50%"><img src="docs/screenshots/confirm-dark.png" alt="One more question"><br><b>One more question.</b> The Review button only asks. This answer is what removes.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/review-map-dark.png" alt="What it refuses"><br><b>What it refuses.</b> Protected places are listed with the reason, and left alone.</td>
    <td width="50%"><img src="docs/screenshots/done-dark.png" alt="Done"><br><b>Done.</b> What moved to the Trash, and what did not and why.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/worktrees-dark.png" alt="Git worktrees"><br><b>Git worktrees.</b> Size, branch, last commit, merged or not. It only looks.</td>
    <td width="50%"><img src="docs/screenshots/settings-dark.png" alt="Settings"><br><b>Settings.</b> Appearance, menu bar meter, start at login, updates.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/first-dark.png" alt="First run"><br><b>First run.</b> One button, and what the app promises.</td>
    <td width="50%"><img src="docs/screenshots/updates-dark.png" alt="Updates"><br><b>Updates.</b> Checked only when you ask.</td>
  </tr>
</table>

<details>
<summary>In light</summary>
<br>
<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/clean-light.png" alt="Clean, light"><br>Clean</td>
    <td width="50%"><img src="docs/screenshots/map-light.png" alt="Map, light"><br>Map</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/map-in-light.png" alt="Inside a folder, light"><br>Inside a folder</td>
    <td width="50%"><img src="docs/screenshots/find-light.png" alt="Find, light"><br>Find</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/review-light.png" alt="Review, light"><br>Review</td>
    <td width="50%"><img src="docs/screenshots/confirm-light.png" alt="One more question, light"><br>One more question</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/depth-light.png" alt="Depth, light"><br>Depth</td>
    <td width="50%"><img src="docs/screenshots/worktrees-light.png" alt="Git worktrees, light"><br>Git worktrees</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/settings-light.png" alt="Settings, light"><br>Settings</td>
    <td width="50%"><img src="docs/screenshots/first-light.png" alt="First run, light"><br>First run</td>
  </tr>
</table>
</details>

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
open it and drag Mac Cleaner to Applications. One download for Apple silicon and Intel,
macOS 13 or newer, signed and notarised. After
that the app updates itself when you choose Check for Updates….

There is no release yet. Until the first one, [build it yourself](#build-it-yourself).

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

### The real app

```sh
pnpm install
pnpm tauri build --bundles app
open "src-tauri/target/release/bundle/macos/Mac Cleaner.app"
```

This makes the app people use, about 10 MB, in a few minutes. Drag it to Applications to
keep it. Know two things about it:

- **It removes for real.** Unlike a development build, its Review button moves what you
  ticked to the Trash on your own home folder. You can put things back from there.
- **It is not signed and does not update itself.** macOS runs it because you built it on
  this Mac; a copy sent to another Mac will be stopped by Gatekeeper. Signed, notarised
  releases are made by the maintainer and published on the Releases page.

The build folder takes about 1.2 GB. `cd src-tauri && cargo clean --release` gives it back.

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
compiled into official releases; a build you make yourself has neither, and "Check for
Updates…" says updates are not set up. An update is accepted only if its signature
matches that key, and the key to sign with is never on GitHub.

A development build also reads `MACCLEANER_UPDATE_FEED` and `MACCLEANER_UPDATE_PUBKEY`
at run time, so the check can be tried against a local stand-in.

## Status

No release yet. This is where things stand before the first one.

Seen working in the running app, on a pretend home, in dark and in light: first run, Clean,
Map, Find with "Matches only", Review (rules, and map picks with refusals), a removal
through to Done, Depth, Worktrees, Settings, the menu bar panel, and the update check
against a local stand-in feed.

Not yet verified, and where help is most useful:

- **The real Trash.** Moving to the Trash uses `NSFileManager`. Test runs use a `.Trash`
  folder inside a pretend home, so the real call still needs trying by hand.
- **Installing an update.** The check works; download, signature check and restart need a
  signed release.
- **Intel Macs.** Releases are universal and the Intel half compiles, but it has not been
  run on an Intel Mac.
- **Simulators.** The rule calls `xcrun simctl delete unavailable`; it needs a Mac with Xcode.
- **Docker.** The rule needs a Mac with Docker.
- **The menu bar meter.** Its pixels are tested; it has not been judged in a real menu bar.
- **VoiceOver.** Each tile has a spoken label (name, size, share); it has not been listened to.
- **Whole-Mac scan** with Full Disk Access granted to the app.
- **5,000 tiles.** The map has been used with a few hundred.

"Mac Cleaner" is a working name. Apple's guidelines discourage "Mac" in a third-party app
name, so it may change before the first release.

## Contributing

Bug reports, cleanup rules and fixes are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md)
first, above all the rules that do not bend. Anything that could make the app remove what
it should not goes through [SECURITY.md](SECURITY.md), not a public issue. What changed in
each version is in [CHANGELOG.md](CHANGELOG.md); how the code is laid out is in
[docs/architecture.md](docs/architecture.md).

## Licence

[MIT](LICENSE)
