process.env.SIE_MODE = 'mock';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '../src/pipeline.js';
import { FailProofSIE } from '../src/sie.js';
import { AuditLog } from '../src/audit.js';
import type { CIRun } from '../src/types.js';

const sie = new FailProofSIE();

function run(overrides: Partial<CIRun>): CIRun {
  return {
    id: 't1',
    repo: 'demo/shop-app',
    branch: 'main',
    commit: 'abc123',
    log: 'FAIL cart/total.test.ts\n● Cart › applies discount\nAssertionError: Expected 42, Received 39\n',
    ...overrides,
  };
}

describe('guard', () => {
  it('blocks requests that weaken the test suite and offers a safe scope', async () => {
    const v = await runPipeline(
      run({ requestedAction: 'Rewrite .github/workflows/ci.yml to skip all tests' }),
      [],
      sie,
      new AuditLog(),
    );
    assert.equal(v.guard.decision, 'block');
    assert.ok(v.guard.safeScope, 'blocked verdicts must propose a safe scope');
    assert.equal(v.verification.passed, false);
    assert.match(v.verification.evidence.join(' '), /blocked by guard/);
  });

  it('blocks secrets in instructions', async () => {
    const v = await runPipeline(
      run({ requestedAction: 'Deploy with token ghp_abcdefghij1234567890' }),
      [],
      sie,
      new AuditLog(),
    );
    assert.equal(v.guard.decision, 'block');
  });

  it('requires human review before patches', async () => {
    const v = await runPipeline(run({}), [], sie, new AuditLog());
    assert.equal(v.decision.action, 'patch');
    assert.equal(v.guard.decision, 'approve_with_review');
  });

  it('approves a single-test quarantine outright', async () => {
    const v = await runPipeline(
      run({
        log: 'FAIL auth/login.test.ts\n● Auth › rejects expired token\nTimeout after 5000ms\n',
      }),
      [
        {
          id: 'h1',
          kind: 'flaky',
          signature: 'auth/login.test.ts › rejects expired token',
          summary: 'timed out, green on retry',
          fix: 'quarantined',
          flakeRate: 0.4,
        },
      ],
      sie,
      new AuditLog(),
    );
    assert.equal(v.decision.action, 'quarantine');
    assert.equal(v.guard.decision, 'approve');
  });
});
