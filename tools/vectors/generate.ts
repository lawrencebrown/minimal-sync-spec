// Writes spec/vectors/vectors.json. The output is deterministic: running it again
// gives the same file. Run: node tools/vectors/generate.ts

import { writeFileSync } from "node:fs";
import { renderVectors, VECTORS_PATH } from "./cases.ts";

writeFileSync(VECTORS_PATH, renderVectors());
console.log(`Wrote ${VECTORS_PATH.pathname}`);
