# Test vectors

`vectors.json` holds fixed inputs and expected results for the Minimal Sync contract. Use it to check a receiver, or any other implementation, byte for byte. The contract itself is in `../RECEIVER.md`.

The secret in this file is public test data. Never use it for real data.

## Top-level fields

| Field | Meaning |
|---|---|
| `now` | The current time, in unix seconds, to use when checking the cases. Every timestamp check depends on it. |
| `nowIso` | The same time as an ISO string. |
| `secret` | The test secret, `ms_` + base64url. It decodes to the bytes `00 01 02 … 1f`. |
| `secretHex` | Those 32 bytes in hex. |
| `claimCode` | The test claim code, `mc_` + base64url. It decodes to the bytes `00 01 02 … 0f`. Public test data too. |
| `keys.signHex`, `keys.encHex` | The keys HKDF-SHA256 must derive from the secret, in hex. |
| `keys.signWhsec` | The signing key in the form the Standard Webhooks libraries take as their secret. |
| `cases` | The test cases. |

## Each case

| Field | Meaning |
|---|---|
| `name`, `description` | What the case tests. |
| `mode` | `encrypted`, `claim` or `plain`. A claim body is plain JSON, signed with keys derived from the secret in it (`RECEIVER.md` section 5). Every other request is encrypted; the `plain` cases are correctly signed bodies that aren't, and must get `400`. |
| `headers` | The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers. Some cases leave one out on purpose. |
| `body` | The exact request body. Encode it as UTF-8: some samples contain `’`. |
| `plaintext` | Encrypted cases only: the exact plaintext that was encrypted. |
| `nonce` | Encrypted cases only: the nonce, in standard base64. |
| `expect` | The expected outcome. |

`expect` takes one of two forms:

- `{ "accept": false, "status": 400 | 401 | 403 | 409 }`: the request must be rejected. The status is the one `RECEIVER.md` asks for. Any non-2xx status counts as rejected, but the listed one is preferred.
- `{ "accept": true, "upsert": [...], "delete": [...] }`: the request must get `2xx`. `upsert` and `delete` list the sample ids to upsert and then delete, in that order.
  - Pings also have `"status": 200` and the exact JSON `response` body. Claims have `"status": 200`.
  - `mayUpsert` lists ids that the receiver may store or skip (samples of unknown types).

## Order matters

The cases run in order against one receiver. It starts **unclaimed**: no saved secret, `MINIMAL_SYNC_CLAIM_CODE` set to `claimCode`, no `MINIMAL_SYNC_SECRET`. The claim cases come first: three fail and change nothing, `claim` saves `secret`, `claim-again` is a safe retry, and `claim-other-secret` must not replace it. Every later case is signed with `secret`.

## Using the vectors

**In unit tests.** Freeze your clock at `now`, start your handler unclaimed with `claimCode`, and run each case through it in order. Then check:
- that the keys you derive from `secret` equal `keys`;
- for accepted encrypted cases, that decrypting `body` gives `plaintext`, and that encrypting `plaintext` with `nonce` gives the `ct` in `body`;
- that each case's outcome matches `expect`.

**Against a running receiver.** The fixed timestamps in this file are long out of date for a live server. Use the checker instead: it builds the same cases with the current time and sends them. See `tools/vectors/README.md`.

## Changing the vectors

Do not edit `vectors.json` by hand. Change `tools/vectors/cases.ts`, run `node tools/vectors/generate.ts`, then run `node tools/vectors/check.ts`. The output is deterministic, so a regenerated file only changes where the cases changed.
