import '../src/env.js';
import { SIEClient } from '@superlinked/sie-sdk';

/** Dev utility: compare classify inputs (raw vs cleaned, with/without instruction). */
async function main(): Promise<void> {
  const baseUrl = process.env.SIE_BASE_URL || undefined;
  const client = new SIEClient(baseUrl, { timeoutMs: 120_000, waitForCapacity: true });
  const model = 'MoritzLaurer/deberta-v3-large-zeroshot-v2.0';
  const labelSets: [string, string[]][] = [
    ['short', ['flaky test', 'code regression', 'infrastructure failure', 'dependency failure']],
    [
      'descriptive',
      [
        'a flaky test that passes on retry without code changes',
        'a code regression or bug that breaks tests',
        'an infrastructure or CI environment failure',
        'a missing or broken software dependency',
      ],
    ],
  ];
  const texts: [string, string][] = [
    ['flaky-raw', 'FAIL auth/login.test.ts\n● Auth › rejects expired token\nTimeout: waited 5000ms for response; socket hang up\nat auth/login.test.ts:87:15\nTests: 1 failed, 24 passed\n'],
    ['flaky-clean', 'FAIL auth/login.test.ts: rejects expired token. Timeout: waited 5000ms for response; socket hang up.'],
    ['regression-raw', 'FAIL cart/total.test.ts\n● Cart › applies discount\nAssertionError: Expected 42, Received 39\nat cart/total.test.ts:51:22\nTests: 1 failed, 18 passed\n'],
    ['infra-raw', 'RUNS api/search.test.ts\nFATAL ERROR: JavaScript heap out of memory\nExit code 134\nRunner: ubuntu-8x, node 24\n'],
  ];
  for (const [setName, labels] of labelSets) {
    for (const [name, text] of texts) {
      try {
        const res = (await client.extract(
          model,
          { text },
          { labels, threshold: 0 },
        )) as { classifications?: { label: string; score: number }[] };
        const single = Array.isArray(res) ? res[0] : res;
        const cl = (single as { classifications?: { label: string; score: number }[] }).classifications ?? [];
        console.log(`${setName} ${name} :: ${cl.map((c) => `${c.label.slice(0, 18)}=${c.score.toFixed(2)}`).join(' ')}`);
      } catch (err) {
        console.log(`${setName} ${name} ERROR: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
}

await main();
