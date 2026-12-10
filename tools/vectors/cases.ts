// Builds the Minimal Sync test cases with node:crypto.
// generate.ts writes them to spec/vectors/vectors.json with a fixed clock and fixed
// random bytes; check.ts builds fresh ones (real clock, random ids) to test a live receiver.
// See spec/vectors/README.md for the format.

import { createCipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";

// The test secret is bytes 0x00..0x1f. It is public: never use it for real data.
export const SECRET_BYTES = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
export const SECRET = "ms_" + SECRET_BYTES.toString("base64url");
// The test claim code is bytes 0x00..0x0f. Public too: a test receiver starts with
// MINIMAL_SYNC_CLAIM_CODE set to it and no MINIMAL_SYNC_SECRET, and the claim cases come first.
export const CLAIM_CODE = "mc_" + Buffer.from(Array.from({ length: 16 }, (_, i) => i)).toString("base64url");
// A second secret, bytes 0x20..0x3f, for the claim that must get 409.
export const OTHER_SECRET = "ms_" + Buffer.from(Array.from({ length: 32 }, (_, i) => i + 32)).toString("base64url");
// 2026-12-10T20:00:00Z, the "current time" for checking vectors.json offline.
export const FIXED_NOW = 1796932800;

export type Expect =
  | { accept: true; status?: number; response?: unknown; upsert: string[]; delete: string[]; mayUpsert?: string[] }
  | { accept: false; status: 400 | 401 | 403 | 409 };

export type Case = {
  name: string;
  description: string;
  mode: "encrypted" | "claim" | "plain";
  headers: Record<string, string>;
  body: string;
  plaintext?: string;
  nonce?: string;
  expect: Expect;
};

export type Vectors = {
  description: string;
  version: 1;
  now: number;
  nowIso: string;
  secret: string;
  secretHex: string;
  claimCode: string;
  keys: { signHex: string; encHex: string; signWhsec: string };
  cases: Case[];
};

export const VECTORS_PATH = new URL("../../spec/vectors/vectors.json", import.meta.url);
export const renderVectors = () => JSON.stringify(buildVectors(FIXED_NOW), null, 2) + "\n";

export function deriveKeys(raw: Buffer) {
  const k = (info: string) => Buffer.from(hkdfSync("sha256", raw, Buffer.alloc(0), info, 32));
  return { sign: k("minimal-sync sign v1"), enc: k("minimal-sync enc v1") };
}

export function buildVectors(now: number, opts: { random?: boolean } = {}): Vectors {
  const keys = deriveKeys(SECRET_BYTES);
  const bytes = (label: string, n: number): Buffer =>
    opts.random
      ? randomBytes(n)
      : createHash("sha256").update("minimal-sync vectors " + label).digest().subarray(0, n);
  const msgId = (label: string) => "msg_" + bytes("id " + label, 16).toString("base64url");
  const iso = (t: number) => new Date(t * 1000).toISOString();
  const hmac = (key: Buffer, id: string, ts: string, body: string) =>
    "v1," + createHmac("sha256", key).update(`${id}.${ts}.`, "utf8").update(body, "utf8").digest("base64");
  const wrongKey = bytes("wrong key", 32);

  // ---- payloads ----
  const envelope = { schema: 1, sentAt: iso(now), device: "d_" + bytes("device", 16).toString("base64url"), tz: "Europe/London" };
  const watch = { source: "Alex’s Apple Watch", sourceId: "com.apple.health.81B5E2C4-7D3A-4F1B-9C6E-2A8D5F0B3E71" };
  const phone = { source: "Alex’s iPhone", sourceId: "com.apple.health.4C9F1A6B-2E8D-4B7A-8F3C-6D1E9A2B5C04" };
  const samples = [
    { id: "6F1C2A9E-3B4D-4E5F-8A9B-0C1D2E3F4A5B", type: "bodyMass", value: 66.7, unit: "kg",
      start: "2026-12-10T07:12:44.000Z", end: "2026-12-10T07:12:44.000Z",
      source: "eufy Life", sourceId: "com.eufylife.smarthome", meta: {} },
    { id: "0A7E4C21-9B3F-4D86-A1E5-7C2B8F4D6E90", type: "steps", value: 412, unit: "count",
      start: "2026-12-10T08:00:00.000Z", end: "2026-12-10T08:09:31.250Z", ...phone, meta: {} },
    { id: "D2B6F8A3-1C4E-4A97-B5D0-3E8F2A6C9B14", type: "sleep", value: 1800, unit: "s",
      start: "2026-12-10T02:10:00.000Z", end: "2026-12-10T02:40:00.000Z", ...watch, meta: { stage: "asleepDeep" } },
    { id: "9E3A5D7B-4F2C-4B18-8E6A-1D9C3B7F5A28", type: "workout", value: 1843, unit: "s",
      start: "2026-12-10T17:30:05.000Z", end: "2026-12-10T18:00:48.000Z", ...watch,
      meta: { activity: "running", distanceM: 6012, energyKcal: 412, avgHeartRate: 151, maxHeartRate: 178, indoor: false } },
  ];
  const ids = samples.map((s) => s.id);
  const deleted = ["3B0D7C1E-5F6A-4B8C-9D0E-1F2A3B4C5D6E"];
  const P = JSON.stringify({ ...envelope, kind: "samples", samples, deleted });
  const challenge = "chal_" + bytes("challenge", 16).toString("base64url");
  const PING = JSON.stringify({ ...envelope, kind: "ping", samples: [], deleted: [], challenge });

  // ---- builders ----
  // A signed body that isn't encrypted. Only claims may be plain, so every other plain case is rejected.
  const plain = (name: string, description: string, body: string, expect: Expect, ts = now): Case => {
    const id = msgId(name);
    const t = String(ts);
    return { name, description, mode: "plain",
      headers: { "webhook-id": id, "webhook-timestamp": t, "webhook-signature": hmac(keys.sign, id, t, body) },
      body, expect };
  };
  const encrypted = (name: string, description: string, plaintext: string, expect: Expect,
    o: { aadId?: string; encKey?: Buffer; tamper?: boolean; v?: number; ts?: number } = {}): Case => {
    const id = msgId(name);
    const t = String(o.ts ?? now);
    const nonce = bytes("nonce " + name, 12);
    const c = createCipheriv("aes-256-gcm", o.encKey ?? keys.enc, nonce);
    c.setAAD(Buffer.from(o.aadId ?? id, "utf8"));
    const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final(), c.getAuthTag()]);
    if (o.tamper) ct[0] ^= 0x01;
    const body = JSON.stringify({ v: o.v ?? 1, alg: "A256GCM", nonce: nonce.toString("base64"), ct: ct.toString("base64") });
    return { name, description, mode: "encrypted",
      headers: { "webhook-id": id, "webhook-timestamp": t, "webhook-signature": hmac(keys.sign, id, t, body) },
      body, plaintext, nonce: nonce.toString("base64"), expect };
  };
  const stored: Expect = { accept: true, upsert: ids, delete: deleted };
  const pong: Expect = { accept: true, status: 200, response: { challenge }, upsert: [], delete: [] };
  const r401: Expect = { accept: false, status: 401 };
  const r400: Expect = { accept: false, status: 400 };

  const cases: Case[] = [];

  // ---- claim (RECEIVER.md section 5): first, while the receiver is unclaimed ----
  // A claim body is plain JSON, signed with keys derived from the secret it carries.
  const claim = (name: string, description: string, o: { code?: string; secret?: string; signKey?: Buffer }, expect: Expect): Case => {
    const body = JSON.stringify({ schema: 1, kind: "claim", code: o.code ?? CLAIM_CODE, secret: o.secret ?? SECRET });
    const id = msgId(name);
    const t = String(now);
    return { name, description, mode: "claim",
      headers: { "webhook-id": id, "webhook-timestamp": t, "webhook-signature": hmac(o.signKey ?? keys.sign, id, t, body) },
      body, expect };
  };
  const claimed: Expect = { accept: true, status: 200, upsert: [], delete: [] };
  cases.push(claim("claim-wrong-code", "A claim with the wrong code. Answer 403 and stay unclaimed.",
    { code: "mc_" + bytes("wrong code", 16).toString("base64url") }, { accept: false, status: 403 }));
  cases.push(claim("claim-wrong-signature", "The right code and secret, but signed with another key. Answer 401 and stay unclaimed.",
    { signKey: wrongKey }, r401));
  cases.push(claim("claim-malformed-secret", "The right code, but the secret is not an ms_ secret of 32 bytes. Answer 400 and stay unclaimed.",
    { secret: "ms_tooshort" }, r400));
  cases.push(claim("claim", "The right code and the test secret. Save the secret and answer 200.", {}, claimed));
  cases.push(claim("claim-again", "The same claim again, as a retry after a lost answer. Answer 200: the secret is the same.", {}, claimed));
  cases.push(claim("claim-other-secret", "The right code with a different secret, after the receiver was claimed. Answer 409 and keep the first secret.",
    { secret: OTHER_SECRET, signKey: deriveKeys(Buffer.from(OTHER_SECRET.slice(3), "base64url")).sign }, { accept: false, status: 409 }));

  // ---- accepted: every request except a claim is encrypted ----
  cases.push(encrypted("encrypted-samples", "Four samples (one per common type) and one deletion.", P, stored));
  cases.push(encrypted("encrypted-ping", "A ping, as sent in pairing step 2. Answer 200 with the challenge.", PING, pong));
  {
    const c = encrypted("several-signatures", "Three signatures: a wrong v1, an unknown v2, then the right v1. Any matching v1 is enough.", P, stored);
    const id = c.headers["webhook-id"], t = c.headers["webhook-timestamp"];
    c.headers["webhook-signature"] = `${hmac(wrongKey, id, t, c.body)} v2,${bytes("v2 sig", 32).toString("base64")} ${c.headers["webhook-signature"]}`;
    cases.push(c);
  }
  cases.push(encrypted("timestamp-299s-old", "Timestamp 299 seconds before now: inside the 5-minute window.", P, stored, { ts: now - 299 }));
  cases.push(encrypted("unknown-kind", "A kind this version doesn't define, with no arrays. Answer 2xx and store nothing.",
    JSON.stringify({ ...envelope, kind: "futureKind" }), { accept: true, upsert: [], delete: [] }));
  {
    const unknownId = "5C8E2F1A-6B4D-4E9C-A7F3-0B2D8E6A4C19";
    const plaintext = JSON.stringify({ ...envelope, kind: "samples", futureField: { anything: true },
      samples: [
        { ...samples[0], futureField: 1, meta: { futureMetaKey: "x" } },
        { id: unknownId, type: "vo2Max", value: 48.2, unit: "ml/kg/min", start: "2026-12-10T18:00:48.000Z",
          end: "2026-12-10T18:00:48.000Z", ...watch, meta: {} },
      ], deleted: [] });
    cases.push(encrypted("unknown-fields-and-type",
      "Unknown top-level field, unknown sample field, unknown meta key and an unknown type. Answer 2xx; store the known sample; storing or skipping the unknown type are both fine.",
      plaintext, { accept: true, upsert: [samples[0].id], mayUpsert: [unknownId], delete: [] }));
  }
  {
    const id = "7B1D9F3E-2A6C-4E85-B0D4-8C3F1A5E7D62";
    cases.push(encrypted("upsert-then-delete", "The same id in samples and deleted. Upserts run first, so the sample ends up deleted.",
      JSON.stringify({ ...envelope, kind: "samples", samples: [{ ...samples[0], id }], deleted: [id] }),
      { accept: true, upsert: [id], delete: [id] }));
  }

  // ---- rejected: signature and timestamp (401) ----
  {
    const c = encrypted("ping-wrong-signature", "Pairing step 1: a ping signed with the wrong key. Must not get 2xx.", PING, r401);
    c.headers["webhook-signature"] = hmac(wrongKey, c.headers["webhook-id"], c.headers["webhook-timestamp"], c.body);
    cases.push(c);
  }
  {
    const c = encrypted("missing-signature", "No webhook-signature header.", P, r401);
    delete c.headers["webhook-signature"];
    cases.push(c);
  }
  {
    const c = encrypted("only-v2-signature", "The right signature value, but labelled v2. Only v1 counts.", P, r401);
    c.headers["webhook-signature"] = c.headers["webhook-signature"].replace(/^v1,/, "v2,");
    cases.push(c);
  }
  cases.push(encrypted("timestamp-301s-old", "Correctly signed, but 301 seconds old.", P, r401, { ts: now - 301 }));
  cases.push(encrypted("timestamp-301s-ahead", "Correctly signed, but 301 seconds in the future.", P, r401, { ts: now + 301 }));
  {
    const c = encrypted("body-changed-after-signing", "The body was changed after signing: a space was added after the first comma.", P, r401);
    c.body = c.body.replace(",", ", ");
    cases.push(c);
  }
  {
    const c = encrypted("id-changed-after-signing", "The webhook-id header was changed after signing.", P, r401);
    c.headers["webhook-id"] = msgId("someone else");
    cases.push(c);
  }
  {
    const c = encrypted("timestamp-changed-after-signing", "The webhook-timestamp header was changed by one second after signing.", P, r401);
    c.headers["webhook-timestamp"] = String(now - 1);
    cases.push(c);
  }

  // ---- rejected: body (400) ----
  cases.push(encrypted("ciphertext-tampered", "Correctly signed, but the first ciphertext byte was flipped before signing. Decryption fails.", P, r400, { tamper: true }));
  cases.push(encrypted("wrong-aad", "Encrypted with a different webhook-id as AAD. Decryption fails.", P, r400, { aadId: msgId("someone else") }));
  cases.push(encrypted("encrypted-with-signing-key", "Encrypted with the signing key instead of the encryption key. Decryption fails.", P, r400, { encKey: keys.sign }));
  cases.push(encrypted("envelope-v2", "An envelope version this receiver doesn't know.", P, r400, { v: 2 }));
  cases.push(encrypted("schema-2", "A payload schema version this receiver doesn't know.", JSON.stringify({ ...JSON.parse(P), schema: 2 }), r400));
  cases.push(plain("plain-samples", "Correctly signed samples, but not encrypted. Only a claim may be plain JSON: answer 400 and store nothing.", P, r400));
  cases.push(plain("plain-ping", "A correctly signed ping, but not encrypted. Answer 400: never echo the challenge.", PING, r400));
  cases.push(plain("not-json", "Correctly signed, but the body is not JSON.", "this is not json", r400));

  return {
    description: "Minimal Sync contract test vectors. See README.md in this folder. The secret is public test data: never use it for real data.",
    version: 1,
    now,
    nowIso: iso(now),
    secret: SECRET,
    secretHex: SECRET_BYTES.toString("hex"),
    claimCode: CLAIM_CODE,
    keys: { signHex: keys.sign.toString("hex"), encHex: keys.enc.toString("hex"), signWhsec: "whsec_" + keys.sign.toString("base64") },
    cases,
  };
}
