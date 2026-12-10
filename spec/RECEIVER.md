# Minimal Sync receiver contract

Version 1. This document is all you need to build a receiver: a small HTTPS endpoint that accepts Apple Health data from the Minimal Sync iOS app.

The app sends `POST` requests with batches of health samples. Your receiver checks each request's signature, decrypts it when it is encrypted, stores the samples and answers `2xx`. The app sends the same data again until it gets a `2xx`, so your receiver must cope with duplicates.

Related files:
- `schema.json`: JSON Schema for the payload and the encrypted envelope.
- `vectors/`: test vectors. Check your receiver against them before you deploy.

## Checklist

A receiver MUST:

1. Start **unclaimed**: no secret, only a claim code you made. Accept the first valid claim and save its secret (section 5).
2. Read the **raw body bytes** before parsing anything.
3. Reject a `webhook-timestamp` more than **5 minutes** from its own clock, in either direction.
4. Verify `webhook-signature` against the signing key, using a constant-time comparison.
5. **Decrypt** every body except a claim with the encryption key, using AAD = `webhook-id`. Answer `400` to a body that isn't encrypted.
6. For `kind: "ping"`, answer `200` with `{"challenge": "<the ping's challenge>"}`.
7. For `kind: "samples"`, **upsert** every sample by `id`, then **delete** every id in `deleted`.
8. Answer `2xx` within **30 seconds**.
9. Ignore fields, `meta` keys, `kind` values and `type` values it does not know.

## 1. The secret and the two keys

The user's phone gives your receiver one secret, shaped like `ms_` followed by 43 characters, when the user connects (the **claim**, section 5). You never see it, and nobody has to paste it anywhere.

Before you deploy, make a **claim code**: `mc_` followed by the base64url encoding (no padding) of 16 random bytes, 25 characters in all. For example, `node -e 'console.log("mc_"+crypto.randomBytes(16).toString("base64url"))'`. Store it as a platform secret or environment variable named `MINIMAL_SYNC_CLAIM_CODE`, and put it in the link you give the user (section 10). Never put it in source code, logs or git.

When the claim arrives, save the secret in your receiver's **persistent storage**, next to the samples: a database row, a key-value entry or a file on a volume. It must survive restarts and redeploys, and must never be readable from outside.

From the secret:

1. Remove the `ms_` prefix and base64url-decode the rest. The result must be exactly 32 bytes.
2. Use HKDF-SHA256 to derive two 32-byte keys from those bytes, with an **empty salt**:
   - `info = "minimal-sync sign v1"` gives the **signing key** (HMAC-SHA256).
   - `info = "minimal-sync enc v1"` gives the **encryption key** (AES-256-GCM).

Derive the keys once for each secret, not on every request.

**Receivers set up by hand.** If `MINIMAL_SYNC_SECRET` is set as a platform secret, use it instead of a saved one, and answer `409` to every claim. Links without a code keep working for such receivers.

**A new secret.** To give the same receiver a new secret, delete the saved secret, set a new `MINIMAL_SYNC_CLAIM_CODE`, and give the user a new link.

## 2. The request

The method is `POST`, sent to exactly the URL the user gave the app. Make sure that URL answers directly: **a redirect counts as a failure**. A common cause is a trailing-slash redirect.

| Header | Value |
|---|---|
| `content-type` | `application/json` |
| `user-agent` | `MinimalSync/<app version>` |
| `webhook-id` | `msg_` followed by 22 base64url characters. Each HTTP attempt has a fresh id. |
| `webhook-timestamp` | Unix time in seconds, when the request was signed. |
| `webhook-signature` | One or more `v1,<base64>` values separated by spaces. |

Bodies are at most 1 MB, holding at most 1,000 samples. Your platform must accept 1 MB bodies.

Every body except a claim (section 5) is an encrypted envelope:
```json
{ "v": 1, "alg": "A256GCM", "nonce": "<base64>", "ct": "<base64>" }
```
Decrypting `ct` gives the payload (section 4). Health data never travels as plain JSON, so it never shows up readable in platform logs. A correctly signed body that isn't an envelope gets `400`.

## 3. Checking a request

### Signature (Standard Webhooks v1)

1. Build the signed content: the UTF-8 bytes of `"{webhook-id}.{webhook-timestamp}."`, followed by the **raw body bytes**. Do not parse and re-serialize the JSON first: that changes the bytes.
2. Compute HMAC-SHA256 over that content with the signing key.
3. Split `webhook-signature` on spaces. Each part is `v1,<standard base64 with padding>`. The request is valid if **any** `v1` part matches. Ignore other versions.
4. Compare in constant time. `crypto.subtle.verify` does this for you.

If the timestamp is out of range or no signature matches, answer `401`.

The checks follow the [Standard Webhooks](https://www.standardwebhooks.com) spec, so its official libraries also work. Give them `whsec_` followed by the **standard base64 of the signing key** (the derived key, not the `ms_` secret) as their secret. Their `verify` also parses the body as JSON:
- It throws a `WebhookVerificationError` for a bad signature or timestamp. Answer `401`.
- It throws an ordinary parse error when a correctly signed body is not JSON. Answer `400`.

You still need to decrypt encrypted bodies yourself.

### Decryption

- The algorithm is AES-256-GCM with the encryption key.
- `nonce` is 12 bytes, base64-encoded.
- `ct` is the ciphertext followed by the 16-byte GCM tag, base64-encoded. This is the format WebCrypto expects.
- The additional authenticated data (AAD) is the UTF-8 bytes of the `webhook-id` header.
- The result is the UTF-8 JSON payload from section 4.

If `v` is not `1`, `alg` is not `"A256GCM"`, or decryption fails, answer `400`.

### Optional replay cache

An attacker who captured a request could send it again within the 5-minute window. To block that, remember the `webhook-id`s you've seen in the last 5 minutes and skip repeats, answering `2xx`. Upserts make this harmless anyway, so it is optional.

## 4. The payload

```json
{
  "schema": 1,
  "kind": "samples",
  "sentAt": "2026-12-10T20:04:11.512Z",
  "device": "d_Jx3k9QfL2mWn8rTb4yVc1A",
  "tz": "Europe/London",
  "samples": [
    {
      "id": "6F1C2A9E-3B4D-4E5F-8A9B-0C1D2E3F4A5B",
      "type": "bodyMass",
      "value": 66.7,
      "unit": "kg",
      "start": "2026-12-10T20:00:02.000Z",
      "end": "2026-12-10T20:00:02.000Z",
      "source": "eufy Life",
      "sourceId": "com.eufylife.smarthome",
      "meta": {}
    }
  ],
  "deleted": ["3B0D7C1E-5F6A-4B8C-9D0E-1F2A3B4C5D6E"]
}
```

| Field | Meaning |
|---|---|
| `schema` | Always `1` in this version. A breaking change would raise it. Answer `400` to a schema you don't support. |
| `kind` | `"samples"` or `"ping"`. Answer `2xx` to any other value and ignore it. (A claim, section 5, has its own small body.) |
| `sentAt` | When the app built the payload. |
| `device` | A random id for each app install. One receiver can serve several phones. |
| `tz` | The phone's IANA time zone **when the request was sent**, not when each sample was recorded. Use it to group samples by local day. |
| `samples` | Samples to upsert. Always present, possibly empty. |
| `deleted` | Ids of samples removed from Apple Health. Always present, possibly empty. |
| `challenge` | Only in a ping. See section 5. |

All timestamps are UTC, in the form `YYYY-MM-DDTHH:MM:SS.sssZ`.

### Sample fields

| Field | Meaning |
|---|---|
| `id` | The Apple Health sample UUID, stable forever. Use it as your **primary key** and treat it as an opaque string. |
| `type` | One of the types below. Store or skip unknown types; never reject the request because of one. |
| `value` | A number, sent as recorded, without rounding. |
| `unit` | Fixed for each type (see below). |
| `start`, `end` | When the sample happened. They are equal for instant readings such as weight. |
| `source` | Display name of the app or device that wrote the sample. It can change and may contain a person's name. |
| `sourceId` | Bundle id of that source. It is stable, so group and deduplicate by this, not by `source`. |
| `meta` | Extras for the type. Always an object. A missing key means "unknown", never `null`. |

### Types

| `type` | `unit` | `meta` |
|---|---|---|
| `bodyMass` | `kg` | — |
| `bodyFatPercentage` | `%` (0–100) | — |
| `leanBodyMass` | `kg` | — |
| `steps` | `count` | — |
| `restingHeartRate` | `bpm` | — |
| `heartRateVariability` | `ms` (SDNN) | — |
| `sleep` | `s` (duration) | `stage`: `inBed`, `awake`, `asleepCore`, `asleepDeep`, `asleepREM` or `asleepUnspecified` |
| `workout` | `s` (duration) | `activity` (always present), and when known: `distanceM`, `energyKcal` (active), `avgHeartRate`, `maxHeartRate`, `indoor` (boolean) |

New types and new `meta` keys may be added. Existing ones never change.

`activity` is the camelCase name of the Apple Health activity type, for example `running`, `cycling`, `walking`, `swimming`, `hiking`, `yoga` or `traditionalStrengthTraining`.

## 5. Claim, ping and pairing

When the user connects the app to your URL, the app first claims your receiver, then checks it twice before sending any data.

### The claim

The app sends your claim code and its secret in a request with the usual headers. Its body is always plain JSON, never encrypted, because your receiver has no key yet. HTTPS protects it.

```json
{ "schema": 1, "kind": "claim", "code": "mc_…", "secret": "ms_…" }
```

It is signed (section 3) with the signing key derived from the secret **in the body**. That proves the secret arrived intact. Check, in this order:

1. The timestamp, as for every request. Otherwise `401`.
2. If `MINIMAL_SYNC_SECRET` is set: answer `409`.
3. `code` equals `MINIMAL_SYNC_CLAIM_CODE`, compared in constant time. Otherwise, or if you have no claim code, answer `403`.
4. `schema` is `1` and `secret` is a valid `ms_` secret (section 1). Otherwise `400`.
5. The signature, with the key derived from `secret`. Otherwise `401`.
6. If a secret is already saved and it is a different one: answer `409`. The first claim wins.
7. Otherwise save the secret (only if none is saved yet, atomically) and answer `200`. The same secret claiming again also gets `200`, so a retry after a lost answer is safe.

Never log a claim's body. After the claim, check every other request with the saved secret. Until then, answer `401` to everything except a claim.

### The two pings

1. The app sends a ping with a **deliberately wrong signature**. Your receiver must **not** answer `2xx`.
2. The app sends a correctly signed, encrypted ping. Your receiver must answer `200` with this JSON body:
   ```json
   { "challenge": "<the challenge string from the ping>" }
   ```

So check the signature on pings too: never answer a ping before checking it. Don't store pings.

A ping has the same envelope as a samples request: `kind` is `"ping"`, `samples` and `deleted` are empty, and there is a `challenge` string.

## 6. Storing samples

- **Upsert** each sample by `id`, replacing all its fields. The same sample can arrive many times.
- Then **delete** every id in `deleted`. Deleting an id you never stored does nothing.
- Within one request, do all upserts first, then all deletes.
- Keep `device` on each row if you care which phone sent it. The primary key is still `id` alone.
- **Stay fast as the data grows.** The first sync sends the whole history: often tens of thousands of samples, in batches of 1,000, one after another. Store each batch in time that depends on the batch, not on everything stored so far: upsert rows into a database table, as below. Don't read, change and rewrite one big file on every request. That gets slower with every batch until a request takes longer than 30 seconds.

A table that works:

```sql
CREATE TABLE samples (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  value       REAL NOT NULL,
  unit        TEXT NOT NULL,
  start_at    TEXT NOT NULL,
  end_at      TEXT NOT NULL,
  source      TEXT,
  source_id   TEXT,
  meta        TEXT NOT NULL DEFAULT '{}',  -- JSON
  device      TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX samples_type_start ON samples (type, start_at);
```

### Traps to avoid

- **Steps are counted twice if you add them up.** An iPhone and an Apple Watch both record steps for the same walk. Summing every `steps` sample roughly doubles the true count. A simple fix: for each local day, total the steps per `sourceId` and keep only the largest total. A deduplicated `stepsDaily` type is planned.
- **Sleep stages overlap.** `inBed` intervals overlap the `asleep*` stages, and several sources (Watch, third-party apps) can record the same night. Total sleep is the sum of the `asleep*` stages from one source, not of every sleep sample.
- **Local days come from `tz`.** Convert `start` to `tz` before grouping by day.

## 7. Responses

| Answer | When | What the app does |
|---|---|---|
| `200`–`299` | Stored, or ignored on purpose | Moves on to newer data |
| `400` | Body not JSON, bad envelope, decryption failed, unsupported `schema` | Retries later |
| `401` | Bad or missing signature, timestamp out of range | Retries later, shows "Receiver rejected the signature" and offers re-pairing |
| `403` | Claim with a wrong code, or no claim code set up | Shows the connect check as failed |
| `409` | Claim when a different secret is saved, or `MINIMAL_SYNC_SECRET` is set | Shows the connect check as failed |
| `413` | Body too large | Halves the batch size and retries |
| `429`, `500`, `502`, `503`, `504`, timeout | Busy, restarting or slow | Sends the same batch again after 2, 5 and 15 seconds; after a timeout, half as big each time. Then retries later, and tells the user the receiver is busy or slow |
| Other `5xx`, redirect | Anything else | Retries later |

The app never drops data. It retries a failed batch until it gets a `2xx`. While the app is open it tries again by itself one, two and five minutes after a failure. Delivery happens soon after new data appears in Apple Health, **while the phone is unlocked**. It is not real time.

## 8. Security

- Keep the saved secret as safe as the data. Anyone who has it can read the data and forge requests. Never return it from any endpoint or write it to logs.
- Keep `MINIMAL_SYNC_CLAIM_CODE` in your platform's secret store. It only matters until the claim: after that every other claim gets `409`.
- Never log decrypted payloads or claim bodies. A claim body carries the secret.
- Your receiver URL is public, and the signature check is what protects it. If you also build a way to **read** the data (an API, a dashboard, an MCP server), give it its own authentication.

## 9. Reference code (TypeScript, WebCrypto only)

This code runs unchanged on Cloudflare Workers, Vercel, Deno, Bun and Node 22 or later. Plug in your own storage, including where the claimed secret is saved.

```ts
type Sample = {
  id: string; type: string; value: number; unit: string;
  start: string; end: string; source: string; sourceId: string;
  meta: Record<string, unknown>;
};
export type Store = {
  upsert(samples: Sample[], device: string): Promise<void>;
  remove(ids: string[]): Promise<void>;
  // The secret a claim saved, or null before the first claim. Persistent storage, never logged.
  loadSecret(): Promise<string | null>;
  // Save only if none is saved yet (an atomic insert), so two claims can't both win.
  saveSecret(secret: string): Promise<void>;
};
// From your platform's secrets: { claimCode: env.MINIMAL_SYNC_CLAIM_CODE, secret: env.MINIMAL_SYNC_SECRET }
export type Config = { claimCode?: string; secret?: string };
export type Keys = { sign: CryptoKey; enc: CryptoKey };

const utf8 = new TextEncoder();

// Decodes standard base64 and base64url, with or without padding.
function b64(s: string): Uint8Array {
  const std = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(std.padEnd(Math.ceil(std.length / 4) * 4, "="));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function deriveKeys(secret: string): Promise<Keys> {
  const raw = /^ms_[A-Za-z0-9_-]{43}$/.test(secret) ? b64(secret.slice(3)) : new Uint8Array();
  if (raw.length !== 32) throw new Error("not a valid ms_ secret");
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  const derive = (info: string) => crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: utf8.encode(info) }, ikm, 256);
  return {
    sign: await crypto.subtle.importKey("raw", await derive("minimal-sync sign v1"),
      { name: "HMAC", hash: "SHA-256" }, false, ["verify"]),
    enc: await crypto.subtle.importKey("raw", await derive("minimal-sync enc v1"),
      "AES-GCM", false, ["decrypt"]),
  };
}

// Keys are derived once per secret, not on every request.
const keyCache = new Map<string, Promise<Keys>>();
function keysFor(secret: string): Promise<Keys> {
  let keys = keyCache.get(secret);
  if (!keys) {
    keys = deriveKeys(secret);
    keyCache.set(secret, keys);
    keys.catch(() => keyCache.delete(secret));
  }
  return keys;
}

// Compares two strings in constant time.
function sameString(a: string, b: string): boolean {
  const x = utf8.encode(a), y = utf8.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Signature over "{id}.{timestamp}." + raw body; subtle.verify is constant-time
async function verify(key: CryptoKey, id: string, ts: string, sigs: string, body: Uint8Array): Promise<boolean> {
  const prefix = utf8.encode(`${id}.${ts}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  for (const part of sigs.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    try {
      if (await crypto.subtle.verify("HMAC", key, b64(sig), signed)) return true;
    } catch { /* malformed base64: treat as no match */ }
  }
  return false;
}

const status = (code: number) => new Response(null, { status: code });

export async function handle(req: Request, config: Config, store: Store): Promise<Response> {
  const id = req.headers.get("webhook-id") ?? "";
  const ts = req.headers.get("webhook-timestamp") ?? "";
  const sigs = req.headers.get("webhook-signature") ?? "";
  const body = new Uint8Array(await req.arrayBuffer());

  // 1. Timestamp within 5 minutes
  if (!id || !/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return status(401);

  let json: any = null;
  try { json = JSON.parse(new TextDecoder().decode(body)); } catch { /* not JSON: checked below */ }

  // 2. A claim (section 5): plain JSON, signed with keys derived from the secret it carries
  if (json && json.kind === "claim" && !("alg" in json)) {
    if (config.secret) return status(409);
    if (!config.claimCode || typeof json.code !== "string" || !sameString(json.code, config.claimCode)) return status(403);
    let claimKeys: Keys;
    try {
      if (json.schema !== 1 || typeof json.secret !== "string") throw new Error("bad claim");
      claimKeys = await deriveKeys(json.secret);
    } catch {
      return status(400);
    }
    if (!(await verify(claimKeys.sign, id, ts, sigs, body))) return status(401);
    const saved = await store.loadSecret();
    if (saved !== null && !sameString(saved, json.secret)) return status(409);
    if (saved === null) await store.saveSecret(json.secret);
    return status(200);
  }

  // 3. Every other request: signature with the saved secret. Unclaimed receivers answer 401.
  const secret = config.secret ?? await store.loadSecret();
  if (!secret) return status(401);
  const keys = await keysFor(secret);
  if (!(await verify(keys.sign, id, ts, sigs, body))) return status(401);

  // 4. Decrypt. Every body except a claim is an encrypted envelope; anything else gets 400.
  let payload: any;
  try {
    if (json === null || json.v !== 1 || json.alg !== "A256GCM") throw new Error("not an encrypted envelope");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64(json.nonce), additionalData: utf8.encode(id), tagLength: 128 },
      keys.enc, b64(json.ct));
    payload = JSON.parse(new TextDecoder().decode(plain));
    if (payload.schema !== 1) throw new Error("unsupported schema");
  } catch {
    return status(400);
  }

  // 5. Ping: echo the challenge, store nothing
  if (payload.kind === "ping") return Response.json({ challenge: payload.challenge });

  // 6. Samples: upserts first, then deletes. Other kinds are ignored.
  if (payload.kind === "samples") {
    await store.upsert(payload.samples, payload.device);
    await store.remove(payload.deleted);
  }
  return status(204);
}
```

Before you deploy, check your receiver against `vectors/vectors.json`. Every case marked `"accept": true` must get `2xx`, and every other case must be rejected, preferably with the status it lists. `vectors/README.md` explains the format.

The checker in the public spec repo (https://github.com/lawrencebrown/minimal-sync-spec) sends every case to your running receiver for you. Clone it, then from its root, with Node 22.18 or later:
1. Start your receiver unclaimed, with empty storage, no `MINIMAL_SYNC_SECRET`, and `MINIMAL_SYNC_CLAIM_CODE` set to the public test code, `mc_AAECAwQFBgcICQoLDA0ODw`. The first cases claim it with the public test secret, `ms_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`; the rest use that secret.
2. Run the checker against its URL:
   ```
   node tools/vectors/check.ts http://localhost:7333/
   ```

Run it against a local or test deployment, because accepted cases store test samples and the test secret. Before the real deployment, clear that storage and set your own claim code.

## 10. Telling the user it's ready

When the receiver is deployed, give the user this link so they can finish setup on their phone, and show it as a QR code if you can:

```
minimalsync://connect?url=<your endpoint URL, percent-encoded>&code=<your claim code>
```

The claim code is URL-safe as it is. Opening the link claims the receiver, then runs the two pings.

The URL must be `https://`. Plain `http://` is accepted only for `localhost`, `*.local` hosts and private IP addresses, which is useful while testing on your own network.
