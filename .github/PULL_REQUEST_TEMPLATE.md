## What changes

<!-- For the person using the app, in a sentence or two. Link the issue if there is one. -->

## How it was checked

- [ ] `pnpm check` passes
- [ ] Run and looked at on the pretend home, dark and light
- [ ] `CHANGELOG.md` has a line, if people using the app will notice

Looked at:

Not checked:

## If this touches removal

<!-- rules.rs, remove.rs, guard.rs. Delete this section otherwise. -->

- [ ] Removal still goes only through `remove::run`, to the Trash
- [ ] New tests run in a temporary folder
- [ ] Nothing on the never-touch list became reachable
- [ ] `scripts/guard.mjs` is unchanged, or the change to it is explained above
