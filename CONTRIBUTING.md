# Contributing to Mac Cleaner

Thank you for looking. Bug reports, new cleanup rules, fixes and design critique are all
welcome. For anything larger than a fix, open an issue first so the work is not wasted.

## Set up

Needs a Mac, Rust 1.101 or newer, Node 24, pnpm and the Xcode Command Line Tools.

```sh
pnpm install
python3 scripts/fixture-home.py /tmp/pretend-home     # about 0.5 GB
MACCLEANER_HOME=/tmp/pretend-home pnpm tauri dev
```

Work on the pretend home. With `MACCLEANER_HOME` set nothing outside that folder can be
removed, and "the Trash" is a `.Trash` folder inside it. A development build pointed at
your real home scans and shows everything but cannot remove.

`MACCLEANER_DEMO=<screen>[:dark|light]` opens one screen directly; the README lists them.

## Before you open a pull request

```sh
pnpm check     # typecheck, vitest, cargo fmt --check, clippy -D warnings, cargo test
```

CI runs the same command. Then run the app and look at what you changed, in dark and in
light. In the pull request say what you looked at and what you could not check.

## The rules that do not bend

This app removes files from people's computers. A change that weakens any of these will
not be merged, however useful it is otherwise.

1. **Nothing is removed without the Review screen and a button press.**
2. **Removal means the Trash.** Do not add a rule that deletes files directly. A test
   fails if one does.
3. **One door.** `src-tauri/src/remove.rs` is the only module that removes anything, and
   `remove::run` its only entry point. Do not remove files anywhere else.
4. **Every test of removal runs in a temporary folder.** No test, script or dev command
   may delete a real path on anyone's Mac.
5. **The never-touch list in `guard.rs` only grows.** System folders, app bundles,
   Keychains, Mail, Messages, Photos libraries, iCloud Drive, `.ssh`, `.gnupg`, `.env`
   files, the working files of a git checkout.
6. **Real paths.** Each path is resolved and checked against the allowed roots just
   before it is removed. Links are never followed.
7. **No `sudo`, no admin prompt, no helper tool, and never kill a process.** What needs
   admin is shown as "needs admin, not removed"; what is in use is skipped with the name
   of the app to quit.
8. **Tools run with fixed arguments** (`brew`, `git`, `gh`, `xcrun`, `docker`), never a
   built string, never through a shell.
9. **No network** beyond the update check and the optional `gh` check. No analytics.

### How the rules are kept

- **The safety guard.** `scripts/guard.mjs` reads the source on every `pnpm check` and
  fails if code outside `remove.rs` removes or moves a file, if anything outside
  `tools.rs` starts a program, or if it finds `sudo`, a shell, a killed process, a network
  call, a new dependency, a new window permission, an install script, or a CI workflow
  that asks for write access or secrets. It is a tripwire, so a dangerous change is seen
  in review; it does not prove code is safe.
- **If the guard stops honest work**, change the guard in the same pull request and say
  why. A new crate, for one, is added to its list with the reason it is needed.
- **Review.** `main` takes changes only through a pull request that passes Check. The
  removal code, the never-touch list, the rules, the scripts, the CI and the guard itself
  need the owner's review (`.github/CODEOWNERS`).
- **GitHub's own settings** (the rules on `main` and on release tags, releases that
  cannot be changed once published, read-only CI) are set by `pnpm protect`, which the
  owner runs. What it sets is written in `scripts/protect.mjs`.
- **CI has no secrets and no write access.** Releases are built and signed on the
  owner's Mac, never on GitHub, so a pull request cannot reach a signing key.

## Adding a cleanup rule

Rules live in `src-tauri/src/rules.rs`. A rule names exact places and how they are
removed. A good rule:

- names a folder whose contents the owning app rebuilds by itself, and says so in plain
  words in `after` ("Safari downloads pages again as you browse");
- is *Safe* only if losing it costs nothing but time. If a person could miss it, it is
  *Check first* or *Yours*, and is never ticked for them;
- uses `Method::Trash` or `Method::TrashContents`;
- comes with a test that builds the folder in a temp home and checks what is found.

Add the files the rule looks for to `scripts/fixture-home.py` so it shows up in the
pretend home.

## Code

- **Rust** owns everything that touches the disk. The window never gets a path it could
  remove by itself; it asks Rust.
- **TypeScript** is strict. Colours come from `src/lib/tokens.ts`, never a hex value in a
  component. New tile or text colours need a contrast test in `tokens.test.ts` (WCAG AA,
  4.5:1).
- **The interface** is monochrome; colour is for kinds of data and for danger (Apple's
  red). It should feel like a Mac app: system font, native control sizes, no web habits.
- Words on screen are plain. Say what happens, not what the code does.
- Comments explain why. Write none that repeat the line below them.

## Commits and pull requests

- Small commits, each leaving the app building, with a subject that says what changed
  for the person using it: `Clean: groups fold shut`.
- One topic per pull request. Add a line to `CHANGELOG.md` under the next version if the
  change is visible to people using the app.
- Screenshots must come from the pretend home, never from your own home folder.

## Reporting a problem

Use the issue forms. For anything that could make the app remove something it should not,
or reach outside the folders it is allowed in, follow [SECURITY.md](SECURITY.md) instead
of opening a public issue.

By contributing you agree that your work is released under the [MIT licence](LICENSE).
