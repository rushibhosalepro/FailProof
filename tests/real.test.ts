process.env.SIE_MODE = 'mock';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPipeline } from '../src/pipeline.js';
import { FailProofSIE } from '../src/sie.js';
import { AuditLog } from '../src/audit.js';
import type { CIRun } from '../src/types.js';

const sie = new FailProofSIE();

function run(id: string, log: string): CIRun {
  return { id, repo: 'vercel/next.js', branch: 'x', commit: 'y', log };
}

describe('real signals', () => {
  it('reads a prettier failure as a regression with file', async () => {
    const log = [
      '$ prettier --check .',
      'Checking formatting...',
      '[warn] docs/x/turbopackSeedCacheFromWorktree.mdx',
      '[warn] Code style issues found in the above file. Run Prettier with --write to fix.',
      'ERROR: "prettier-check" exited with 1.',
      '##[error]Process completed with exit code 1.',
    ].join('\n');
    const v = await runPipeline(run('r', log), [], sie, new AuditLog());
    assert.equal(v.classification.kind, 'regression');
    assert.ok(v.signature.file?.endsWith('.mdx'));
    assert.equal(v.decision.action, 'patch');
  });

  it('reads a missing artifact as infra', async () => {
    const log = [
      'Downloading single artifact',
      '##[error]Unable to download artifact(s): Artifact not found for name: next-swc-aarch64-unknown-linux-gnu',
      'Please ensure that your artifact is not expired.',
    ].join('\n');
    const v = await runPipeline(run('i', log), [], sie, new AuditLog());
    assert.equal(v.classification.kind, 'infra');
    assert.equal(v.decision.action, 'escalate');
  });
});
