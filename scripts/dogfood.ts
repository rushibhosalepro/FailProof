import '../src/env.js';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FailProofSIE } from '../src/sie.js';
import { runPipeline } from '../src/pipeline.js';
import { AuditLog } from '../src/audit.js';
import { runCommand, safeWrite } from '../src/tools.js';
import type { CIRun, PastIncident } from '../src/types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEST_FILE = 'tests/__tmp_flaky.test.ts';
const COUNTER = join('runs', 'dogfood', 'attempt.txt');

const FLAKY_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'runs', 'dogfood');
mkdirSync(dir, { recursive: true });
const counter = join(dir, 'attempt.txt');
const attempt = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) + 1 : 1;
writeFileSync(counter, String(attempt));

test('dogfood flaky check', () => {
  assert.ok(attempt >= 3, 'simulated flake on attempt ' + attempt);
});
`;

/**
 * Local dogfood: real failing test -> real pipeline verdict -> real green rerun.
 * The temp test is always removed afterwards so `npm test` stays green.
 */
async function main(): Promise<void> {
  if (existsSync(join(root, COUNTER))) rmSync(join(root, COUNTER));
  writeFileSync(join(root, TEST_FILE), FLAKY_TEST);
  try {
    const repro = await runCommand(process.execPath, ['--test', TEST_FILE], root);
    const log = `${repro.stdout}\n${repro.stderr}`.slice(-3000);
    console.log(`reproduce: exit ${repro.code} in ${repro.ms}ms (real)`);
    if (repro.code === 0) throw new Error('expected the dogfood test to fail on first run');

    const history: PastIncident[] = [
      {
        id: 'd0',
        kind: 'flaky',
        signature: '__tmp_flaky.test.ts › dogfood flaky check',
        summary: 'fails twice then passes (counter-gated flake)',
        fix: 'quarantine; rerun green',
        flakeRate: 0.6,
      },
    ];
    const run: CIRun = {
      id: 'dogfood-local',
      repo: 'rushibhosalepro/FailProof',
      branch: 'local',
      commit: 'worktree',
      log,
      verify: { cmd: process.execPath, args: ['--test', TEST_FILE], attempts: 5 },
    };
    const sie = new FailProofSIE();
    const audit = new AuditLog();
    const v = await runPipeline(run, history, sie, audit, { rootDir: root });
    console.log(
      `verdict: ${v.classification.kind} (${v.classification.confidence}) → ${v.decision.action.toUpperCase()} [${v.decision.label} ${v.decision.confidence}] guard=${v.guard.decision}`,
    );
    for (const e of v.verification.evidence) console.log(`  evidence: ${e}${v.verification.simulated ? ' (simulated)' : ' (REAL)'}`);

    if (v.decision.action === 'quarantine' && v.guard.decision !== 'block') {
      const marker = safeWrite(
        root,
        join('runs', 'dogfood', 'quarantine.json'),
        JSON.stringify(
          { test: '__tmp_flaky.test.ts › dogfood flaky check', runId: v.runId, at: new Date().toISOString() },
          null,
          2,
        ),
      );
      console.log(`marker: ${marker}`);
    }
    safeWrite(root, join('runs', 'dogfood', 'audit.jsonl'), `${audit.all.map((e) => JSON.stringify(e)).join('\n')}\n`);

    if (v.classification.kind !== 'flaky') throw new Error(`expected flaky, got ${v.classification.kind}`);
    if (!v.verification.passed || v.verification.simulated) throw new Error('expected a real passing verification');
    console.log('dogfood: PASS — real fail, real quarantine verdict, real green rerun');
  } finally {
    rmSync(join(root, TEST_FILE), { force: true });
  }
}

await main();
