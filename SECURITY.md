# Security

Mac Cleaner removes files, so a bug here can cost someone their data. Reports are taken
seriously.

## What counts

- The app removing, or offering to remove, anything on the never-touch list (system
  folders, app bundles, Keychains, Mail, Messages, Photos libraries, iCloud Drive,
  `.ssh`, `.gnupg`, `.env` files, working files of a git checkout).
- Removal that skips the Review screen or its confirmation.
- A path, link or file name that makes the app act outside the folders it is allowed in.
- Anything removed for good instead of going to the Trash, other than a ticked Trash row.
- A way to make the app run a command it was not meant to run.
- An update that installs without a valid signature.
- Scan data leaving the Mac.

## How to report

Do not open a public issue. Use **Security → Report a vulnerability** on this repository
(GitHub's private reporting). Include the version, the macOS version, what you did, what
happened, and a folder layout that reproduces it if you can make one with
`scripts/fixture-home.py` or by hand in a temporary folder.

A fix for a data-loss bug goes out as its own
release, and the report is credited unless you ask otherwise.

## Supported versions

Only the latest release gets fixes. The app updates itself when asked, so staying current
is one click.
