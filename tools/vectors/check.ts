// Checks the Minimal Sync test vectors.
//
//   node tools/vectors/check.ts          Offline: checks spec/vectors/vectors.json is up to date,
//                                        then re-derives every expected result with WebCrypto
//                                        (a second implementation, independent of node:crypto).
//   node tools/vectors/check.ts <url>    Live: sends every case, freshly signed, to a running receiver
//                                        started with the test claim code, and checks its answers.
//
// See tools/vectors/README.md.

import { readFileSync } from "node:fs";
import { CLAIM_CODE, renderVectors, VECTORS_PATH, type Case, type Vectors } from "./cases.ts";
import { runLive } from "./live.ts";

const utf8 = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString("hex");
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let failures = 0;
const pass = (msg: string) => console.log(`  ok    ${msg}`);
const fail = (msg: string) => { failures++; console.log(`  FAIL  ${msg}`); };

// ---------- offline ----------

type Keys = { sign: CryptoKey; enc: CryptoKey; signRaw: ArrayBuffer; encRaw: ArrayBuffer };

async function webcryptoKeys(secret: string): Promise<Keys> {
  const raw = Buffer.from(secret.slice(3), "base64url");
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const derive = (info: string) => crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8.encode(info) }, ikm, 256);
  const signRaw = await derive("minimal-sync sign v1");
  const encRaw = await derive("minimal-sync enc v1");
  return {
    signRaw, encRaw,
    sign: await crypto.subtle.importKey("raw", signRaw, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]),
    enc: await crypto.subtle.importKey("raw", encRaw, "AES-GCM", false, ["encrypt", "decrypt"]),
  };
}

type Verdict =
  | { accept: false; status: number }
  | { accept: true; status?: number; response?: unknown; upsert: string[]; delete: string[]; plaintext: string };

// What a receiver remembers between requests: the claim code it started with, and the secret
// a claim saved (RECEIVER.md section 5). A test receiver starts unclaimed.
type State = { claimCode: string; secret: string | null };

async function verify(id: string, ts: string, sigs: string, body: string, key: CryptoKey): Promise<boolean> {
  const signed = utf8.encode(`${id}.${ts}.${body}`);
  for (const part of sigs.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    if (await crypto.subtle.verify("HMAC", key, b64(sig), signed)) return true;
  }
  return false;
}

// Applies the RECEIVER.md rules to one case, at time `now`. Cases run in order: claims change `state`.
async function judge(c: Case, now: number, state: State): Promise<Verdict> {
  const id = c.headers["webhook-id"] ?? "";
  const ts = c.headers["webhook-timestamp"] ?? "";
  const sigs = c.headers["webhook-signature"] ?? "";
  if (!id || !/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > 300) return { accept: false, status: 401 };

  let parsed: any = null;
  try { parsed = JSON.parse(c.body); } catch { /* not JSON: the signature check decides first */ }
  if (parsed?.kind === "claim" && !("alg" in parsed)) {
    if (parsed.code !== state.claimCode) return { accept: false, status: 403 };
    const raw = typeof parsed.secret === "string" && parsed.secret.startsWith("ms_") ? Buffer.from(parsed.secret.slice(3), "base64url") : Buffer.alloc(0);
    if (raw.length !== 32 || parsed.schema !== 1) return { accept: false, status: 400 };
    if (!(await verify(id, ts, sigs, c.body, (await webcryptoKeys(parsed.secret)).sign))) return { accept: false, status: 401 };
    if (state.secret !== null && state.secret !== parsed.secret) return { accept: false, status: 409 };
    state.secret = parsed.secret;
    return { accept: true, status: 200, upsert: [], delete: [], plaintext: c.body };
  }

  if (state.secret === null) return { accept: false, status: 401 };
  const keys = await webcryptoKeys(state.secret);
  if (!(await verify(id, ts, sigs, c.body, keys.sign))) return { accept: false, status: 401 };

  let plaintext: string;
  let payload: any;
  try {
    // Every request except a claim is encrypted; a plain body is rejected.
    const json = JSON.parse(c.body);
    if (json.v !== 1 || json.alg !== "A256GCM") throw new Error("not an encrypted envelope");
    plaintext = new TextDecoder().decode(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64(json.nonce), additionalData: utf8.encode(id), tagLength: 128 }, keys.enc, b64(json.ct)));
    payload = JSON.parse(plaintext);
    if (payload.schema !== 1) throw new Error("schema");
  } catch {
    return { accept: false, status: 400 };
  }

  if (payload.kind === "ping") return { accept: true, status: 200, response: { challenge: payload.challenge }, upsert: [], delete: [], plaintext };
  if (payload.kind === "samples") return { accept: true, upsert: payload.samples.map((s: any) => s.id), delete: payload.deleted, plaintext };
  return { accept: true, upsert: [], delete: [], plaintext };
}

async function offline() {
  console.log("Offline check of spec/vectors/vectors.json\n");
  const text = readFileSync(VECTORS_PATH, "utf8");
  text === renderVectors() ? pass("vectors.json matches the generator") : fail("vectors.json is out of date: run node tools/vectors/generate.ts");
  const v: Vectors = JSON.parse(text);

  const keys = await webcryptoKeys(v.secret);
  hex(Buffer.from(v.secret.slice(3), "base64url")) === v.secretHex ? pass("secret decodes to secretHex") : fail("secret does not decode to secretHex");
  hex(keys.signRaw) === v.keys.signHex ? pass("signing key (WebCrypto HKDF)") : fail("signing key differs");
  hex(keys.encRaw) === v.keys.encHex ? pass("encryption key (WebCrypto HKDF)") : fail("encryption key differs");
  v.keys.signWhsec === "whsec_" + Buffer.from(keys.signRaw).toString("base64") ? pass("signWhsec") : fail("signWhsec differs");

  v.claimCode === "mc_" + Buffer.from(Array.from({ length: 16 }, (_, i) => i)).toString("base64url") ? pass("claimCode is bytes 00..0f") : fail("claimCode differs");
  const state: State = { claimCode: v.claimCode, secret: null };
  for (const c of v.cases) {
    const got = await judge(c, v.now, state);
    const want = c.expect;
    const problems: string[] = [];
    if (got.accept !== want.accept) problems.push(`accept ${got.accept}, expected ${want.accept}`);
    else if (!want.accept && got.status !== want.status) problems.push(`status ${got.status}, expected ${want.status}`);
    else if (want.accept && got.accept) {
      if (want.status !== undefined && got.status !== want.status) problems.push(`status ${got.status}, expected ${want.status}`);
      if (want.response !== undefined && !same(got.response, want.response)) problems.push("ping response differs");
      const allowed = new Set([...want.upsert, ...(want.mayUpsert ?? [])]);
      if (!want.upsert.every((id) => got.upsert.includes(id)) || !got.upsert.every((id) => allowed.has(id))) problems.push("upserts differ");
      if (!same(got.delete, want.delete)) problems.push("deletes differ");
      if (c.mode === "encrypted") {
        if (got.plaintext !== c.plaintext) problems.push("decrypted plaintext differs");
        // AES-GCM is deterministic for a given key, nonce and AAD: re-encrypting must give the same ct.
        const ct = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: b64(c.nonce!), additionalData: utf8.encode(c.headers["webhook-id"]), tagLength: 128 },
          keys.enc, utf8.encode(c.plaintext!));
        if (Buffer.from(ct).toString("base64") !== JSON.parse(c.body).ct) problems.push("re-encryption gives a different ct");
      }
    }
    problems.length ? fail(`${c.name}: ${problems.join("; ")}`) : pass(c.name);
  }
}

// ---------- live ----------

async function live(url: string) {
  console.log(`Live check of ${url}`);
  console.log(`Start the receiver unclaimed, with empty storage, MINIMAL_SYNC_CLAIM_CODE=${CLAIM_CODE} and no MINIMAL_SYNC_SECRET.`);
  console.log("The first cases claim it with the public test secret; the rest use that secret.");
  console.log("Accepted cases store test samples. Use a test deployment, or delete them afterwards.\n");
  failures += await runLive(url);
}

const url = process.argv[2];
await (url ? live(url) : offline());
console.log(failures ? `\n${failures} FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
