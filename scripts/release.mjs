// A release when someone else holds the Apple Developer ID.
//
// This Mac has the updater key (.env.release) but no Apple certificate. The person who
// has one signs, notarises and staples; everything either side of that is here.
//
//   pnpm release [signed.dmg]
//     Each run does the next step for this version, then prints the checklist and what
//     to do next. Running it again is always safe: it reads where the version stands
//     from release/<version>/ and never repeats a finished step. In order:
//       1. prepare: needs a CHANGELOG.md section for the version; pnpm check, then the release app, zipped for the signer with
//          SIGNING.md, in release/<version>/handoff/;
//       2. wait for the signed DMG. Put it in release/<version>/signed/ or pass it;
//       3. finish: checks the DMG, then writes release/<version>/upload/: the DMG, the
//          update bundle, its signature and latest.json (the update feed);
//       4. publish: after asking, makes the GitHub release with those four files.
//
//   pnpm release:key        makes the updater key, once
//   pnpm release:prepare    step 1 only, again for the same version
//   pnpm release:finish <signed.dmg | .dmg.zip>   step 3 only
//
// The version is package.json's; tauri.conf.json, Cargo.toml and Cargo.lock follow it,
// after asking.
//
// `finish` refuses anything that would reach people broken: a DMG or app that is not
// Developer ID signed and notarised, another version or bundle id, no hardened runtime,
// a different updater key. The update bundle is made from the signed app inside the DMG,
// never from a local build, so an update is the same bytes as a new install.
//
// A release build removes for real. Only debug builds rehearse on a real home.

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseEnv } from "node:util";

import { keyId, minisignVerifies } from "./minisign.mjs";

const root = resolve(import.meta.dirname, "..");
const ENV_FILE = ".env.release";
const KEY_FILE = ".updater-key";
const CRATE = "mac-cleaner";

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
// codesign and spctl write their reports to stderr.
const report = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}` };
};

let title = "Mac Cleaner release";
let notifyOnEnd = false;
// A notification when a long step ends, so the next one is not missed.
function notify(message) {
  if (!notifyOnEnd || !process.stdout.isTTY) return;
  spawnSync("osascript", ["-e", `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`]);
}
const fail = (message) => {
  console.error(`\n✗ ${message}`);
  notify(`Stopped: ${message.split("\n")[0]}`);
  process.exit(1);
};
const step = (message) => console.log(`• ${message}`);

async function askYes(question) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+D or Ctrl+C at the prompt is a no.
  const answer = (await rl.question(`${question} [y/N] `).catch(() => "")).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

if (process.platform !== "darwin") fail("Releases are made on a Mac.");

const [command, ...args] = process.argv.slice(2);
if (command === "key") {
  makeKey();
  process.exit(0);
}

await syncVersion();
const conf = JSON.parse(readFileSync(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const VERSION = conf.version;
const IDENTIFIER = conf.identifier;
const PRODUCT = conf.productName;
const APP = `${PRODUCT}.app`;
const BINARY = conf.mainBinaryName ?? CRATE;
const ARCH = process.arch === "arm64" ? "aarch64" : "x86_64";
// No spaces in what is uploaded: GitHub turns them into dots.
const SLUG = PRODUCT.replace(/\s+/g, "");
const DMG_NAME = `${SLUG}_${VERSION}_${ARCH}.dmg`;
const TARBALL = `${SLUG}_${VERSION}_${ARCH}.app.tar.gz`;
const ZIP_NAME = `${SLUG}_${VERSION}_unsigned.zip`;
const TAG = `v${VERSION}`;
const out = join(root, "release", VERSION);
const handoffDir = join(out, "handoff");
const signedDir = join(out, "signed");
const uploadDir = join(out, "upload");
const publishedStamp = join(out, "published");
title = `${PRODUCT} ${VERSION} release`;

/** This version's section of CHANGELOG.md: the release text and the in-app update note. */
function changelog() {
  const text = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  const start = text.split("\n").findIndex((line) => line.startsWith(`## [${VERSION}]`));
  if (start < 0) fail(`CHANGELOG.md has no "## [${VERSION}]" section. Write what changed first.`);
  const rest = text.split("\n").slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const body = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  if (!body) fail(`The ${VERSION} section of CHANGELOG.md is empty.`);
  return body;
}

/** owner/name of the GitHub repo this checkout pushes to. */
function repo() {
  const url = run("git", ["remote", "get-url", "origin"], { cwd: root }).trim();
  const found = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1];
  if (!found) fail(`origin (${url}) is not a GitHub repo; set MACCLEANER_UPDATE_FEED and MACCLEANER_DOWNLOAD_BASE in ${ENV_FILE}.`);
  return found;
}

/**
 * The updater key and where updates are found. From .env.release; a value exported in
 * the shell wins. Without a feed of its own, the feed is the GitHub release's latest.json.
 */
function releaseEnv() {
  const path = join(root, ENV_FILE);
  const file = existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {};
  const get = (name) => (process.env[name] || file[name] || "").trim();
  const env = {
    privateKey: get("TAURI_SIGNING_PRIVATE_KEY"),
    password: get("TAURI_SIGNING_PRIVATE_KEY_PASSWORD"),
    pubkey: get("MACCLEANER_UPDATE_PUBKEY"),
    feed: get("MACCLEANER_UPDATE_FEED"),
    base: get("MACCLEANER_DOWNLOAD_BASE"),
  };
  if (!env.privateKey || !env.pubkey) {
    fail(
      `No updater key. Without it this version could never update itself.\n` +
        `  1. pnpm release:key   (once; choose a password and keep a backup of ${KEY_FILE})\n` +
        `  2. It prints the lines to put in ${ENV_FILE}. Neither file is ever committed.\n` +
        `  Then run pnpm release again.`,
    );
  }
  env.feed ||= `https://github.com/${repo()}/releases/latest/download/latest.json`;
  env.base ||= `https://github.com/${repo()}/releases/download/${TAG}`;
  return env;
}

function makeKey() {
  const key = join(root, KEY_FILE);
  if (existsSync(key)) fail(`${KEY_FILE} is already here. A new key would cut off every install made with the old one.`);
  const made = spawnSync("pnpm", ["exec", "tauri", "signer", "generate", "-w", key], { cwd: root, stdio: "inherit" });
  if (made.status !== 0 || !existsSync(`${key}.pub`)) fail("tauri signer generate did not make a key.");
  console.log(`\n✓ Key made. Put these three lines in ${ENV_FILE} (never committed):\n`);
  console.log(`TAURI_SIGNING_PRIVATE_KEY=${readFileSync(key, "utf8").trim()}`);
  console.log(`TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<the password you just chose>`);
  console.log(`MACCLEANER_UPDATE_PUBKEY=${readFileSync(`${key}.pub`, "utf8").trim()}`);
  console.log(`\nBack up ${KEY_FILE} and the password somewhere safe. A lost key means installed copies can never update.`);
}

// package.json holds the version; the other three follow it, after asking.
async function syncVersion() {
  const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) fail(`package.json version ${version} is not x.y.z.`);
  const confPath = join(root, "src-tauri/tauri.conf.json");
  const cargoPath = join(root, "src-tauri/Cargo.toml");
  const confText = readFileSync(confPath, "utf8");
  const cargoText = readFileSync(cargoPath, "utf8");
  const confVersion = JSON.parse(confText).version;
  // The first version line inside [package], not a dependency's.
  const cargoLine = /^(\[package\][^[]*?^version\s*=\s*")([^"]*)(")/m;
  const cargoVersion = cargoText.match(cargoLine)?.[2];
  if (cargoVersion === undefined) fail("No [package] version in src-tauri/Cargo.toml.");
  if (confVersion === version && cargoVersion === version) return;

  console.log(`package.json is ${version}, but:`);
  if (confVersion !== version) console.log(`  src-tauri/tauri.conf.json   ${confVersion}`);
  if (cargoVersion !== version) console.log(`  src-tauri/Cargo.toml        ${cargoVersion}`);
  if (!(await askYes(`Set tauri.conf.json, Cargo.toml and Cargo.lock to ${version}?`))) {
    fail("Nothing changed. The release uses the version in tauri.conf.json, so they must match.");
  }
  // Text replacement keeps each file's formatting as it is.
  if (confVersion !== version) writeFileSync(confPath, confText.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`));
  if (cargoVersion !== version) writeFileSync(cargoPath, cargoText.replace(cargoLine, `$1${version}$3`));
  const lock = spawnSync("cargo", ["update", "-p", CRATE, "--offline"], { cwd: join(root, "src-tauri"), encoding: "utf8" });
  if (lock.status !== 0) fail(`cargo update -p ${CRATE} failed; tauri.conf.json and Cargo.toml are already ${version}:\n${lock.stderr}`);
  console.log(`✓ Version ${version} in tauri.conf.json, Cargo.toml and Cargo.lock. Commit them before the release.\n`);
}

function prepare() {
  const env = releaseEnv();
  changelog();
  const dirty = run("git", ["status", "--porcelain"], { cwd: root }).trim();
  if (dirty) fail(`Commit or stash first; a release is built from what is in git:\n${dirty}`);

  step("pnpm check: types, tests, fmt, clippy");
  if (spawnSync("pnpm", ["check"], { cwd: root, stdio: "inherit" }).status !== 0) fail("pnpm check failed. Nothing was built.");

  step(`Building ${PRODUCT} ${VERSION} (${IDENTIFIER}), release`);
  const build = spawnSync("pnpm", ["exec", "tauri", "build", "--bundles", "app"], {
    cwd: root,
    stdio: "inherit",
    // The app compiles these two in (src-tauri/src/updates.rs).
    env: { ...process.env, MACCLEANER_UPDATE_FEED: env.feed, MACCLEANER_UPDATE_PUBKEY: env.pubkey },
  });
  if (build.status !== 0) fail("tauri build failed.");

  const app = join(root, "src-tauri/target/release/bundle/macos", APP);
  if (!existsSync(app)) fail(`No ${app} after the build.`);
  const plistVersion = run("defaults", ["read", join(app, "Contents/Info.plist"), "CFBundleShortVersionString"]).trim();
  if (plistVersion !== VERSION) fail(`Built app says ${plistVersion}, tauri.conf.json says ${VERSION}.`);
  const binary = readFileSync(join(app, "Contents/MacOS", BINARY));
  if (!binary.includes(Buffer.from(env.pubkey))) fail("The updater public key is not in the built app; it could never verify an update.");
  if (!binary.includes(Buffer.from(env.feed))) fail("The update feed address is not in the built app.");

  rmSync(handoffDir, { recursive: true, force: true });
  mkdirSync(handoffDir, { recursive: true });
  // ditto keeps symlinks and permissions; a Finder-style zip can break a bundle.
  run("ditto", ["-c", "-k", "--keepParent", app, join(handoffDir, ZIP_NAME)]);
  writeFileSync(join(handoffDir, "SIGNING.md"), signingGuide());
  mkdirSync(signedDir, { recursive: true });
  console.log(`\n✓ Send everything in ${handoffDir}`);
  console.log(`  Ask for ${DMG_NAME} back, signed, notarised and stapled.`);
}

function signingGuide() {
  return `# Signing ${PRODUCT} ${VERSION}

Thank you for signing this. It needs a **Developer ID Application** certificate and
notarisation credentials. Run from the folder holding these files. Replace \`IDENTITY\`
with the certificate's full name, for example
\`Developer ID Application: Company (TEAMID)\`, and \`PROFILE\` with your stored
notarytool profile.

\`\`\`sh
ditto -x -k ${ZIP_NAME} .
xattr -cr "${APP}"

# 1. The app: hardened runtime and a secure timestamp. No entitlements are needed.
codesign --force --options runtime --timestamp --sign "IDENTITY" "${APP}"
codesign --verify --deep --strict --verbose=2 "${APP}"

# 2. The disk image (app plus an Applications shortcut).
mkdir dmg && cp -R "${APP}" dmg/ && ln -s /Applications dmg/Applications
hdiutil create -volname "${PRODUCT}" -srcfolder dmg -ov -format UDZO ${DMG_NAME}
codesign --force --timestamp --sign "IDENTITY" ${DMG_NAME}

# 3. Notarise and staple. Use a stored notarytool profile, or
#    --apple-id / --team-id / --password (an app-specific password).
xcrun notarytool submit ${DMG_NAME} --keychain-profile PROFILE --wait
xcrun stapler staple ${DMG_NAME}
spctl -a -vvv -t install ${DMG_NAME}   # must say: Notarized Developer ID
\`\`\`

Send back only **${DMG_NAME}**. Please do not rebuild, rename or change the app: the
version (${VERSION}) and bundle id (${IDENTIFIER}) must stay as they are.
`;
}

// A zipped DMG is unpacked into `into`; it must hold exactly one .dmg.
function unzipDmg(zip, into) {
  step(`Unzipping ${basename(zip)}`);
  const r = spawnSync("ditto", ["-x", "-k", zip, into], { encoding: "utf8" });
  if (r.status !== 0) fail(`Could not unzip ${zip}:\n${r.stderr}`);
  const dmgs = readdirSync(into, { recursive: true }).filter(
    (p) => p.endsWith(".dmg") && !p.split("/").some((part) => part === "__MACOSX" || part.startsWith("._")),
  );
  if (dmgs.length !== 1) fail(`${basename(zip)} must hold exactly one .dmg; it holds ${dmgs.length}.`);
  return join(into, dmgs[0]);
}

function finish(dmgArg) {
  if (!dmgArg) fail("usage: pnpm release:finish <signed.dmg or .dmg.zip>");
  const env = releaseEnv();
  const given = resolve(dmgArg);
  if (!existsSync(given)) fail(`No file at ${given}`);
  const unzipped = given.endsWith(".zip") ? mkdtempSync(join(tmpdir(), "maccleaner-signed-")) : null;
  const work = mkdtempSync(join(tmpdir(), "maccleaner-release-"));
  process.on("exit", () => {
    if (unzipped) rmSync(unzipped, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  });
  const dmg = unzipped ? unzipDmg(given, unzipped) : given;

  step("Checking the DMG: signature, notarisation, stapled ticket");
  const dmgSign = report("codesign", ["-dv", "--verbose=2", dmg]);
  if (!dmgSign.ok || !/Authority=Developer ID Application/.test(dmgSign.text)) fail(`DMG is not Developer ID signed:\n${dmgSign.text}`);
  const dmgGate = report("spctl", ["-a", "-vvv", "-t", "install", dmg]);
  if (!dmgGate.ok || !/Notarized Developer ID/.test(dmgGate.text)) fail(`Gatekeeper refuses the DMG:\n${dmgGate.text}`);
  if (!report("xcrun", ["stapler", "validate", dmg]).ok) fail("The DMG has no stapled notarisation ticket (xcrun stapler staple).");
  const team = dmgSign.text.match(/TeamIdentifier=(\S+)/)?.[1];

  const mount = join(work, "mount");
  mkdirSync(mount);
  run("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, dmg]);
  const app = join(work, APP);
  let found = false;
  try {
    found = existsSync(join(mount, APP));
    if (found) cpSync(join(mount, APP), app, { recursive: true, verbatimSymlinks: true });
  } finally {
    run("hdiutil", ["detach", mount]);
  }
  if (!found) fail(`The DMG has no ${APP}.`);

  step(`Checking ${APP}: identity, version, hardened runtime, updater key`);
  const plist = (key) => run("defaults", ["read", join(app, "Contents/Info.plist"), key]).trim();
  if (plist("CFBundleIdentifier") !== IDENTIFIER) fail(`App is ${plist("CFBundleIdentifier")}, expected ${IDENTIFIER}.`);
  if (plist("CFBundleShortVersionString") !== VERSION) fail(`App is ${plist("CFBundleShortVersionString")}, tauri.conf.json is ${VERSION}.`);
  const appSign = report("codesign", ["-dv", "--verbose=4", app]);
  if (!/flags=0x10000\(runtime\)/.test(appSign.text)) fail("The app is not signed with the hardened runtime.");
  if (team && !appSign.text.includes(`TeamIdentifier=${team}`)) fail("The app and the DMG are signed by different teams.");
  const deep = report("codesign", ["--verify", "--deep", "--strict", app]);
  if (!deep.ok) fail(`Deep signature check failed:\n${deep.text}`);
  const binary = readFileSync(join(app, "Contents/MacOS", BINARY));
  if (!binary.includes(Buffer.from(env.pubkey))) fail("The app was built with a different updater public key; it could never verify an update.");
  if (!binary.includes(Buffer.from(env.feed))) fail(`The app does not ask ${env.feed} for updates.`);

  // The ticket on the DMG covers the app, but a copy that leaves the DMG (an update)
  // has to carry its own, or Gatekeeper must reach Apple to check it.
  step("Stapling the notarisation ticket to the app");
  const staple = report("xcrun", ["stapler", "staple", app]);
  if (!staple.ok) fail(`Could not staple the app (was it notarised as part of the DMG?):\n${staple.text}`);
  const gate = report("spctl", ["-a", "-vv", "-t", "exec", app]);
  if (!gate.ok || !/Notarized Developer ID/.test(gate.text)) fail(`Gatekeeper refuses the app:\n${gate.text}`);

  rmSync(uploadDir, { recursive: true, force: true });
  mkdirSync(uploadDir, { recursive: true });
  const tarball = join(uploadDir, TARBALL);
  step("Packing the update bundle and signing it with the updater key");
  // No AppleDouble (._*) files: they would land inside the installed bundle.
  run("tar", ["--no-xattrs", "-czf", tarball, "-C", work, APP], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  const sign = spawnSync("pnpm", ["exec", "tauri", "signer", "sign", tarball], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: env.privateKey, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: env.password },
  });
  if (sign.status !== 0 || !existsSync(`${tarball}.sig`)) fail(`tauri signer sign failed. Is the key and its password right in ${ENV_FILE}?\n${sign.stderr}`);
  const signature = readFileSync(`${tarball}.sig`, "utf8").trim();
  if (keyId(signature) !== keyId(env.pubkey)) fail("The .sig was made with a different key than the app's updater pubkey.");
  if (!minisignVerifies(tarball, signature, env.pubkey)) fail("The .sig does not verify; installs would refuse this update.");

  // The feed the installed app reads (Tauri's static form).
  const feed = {
    version: VERSION,
    notes: changelog(),
    pub_date: new Date().toISOString(),
    platforms: { [`darwin-${ARCH}`]: { signature, url: `${env.base}/${TARBALL}` } },
  };
  writeFileSync(join(uploadDir, "latest.json"), `${JSON.stringify(feed, null, 2)}\n`);
  copyFileSync(dmg, join(uploadDir, DMG_NAME));
  console.log(`\n✓ Ready in ${uploadDir}`);
  console.log(`  Signed by ${team ?? "Developer ID"}; ${basename(dmg)} checked and notarised.`);
}

const uploads = () => [DMG_NAME, TARBALL, `${TARBALL}.sig`, "latest.json"].map((name) => join(uploadDir, name));

async function publish() {
  const name = repo();
  const view = report("gh", ["repo", "view", name, "--json", "visibility", "--jq", ".visibility"]);
  if (!view.ok) fail(`gh cannot reach ${name}. Run gh auth login.\n${view.text}`);
  if (view.text.trim() !== "PUBLIC") {
    console.log(`\n! ${name} is ${view.text.trim().toLowerCase()}. Only people with access to the repo can download this`);
    console.log("  release, and installed copies cannot read the update feed. Make the repo public, or host");
    console.log(`  the files elsewhere and set MACCLEANER_UPDATE_FEED and MACCLEANER_DOWNLOAD_BASE in ${ENV_FILE}.`);
  }
  const head = run("git", ["rev-parse", "HEAD"], { cwd: root }).trim();
  console.log(`\nGitHub release ${TAG} in ${name}, at ${head.slice(0, 7)}, with:`);
  for (const file of uploads()) console.log(`  ${basename(file)}`);
  if (!(await askYes(`Publish it now? Installed copies will be offered ${VERSION}.`))) return false;
  const made = spawnSync("gh", ["release", "create", TAG, ...uploads(), "--repo", name, "--target", head, "--title", `${PRODUCT} ${VERSION}`, "--notes", changelog()], {
    cwd: root,
    stdio: "inherit",
  });
  if (made.status !== 0) fail("gh release create failed. Nothing was recorded; fix it and run pnpm release again.");
  writeFileSync(publishedStamp, `${new Date().toISOString()}\n`);
  return true;
}

// Where this version stands, read from release/<version>/ alone.
function progress() {
  return {
    handoff: existsSync(join(handoffDir, ZIP_NAME)),
    ready: uploads().every(existsSync),
    published: existsSync(publishedStamp),
    // The DMG as sent, or zipped (mail and chat apps often zip it).
    signed: [DMG_NAME, `${DMG_NAME}.zip`].map((name) => join(signedDir, name)).find(existsSync),
  };
}

function nextStep(p) {
  if (p.published) return "done";
  if (p.signed && !p.ready) return "finish";
  if (!p.handoff) return "prepare";
  if (!p.ready) return "wait";
  return "publish";
}

function checklist(p) {
  const next = nextStep(p);
  const rows = [
    [true, null, "Version", `${VERSION} in package.json, tauri.conf.json and Cargo.toml`],
    [p.handoff, "prepare", "Built", "checks passed, the app zipped for the signer"],
    [p.ready, p.signed ? "finish" : "wait", "Signed", "signed DMG checked, update bundle and feed made"],
    [p.published, "publish", "Published", `GitHub release ${TAG}`],
  ];
  console.log(`\n${PRODUCT} ${VERSION}`);
  for (const [done, key, name, what] of rows) console.log(`  ${done ? "✓" : key === next ? "→" : "·"} ${name.padEnd(10)} ${what}`);
  console.log("");
  const say = (lines) => lines.forEach((line, i) => console.log(`${i ? "      " : "Next: "}${line}`));
  if (next === "prepare") say(["pnpm release   (runs the checks, then builds the app for the signer; several minutes)"]);
  if (next === "wait") {
    say([
      `Send everything in release/${VERSION}/handoff/ to the signer.`,
      `When ${DMG_NAME} comes back, put it in release/${VERSION}/signed/`,
      "and run pnpm release (or: pnpm release <that dmg>).",
    ]);
  }
  if (next === "finish") say(["pnpm release   (checks the signed DMG, makes the update bundle and feed)"]);
  if (next === "publish") say(["pnpm release   (asks, then makes the GitHub release)"]);
  if (next === "done") console.log(`✓ ${VERSION} is out. Next release: raise version in package.json, then pnpm release.`);
  return next;
}

async function release(dmgArg) {
  const before = progress();
  const next = dmgArg ? "finish" : nextStep(before);
  notifyOnEnd = next === "prepare" || next === "finish";
  if (next === "finish") finish(dmgArg ?? before.signed);
  else if (next === "prepare") prepare();
  else if (next === "publish") {
    checklist(before);
    await publish();
  }
  const then = checklist(progress());
  const told = { prepare: "pnpm release builds the app", wait: "send the handoff; wait for the signed DMG", finish: "pnpm release checks the DMG", publish: "pnpm release publishes", done: "all done" };
  notify(`Step passed. Next: ${told[then]}.`);
}

if (command === "prepare") prepare();
else if (command === "finish") finish(args[0]);
else if (command === undefined || command.endsWith(".dmg") || command.endsWith(".zip")) await release(command);
else fail("usage: node scripts/release.mjs [signed.dmg | signed.dmg.zip] | key | prepare | finish <signed.dmg | signed.dmg.zip>");
