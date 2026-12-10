// Checks the reference code in spec/RECEIVER.md against every test vector.
//
//   node tools/vectors/check-reference.ts [path/to/RECEIVER.md]
//
// Extracts the doc's only ```ts block, serves its handle() on a system-picked local port,
// unclaimed with the public test claim code and an in-memory store, sends every live case
// (the claim cases first), then checks that the saved secret is the test secret and
// the store holds exactly what a correct receiver would hold. Exit code 1 on any failure.

import { createServer, type IncomingMessage } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildVectors, CLAIM_CODE, SECRET } from "./cases.ts";
import { expectedStore, runLive } from "./live.ts";

const docPath = process.argv[2] ?? fileURLToPath(new URL("../../spec/RECEIVER.md", import.meta.url));
const blocks = [...(await readFile(docPath, "utf8")).matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map((m) => m[1]);
if (blocks.length !== 1) {
  console.log(`FAIL  expected exactly one \`\`\`ts block in ${docPath}, found ${blocks.length}`);
  process.exit(1);
}

const dir = await mkdtemp(join(tmpdir(), "minimal-sync-reference-"));
let failures = 0;
let server: ReturnType<typeof createServer> | undefined;
try {
  const file = join(dir, "receiver.ts");
  await writeFile(file, blocks[0]);
  const ref = await import(pathToFileURL(file).href);

  const config = { claimCode: CLAIM_CODE };
  const store = new Map<string, unknown>();
  let savedSecret: string | null = null;
  const memory = {
    upsert: async (samples: { id: string }[]) => { for (const s of samples) store.set(s.id, s); },
    remove: async (ids: string[]) => { for (const id of ids) store.delete(id); },
    loadSecret: async () => savedSecret,
    saveSecret: async (secret: string) => { savedSecret ??= secret; },
  };

  // node:http request -> Request, Response -> node:http response
  server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const init: RequestInit = { method: req.method, headers };
    if (req.method !== "GET" && req.method !== "HEAD") init.body = Buffer.concat(chunks);
    const out: Response = await ref.handle(new Request(`http://localhost${req.url}`, init), config, memory);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

  console.log(`Reference code from ${docPath}\n`);
  const vectors = buildVectors(Math.floor(Date.now() / 1000), { random: true });
  failures += await runLive(url, vectors);

  savedSecret === SECRET ? console.log("  ok    the claim saved the test secret") : (failures++, console.log("  FAIL  the saved secret is not the test secret"));
  const want = expectedStore(vectors);
  const allowed = new Set([...want.mustHold, ...want.mayHold]);
  const missing = want.mustHold.filter((id) => !store.has(id));
  const leftover = want.mustNotHold.filter((id) => store.has(id));
  const unexpected = [...store.keys()].filter((id) => !allowed.has(id));
  if (missing.length || leftover.length || unexpected.length) {
    failures++;
    console.log(`  FAIL  store: missing [${missing}], should be deleted [${leftover}], unexpected [${unexpected}]`);
  } else {
    console.log(`  ok    store holds the expected ${want.mustHold.length} samples (plus ${[...store.keys()].length - want.mustHold.length} optional)`);
  }
} catch (e) {
  failures++;
  console.log(`  FAIL  ${(e as Error).stack ?? e}`);
} finally {
  server?.close();
  await rm(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
