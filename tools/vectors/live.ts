// Sends every test case, freshly signed, to a running receiver and checks its answers.
// Used by check.ts (given a URL) and by check-reference.ts.

import { buildVectors, type Vectors } from "./cases.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Returns the number of failures. Pass `vectors` to reuse a set you need afterwards.
// Each case is rebuilt with the clock (rounded up) just before it is sent, so the 299/301-second timestamp
// cases stay on the right side of the 5-minute window however long the run takes. Sample ids are fixed, so
// a `vectors` set built earlier still describes what ends up stored.
const fresh = (name: string) =>
  buildVectors(Math.ceil(Date.now() / 1000), { random: true }).cases.find((c) => c.name === name)!;

export async function runLive(url: string, vectors: Vectors = buildVectors(Math.ceil(Date.now() / 1000), { random: true })): Promise<number> {
  let failures = 0;
  const pass = (msg: string) => console.log(`  ok    ${msg}`);
  const fail = (msg: string) => { failures++; console.log(`  FAIL  ${msg}`); };
  const warn = (msg: string) => console.log(`  warn  ${msg}`);

  for (const planned of vectors.cases) {
    const c = fresh(planned.name);
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", redirect: "manual", body: c.body,
        headers: { "content-type": "application/json", "user-agent": "MinimalSync/vector-check", ...c.headers } });
    } catch (e) {
      fail(`${c.name}: request failed (${(e as Error).message})`);
      continue;
    }
    const ok2xx = res.status >= 200 && res.status < 300;
    const text = await res.text();
    if (c.expect.accept) {
      if (!ok2xx) { fail(`${c.name}: got ${res.status}, expected 2xx`); continue; }
      if (c.expect.response !== undefined) {
        let body: unknown;
        try { body = JSON.parse(text); } catch { body = text; }
        if (!same(body, c.expect.response)) { fail(`${c.name}: response ${text.slice(0, 120)}, expected ${JSON.stringify(c.expect.response)}`); continue; }
      }
      pass(`${c.name} (${res.status})`);
    } else {
      if (ok2xx) { fail(`${c.name}: got ${res.status}, expected a rejection (${c.expect.status})`); continue; }
      res.status === c.expect.status ? pass(`${c.name} (${res.status})`) : warn(`${c.name}: rejected with ${res.status}; ${c.expect.status} is preferred`);
    }
  }
  return failures;
}

// The store a correct receiver ends with after `vectors` were sent in order:
// ids it must hold, ids it must not hold, and ids it may hold (unknown types).
export function expectedStore(vectors: Vectors) {
  const held = new Set<string>();
  const optional = new Set<string>();
  for (const c of vectors.cases) {
    if (!c.expect.accept) continue;
    for (const id of c.expect.upsert) held.add(id);
    for (const id of c.expect.mayUpsert ?? []) optional.add(id);
    for (const id of c.expect.delete) { held.delete(id); optional.delete(id); }
  }
  const mentioned = new Set(vectors.cases.flatMap((c) => c.expect.accept ? [...c.expect.upsert, ...c.expect.delete] : []));
  return { mustHold: [...held], mustNotHold: [...mentioned].filter((id) => !held.has(id) && !optional.has(id)), mayHold: [...optional] };
}
