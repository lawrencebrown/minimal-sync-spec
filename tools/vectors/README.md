# vectors

Generates and checks the contract test vectors in `spec/vectors/vectors.json`. Needs Node 22.18 or later, and nothing else.

| File | Purpose |
|---|---|
| `cases.ts` | Builds every test case with `node:crypto`. This is the first implementation of the contract. |
| `generate.ts` | Writes `spec/vectors/vectors.json` with a fixed clock and fixed random bytes. |
| `check.ts` | Checks the vectors offline, or checks a running receiver. |
| `check-reference.ts` | Checks the reference code in `spec/RECEIVER.md` against every case. |
| `live.ts` | The live-check logic that `check.ts` and `check-reference.ts` share. |

## Commands

To run every check in the repo at once (offline vectors, the RECEIVER.md reference code and the Node receiver), run `npm test` from the repo root. It has no dependencies, so there's nothing to install first.

Regenerate the vectors after changing `cases.ts`:

```bash
node tools/vectors/generate.ts
```

Check the vectors offline:

```bash
node tools/vectors/check.ts
```

The offline check confirms that `vectors.json` matches the generator. It then works out every case's result again with WebCrypto, a second implementation that shares no crypto code with `cases.ts`: key derivation, signatures, timestamps, decryption, re-encryption and the expected outcome.

Check a running receiver:

```bash
node tools/vectors/check.ts http://localhost:8787/
```

Start the receiver unclaimed, with empty storage, no `MINIMAL_SYNC_SECRET`, and `MINIMAL_SYNC_CLAIM_CODE=mc_AAECAwQFBgcICQoLDA0ODw` (the public test code). The first cases claim it with the public test secret `ms_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8`, and the rest use that secret. Run it again later against the same storage and it still passes: the test secret claims again with `200`. The checker builds every case again with the current time and fresh random ids, sends each one, and checks the answer:
- Every accepted case must get `2xx`, and pings must echo the challenge.
- Every other case must be rejected. A rejection with a status other than the listed one is a warning, not a failure.

Accepted cases store test samples, so point it at a local or test deployment.

The exit code is `0` when every check passes and `1` otherwise.

## Checking the reference code in RECEIVER.md

```bash
node tools/vectors/check-reference.ts
```

This keeps the code in the doc honest. It extracts the doc's only ```` ```ts ```` block and serves its `handle()` on a local port picked by the system, unclaimed, with the public test claim code and an in-memory store. Then it sends every live case and checks two things: every answer is right, and the store ends up holding exactly what a correct receiver would hold.

It fails if the doc has more or fewer than one `ts` block. To check an edited copy of the doc, pass its path: `node tools/vectors/check-reference.ts path/to/RECEIVER.md`.
