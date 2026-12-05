import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPR, runCommand, safeRead, safeWrite } from '../src/tools.js';

describe('tools', () => {
  it('runs commands and reports real exit codes', async () => {
    const ok = await runCommand(process.execPath, ['-e', 'process.exit(0)'], process.cwd());
    assert.equal(ok.code, 0);
    const bad = await runCommand(process.execPath, ['-e', 'process.exit(3)'], process.cwd());
    assert.equal(bad.code, 3);
  });

  it('confines reads and writes to the repo and allowlist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fp-'));
    mkdirSync(join(dir, 'runs'), { recursive: true });
    safeWrite(dir, join('runs', 'a.txt'), 'x');
    assert.equal(safeRead(dir, join('runs', 'a.txt')), 'x');
    assert.throws(() => safeWrite(dir, 'src/evil.txt', 'x'), /allowlist/);
    assert.throws(() => safeWrite(dir, '../escape.txt', 'x'), /allowlist/);
    assert.throws(() => safeRead(dir, '../escape.txt'), /outside repo/);
  });

  it('openPR dry-run never shells out', async () => {
    const r = await openPR(process.cwd(), { title: 't', body: 'b', dryRun: true });
    assert.equal(r.dryRun, true);
    assert.match(r.note, /dry-run/);
  });
});
