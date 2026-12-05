import '../src/env.js';
import { SIEClient } from '@superlinked/sie-sdk';

/** Dev utility: print the live SIE model catalog (name + outputs). */
async function main(): Promise<void> {
  const baseUrl = process.env.SIE_BASE_URL || undefined;
  const client = new SIEClient(baseUrl, { timeoutMs: 60_000, waitForCapacity: false });
  const models = (await client.listModels()) as { name: string; outputs?: string[] }[];
  for (const m of models) console.log(`${m.name} :: ${(m.outputs ?? []).join(',')}`);
  console.log(`\ntotal: ${models.length}`);
}

await main();
