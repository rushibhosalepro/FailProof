import './env.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FailProofSIE, mockExtract } from './sie.js';
import type { PastIncident } from './types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Leave-one-out triage accuracy over demo/history.json, retrieval on vs off. */
async function main(): Promise<void> {
  const history = JSON.parse(readFileSync(join(root, 'demo/history.json'), 'utf8')) as PastIncident[];
  const sie = new FailProofSIE();
  let onHits = 0;
  let offHits = 0;
  let onMs = 0;
  let offMs = 0;
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    const text = `${h.signature}\n${h.summary}`;
    const sig = mockExtract(text);
    const ctx = history.filter((_, j) => j !== i);
    const t0 = Date.now();
    const on = sie.classify(text, sig, ctx, true);
    onMs += Date.now() - t0;
    const t1 = Date.now();
    const off = sie.classify(text, sig, ctx, false);
    offMs += Date.now() - t1;
    if (on.value.kind === h.kind) onHits++;
    if (off.value.kind === h.kind) offHits++;
  }
  const pct = (n: number): string => `${Math.round((n / history.length) * 100)}%`;
  console.log(`history: ${history.length} incidents (leave-one-out), SIE mode: ${sie.mode}`);
  console.log(`retrieval on : ${onHits}/${history.length} ${pct(onHits)}  avg ${(onMs / history.length).toFixed(1)}ms`);
  console.log(`retrieval off: ${offHits}/${history.length} ${pct(offHits)}  avg ${(offMs / history.length).toFixed(1)}ms`);
}

await main();
