// Tauri's updater signatures, read and checked in Node (scripts/release.mjs).
//
// A `.sig` and the `pubkey` in tauri.conf.json are base64 of minisign's text
// form. Its second line is the payload: two bytes of algorithm, the 8-byte
// key id, then the signature (64 bytes) or the public key (32).

import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const payload = (b64) => Buffer.from(Buffer.from(b64, "base64").toString("utf8").split("\n")[1] ?? "", "base64");

/** The key id a signature or public key names, as hex. */
export const keyId = (b64) => payload(b64).subarray(2, 10).toString("hex");

/**
 * Whether `sigB64` is a good signature of the file at `path` by `pubkeyB64`,
 * checked as the updater checks it (minisign-verify): the signature over the
 * file — over its BLAKE2b-512 for "ED", minisign's prehashed form, which
 * `tauri signer` writes — and the global signature over that signature and
 * the trusted comment.
 */
export function minisignVerifies(path, sigB64, pubkeyB64) {
  const lines = Buffer.from(sigB64, "base64").toString("utf8").split("\n");
  const sig = Buffer.from(lines[1] ?? "", "base64");
  const pub = payload(pubkeyB64);
  if (sig.length !== 74 || pub.length !== 42 || !sig.subarray(2, 10).equals(pub.subarray(2, 10))) return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub.subarray(10).toString("base64url") }, format: "jwk" });
  const file = readFileSync(path);
  const algorithm = sig.subarray(0, 2).toString("latin1");
  const message = algorithm === "ED" ? createHash("blake2b512").update(file).digest() : file;
  if (!verify(null, message, key, sig.subarray(10))) return false;
  const trusted = (lines[2] ?? "").replace(/^trusted comment: /, "");
  const global = Buffer.from(lines[3] ?? "", "base64");
  return verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, "utf8")]), key, global);
}
