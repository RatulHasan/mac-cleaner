#!/usr/bin/env node
// The safety guard: reads the source and fails if a change would let this app,
// its scripts or its CI do something destructive.
//
//     node scripts/guard.mjs [repo root]
//
// It is part of `pnpm check`, so it runs on every pull request. It reads text;
// it is a tripwire that makes a dangerous change visible in review, and it is
// not proof that code is safe. This file, and everything it protects, needs
// the owner's review to change (.github/CODEOWNERS).
//
// A rule that gets in the way of honest work is changed here, in the open, in
// the same pull request, with the reason.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2] ?? process.cwd();
const problems = [];
const fail = (file, line, why) => problems.push(`${file}${line ? `:${line}` : ""}  ${why}`);

const read = (path) => readFileSync(join(root, path), "utf8");
const list = (dir, keep) =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { recursive: true })
        .map((name) => join(dir, String(name)))
        .filter((path) => statSync(join(root, path)).isFile() && keep(path))
    : [];

/** The code on a line, without a trailing `//` comment. */
const code = (line) => {
  const at = line.indexOf("//");
  return at < 0 ? line : line.slice(0, at);
};

// ── Rust: what the app itself may do ───────────────────────────────────────

const RUST = "src-tauri/src";
const only = (file, ...names) => names.some((name) => file === `${RUST}/${name}`);

/** [pattern, files where it is allowed, what to say] */
const rustRules = [
  [/\bremove_dir_all\b/, [], "deletes a whole folder for good. Removal goes to the Trash, through remove::run"],
  [/\b(remove_file|remove_dir)\s*\(/, ["remove.rs"], "removes a file. Only remove.rs removes anything"],
  [/\b(fs::rename|trashItem\w*)\b/, ["remove.rs"], "moves a file away. Only remove.rs does that"],
  [/\bset_permissions\b/, [], "changes permissions on someone's files"],
  [/\b(Command::new|std::process|process::Command)\b/, ["tools.rs"], "starts a program. Only tools.rs does, with fixed arguments"],
  [/\.kill\s*\(|libc::kill\b|\b(killall|pkill)\b/, ["tools.rs"], "stops a process. The app never kills one (tools.rs may stop its own child)"],
  [/\bsudo\b|\bosascript\b|AuthorizationExecute|SMJobBless|with administrator privileges/, [], "asks for admin rights. The app never does"],
  [/\/bin\/(sh|bash|zsh|dash|env)\b/, [], "runs a shell. Tools are called directly, never through one"],
  [/\b(TcpStream|TcpListener|UdpSocket|reqwest|ureq|hyper|isahc|curl)\b/, [], "opens a network connection. Only the updater plugin and `gh` reach the network"],
];

for (const file of list(RUST, (path) => path.endsWith(".rs"))) {
  const lines = read(file).split("\n");
  const starts = only(file, "tools.rs", "rules.rs", "worktrees.rs");
  // Tests come last in each file and work in temporary folders; they need to
  // make and unmake files there.
  const tests = lines.findIndex((line) => line.trim() === "#[cfg(test)]");
  const shipped = tests < 0 ? lines : lines.slice(0, tests);
  shipped.forEach((line, i) => {
    for (const [pattern, allowed, why] of rustRules) {
      if (pattern.test(code(line)) && !only(file, ...allowed)) fail(file, i + 1, why);
    }
    if (starts && /["'](sh|bash|zsh|dash)["']/.test(code(line))) fail(file, i + 1, "names a shell where programs are started");
  });
}

// ── Dependencies: a new crate is a new way to reach the disk or the network ─

const CRATES = new Set([
  "tauri", "tauri-build", "tauri-plugin-updater", "tauri-plugin-autostart", "tauri-plugin-dialog",
  "serde", "serde_json", "rayon", "libc", "objc2-foundation", "tempfile",
]);
{
  const file = "src-tauri/Cargo.toml";
  let section = "";
  read(file).split("\n").forEach((line, i) => {
    const head = line.match(/^\[(.+)\]$/);
    if (head) return void (section = head[1]);
    if (!/(^|\.)(build-|dev-)?dependencies$/.test(section)) return;
    const name = line.match(/^([A-Za-z0-9_-]+)\s*=/)?.[1];
    if (name && !CRATES.has(name)) fail(file, i + 1, `new crate "${name}". Add it to CRATES in scripts/guard.mjs and say why it is needed`);
  });
}

const PACKAGES = new Set([
  "@tauri-apps/api", "react", "react-dom", "three", "zustand",
  "@tauri-apps/cli", "@types/react", "@types/react-dom", "@types/three", "@vitejs/plugin-react",
  "typescript", "vite", "vitest",
]);
{
  const file = "package.json";
  const pkg = JSON.parse(read(file));
  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const name of Object.keys(pkg[group] ?? {})) {
      if (!PACKAGES.has(name)) fail(file, 0, `new package "${name}". Add it to PACKAGES in scripts/guard.mjs and say why it is needed`);
    }
  }
  // These run on every contributor's machine at install time.
  for (const hook of ["preinstall", "install", "postinstall", "prepare", "prepublish", "preprepare", "postprepare"]) {
    if (pkg.scripts?.[hook]) fail(file, 0, `"${hook}" script runs on install. Not allowed`);
  }
  for (const [name, line] of Object.entries(pkg.scripts ?? {})) {
    if (/\bsudo\b|\brm\s+-|\bcurl\b|\bwget\b/.test(line)) fail(file, 0, `script "${name}" removes files, downloads or asks for admin`);
  }
}

// ── The window: it may call the app's own commands and nothing else ────────

const PERMISSIONS = new Set(["core:event:default", "core:window:allow-start-dragging", "core:window:allow-set-theme"]);
for (const file of list("src-tauri/capabilities", (path) => path.endsWith(".json"))) {
  for (const permission of JSON.parse(read(file)).permissions ?? []) {
    const name = typeof permission === "string" ? permission : permission.identifier;
    if (!PERMISSIONS.has(name)) fail(file, 0, `new window permission "${name}". The window gets no file, shell or network access`);
  }
}

for (const file of list("src", (path) => /\.(ts|tsx)$/.test(path) && !/\.test\./.test(path))) {
  read(file).split("\n").forEach((line, i) => {
    if (/\b(fetch|eval|importScripts)\s*\(|\bnew Function\b|\b(XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/.test(code(line))) {
      fail(file, i + 1, "the window reaches the network or runs built code. It may only call the app's commands");
    }
  });
}

// ── Scripts and CI: what runs on a contributor's Mac and on GitHub ─────────

/**
 * How many deleting calls each script has today. A new one has to be counted here.
 * release.mjs is the maintainer's own release script; it is not in the repository.
 */
const DELETES = { "scripts/release.mjs": 5, "scripts/fixture-home.py": 1 };
const deleting = /\b(rmSync|rmdirSync|unlinkSync|rm|unlink|rmdir|rmtree|removedirs)\b\s*\(|\bos\.remove\s*\(|\brmSync\b/g;

for (const file of list("scripts", (path) => path !== "scripts/guard.mjs")) {
  const text = read(file);
  text.split("\n").forEach((line, i) => {
    if (/\bsudo\b/.test(line)) fail(file, i + 1, "asks for admin rights");
    if (/\brm\s+-[a-zA-Z]*[rf]/.test(line)) fail(file, i + 1, "runs rm. Scripts remove only what they made, by exact path, with the language's own call");
    if (/\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(line)) fail(file, i + 1, "pipes a download into a shell");
  });
  const count = (text.match(deleting) ?? []).length;
  if (count !== (DELETES[file] ?? 0)) {
    fail(file, 0, `${count} deleting calls, ${DELETES[file] ?? 0} expected. Check each removes only what the script made, then update DELETES in scripts/guard.mjs`);
  }
}

for (const file of list(".github/workflows", (path) => /\.ya?ml$/.test(path))) {
  const text = read(file);
  if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(text)) fail(file, 0, "must start from `permissions: contents: read`");
  text.split("\n").forEach((line, i) => {
    const at = i + 1;
    if (/\bpull_request_target\b|\bworkflow_run\b/.test(line)) fail(file, at, "runs with the repository's secrets on code from a fork");
    if (/:\s*write\b|write-all/.test(line)) fail(file, at, "gives the job write access");
    if (/\bsecrets\./.test(line)) fail(file, at, "uses a secret. Releases are made on the owner's Mac, not in CI");
    if (/\bsudo\b|\brm\s+-[a-zA-Z]*[rf]|\b(curl|wget)\b.*\|\s*(sudo\s+)?(ba|z)?sh\b/.test(line)) fail(file, at, "asks for admin, runs rm or pipes a download into a shell");
  });
}

// ── The answer ─────────────────────────────────────────────────────────────

if (problems.length) {
  console.error(`Safety guard: ${problems.length} problem${problems.length === 1 ? "" : "s"}\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("\nThe rules are in CONTRIBUTING.md, under \"The rules that do not bend\".");
  process.exit(1);
}
console.log("Safety guard: nothing destructive found.");
