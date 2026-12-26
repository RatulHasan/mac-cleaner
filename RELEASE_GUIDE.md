# Releasing Mac Cleaner

One command, run again after each step:

```sh
pnpm release
```

It does the next step for the version in `package.json`, then prints a checklist
(`✓` done, `→` next, `·` later) and a `Next:` line. Everything it makes is in
`release/<version>/`, which is never committed. Running it twice never repeats a
finished step.

The release is split in two because signing happens on another Mac: this one has the
updater key, the signer has the Apple Developer ID.

## Once, before the first release

```sh
pnpm release:key
```

Choose a password. It writes `.updater-key` and prints three lines; put them in a new
file `.env.release`. Both are ignored by git. **Back up the key and its password.**
Installed copies trust only this key: lose it and they can never update.

Updates and downloads are served from this repo's GitHub releases, so the repo must be
public before the first release, or the app's "Check for Updates…" cannot read the feed.
To host the files elsewhere, add to `.env.release`:

```sh
MACCLEANER_UPDATE_FEED=https://example.com/mac-cleaner/latest.json
MACCLEANER_DOWNLOAD_BASE=https://example.com/mac-cleaner/0.2.0
```

## Each release

1. Raise `version` in `package.json`. Write the `## [<version>] - <date>` section of
   `CHANGELOG.md`: it becomes the GitHub release text and the in-app update note.
   Commit everything.
2. `pnpm release`. If `tauri.conf.json` or `Cargo.toml` hold another version it asks,
   then sets them; commit that and run it again. It then runs `pnpm check`, builds the
   release app and writes `release/<version>/handoff/`:
   - `MacCleaner_<version>_unsigned.zip`, the app
   - `SIGNING.md`, the exact commands for the signer
3. Send both files to the signer. They send back
   `MacCleaner_<version>_aarch64.dmg`: signed, notarised, stapled.
4. Put the DMG (zipped is fine) in `release/<version>/signed/` and run `pnpm release`,
   or `pnpm release ~/Downloads/that.dmg`. It checks the DMG and writes
   `release/<version>/upload/`:
   - the DMG, for new installs
   - `MacCleaner_<version>_aarch64.app.tar.gz` and its `.sig`, the update
   - `latest.json`, the feed installed copies read
5. `pnpm release` once more. It shows what will be published and asks. On `y` it makes
   the GitHub release `v<version>` with the four files and records
   `release/<version>/published`.

## What the checks refuse

Before building: no changelog section for the version, uncommitted changes, a failing `pnpm check`, no updater key.

On the signed DMG: not Developer ID signed, not notarised, no stapled ticket, no
`Mac Cleaner.app` inside, another bundle id or version, no hardened runtime, app and DMG
signed by different teams, a different updater key or feed address than this Mac's.

The update bundle is packed from the signed app inside the DMG, never from the local
build, so an update is the same bytes as a new install. Its signature is checked against
the public key before anything is written to `upload/`.

## Good to know

- A release build removes for real (to the Trash). Only debug builds rehearse on a real
  home folder.
- The build is for this Mac's processor (`aarch64` on Apple silicon).
- `pnpm release:prepare` rebuilds the handoff for the same version;
  `pnpm release:finish <dmg>` runs the DMG step alone.
- After a release build, `cargo clean --release` in `src-tauri` gives back several GB.
