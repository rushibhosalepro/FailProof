process.env.SIE_MODE = 'mock';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { confidenceLabel, runPipeline } from '../src/pipeline.js';
import { FailProofSIE } from '../src/sie.js';
import { AuditLog } from '../src/audit.js';
import type { CIRun } from '../src/types.js';

const sie = new FailProofSIE();

function run(id: string, log: string): CIRun {
  return { id, repo: 'demo/shop-app', branch: 'main', commit: 'abc123', log };
}

describe('pipeline', () => {
  it('classifies infra, dependency and unknown failures', async () => {
    const oom = await runPipeline(
      run('i', 'FATAL ERROR: JavaScript heap out of memory\nExit code 134\n'),
      [],
      sie,
      new AuditLog(),
    );
    assert.equal(oom.classification.kind, 'infra');
    assert.equal(oom.decision.action, 'escalate');

    const dep = await runPipeline(
      run('d', "Error: Cannot find module 'stripe'\ncode: MODULE_NOT_FOUND\n"),
      [],
      sie,
      new AuditLog(),
    );
    assert.equal(dep.classification.kind, 'dependency');

    const mystery = await runPipeline(run('u', 'process finished, no output captured\n'), [], sie, new AuditLog());
    assert.equal(mystery.classification.kind, 'unknown');
    assert.equal(mystery.decision.action, 'escalate');
  });

  it('says so when no past incident matches', async () => {
    const v = await runPipeline(
      run('n', 'FAIL cart/total.test.ts\n● Cart › applies discount\nAssertionError: Expected 1, Received 2\n'),
      [],
      sie,
      new AuditLog(),
    );
    assert.deepEqual(v.similar, []);
    assert.match(v.decision.dimensions[0].note, /no match found/);
  });

  it('labels confidence at 80/50 thresholds', () => {
    assert.equal(confidenceLabel(80), 'High');
    assert.equal(confidenceLabel(79), 'Moderate');
    assert.equal(confidenceLabel(50), 'Moderate');
    assert.equal(confidenceLabel(49), 'Low');
  });
});
