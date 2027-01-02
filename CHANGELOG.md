# Changelog

What changed in each version, written for the people who use the app. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Each version's section becomes the text of its GitHub release and of the in-app update
note.

## [0.1.0] - Unreleased

The first version.

### Added

- **Clean.** App caches, logs, Xcode data, build output, package caches, browser caches,
  local AI models, the Trash, large old downloads, iOS backups and Docker, each with its
  size, what happens after, and how careful to be. Groups fold shut with a click.
- **Map.** A treemap of the home folder or the whole Mac that fills in while the scan
  runs, coloured by kind of data.
- **Find.** By name or path, kind, size and age, combined.
- **Review.** One screen that lists every path before anything is removed, and asks once
  more before it does.
- **Depth.** A large file shown in 3D as stacked layers, one for each parent folder.
- **Git worktrees.** Size, branch, last commit and whether it is merged. Read only.
- **Menu bar meter** of used, can be freed and free. Optional.
- **Updates**, checked only when asked and installed only on Install.
- Dark and light themes, full keyboard control, VoiceOver labels on every tile.

### Safety

- Everything removed goes to the Trash, so it can be put back. The one exception is
  emptying the Trash itself, which happens only if its row is ticked.
- System folders, app bundles, Keychains, Mail, Messages, Photos libraries, iCloud Drive,
  `.ssh`, `.gnupg`, `.env` files and the working files of git checkouts are never touched.
- Cache folders of JetBrains IDEs and Android Studio are left alone: they also hold Local
  History, the only copy of earlier versions of your files.
- Every path is resolved and checked again just before removal; links that lead out of
  the allowed folders are refused.
- No `sudo`, no helper tool, no analytics, no account. The only network use is the update
  check and the optional `gh` check for worktrees.
