import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { runCommand, type CommandResult } from './tools.js';
import type { TargetSpec, Verification } from './types.js';

/** Resolve npx without a shell (Windows cannot exec npx.cmd with shell:false). */
export function npxCommand(): { cmd: string; prefix: string[] } {
  if (process.platform === 'win32') {
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (existsSync(cli)) return { cmd: process.execPath, prefix: [cli] };
  }
  return { cmd: 'npx', prefix: [] };
}

const SAFE_REF = /^[A-Za-z0-9._\/-]+$/;
const SAFE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_SPARSE = /^\/?[A-Za-z0-9_.@\/-]+$/;

function short(r: CommandResult): string {
  const text = (r.stderr || r.stdout).trim().split('\n').filter(Boolean);
  return (text[text.length - 1] ?? '').slice(0, 160);
}

/**
 * Real verification against the target repository at the failing commit.
 * 1. sparse, shallow, blobless fetch of the exact commit into .failproof/targets/
 * 2. reproduce the CI failure (must be red, else the signal is not confirmed)
 * 3. apply the proposed fix inside the sandbox clone only (never the upstream repo)
 * 4. re-run the same check (must be green) and capture the diff as the patch
 */
export async function verifyOnTarget(rootDir: string, runId: string, t: TargetSpec): Promise<Verification> {
  const evidence: string[] = [];
  if (!SAFE_REPO.test(t.repo) || !SAFE_REF.test(t.commit) || !t.sparse.every((s) => SAFE_SPARSE.test(s))) {
    return { passed: false, simulated: false, evidence: ['target spec rejected: unsafe repo, commit, or path'] };
  }
  const base = resolve(rootDir, '.failproof', 'targets');
  const dir = resolve(base, runId.replace(/[^A-Za-z0-9._-]/g, '_'));
  if (!(dir + sep).startsWith(base + sep)) {
    return { passed: false, simulated: false, evidence: ['target dir escapes sandbox'] };
  }
  const git = async (args: string[], timeout = 300_000) => runCommand('git', args, dir, timeout);

  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    const steps: string[][] = [
      ['init', '-q'],
      ['remote', 'add', 'origin', `https://github.com/${t.repo}.git`],
      ['config', 'core.sparseCheckout', 'true'],
      ['sparse-checkout', 'init', '--no-cone'],
      ['sparse-checkout', 'set', ...t.sparse],
      ['fetch', '--depth', '1', '--filter=blob:none', 'origin', t.commit],
      ['checkout', '-q', 'FETCH_HEAD'],
    ];
    for (const s of steps) {
      const r = await git(s);
      if (r.code !== 0) {
        rmSync(dir, { recursive: true, force: true });
        return { passed: false, simulated: false, evidence: [`git ${s[0]} failed: ${short(r)}`] };
      }
    }
    evidence.push(`fetched ${t.repo}@${t.commit.slice(0, 10)} (sparse, ${t.sparse.length} path(s))`);
  } else {
    await git(['checkout', '-q', '--', '.']);
    evidence.push(`reused sandbox ${t.repo}@${t.commit.slice(0, 10)} (reset to commit)`);
  }

  const run = (c: { cmd: string; args: string[] }) => {
    const npx = c.cmd === 'npx' ? npxCommand() : { cmd: c.cmd, prefix: [] as string[] };
    return runCommand(npx.cmd, [...npx.prefix, ...c.args], dir, t.timeoutMs ?? 180_000);
  };

  const before = await run(t.check);
  evidence.push(`reproduce: exit ${before.code} in ${before.ms}ms${before.code !== 0 ? ' (red confirmed)' : ''}`);
  if (before.code === 0) {
    evidence.push('failure did not reproduce at this commit — not applying a fix');
    return { passed: false, simulated: false, evidence };
  }

  const fixed = await run(t.fix);
  evidence.push(`apply fix in sandbox: exit ${fixed.code}`);
  if (fixed.code !== 0) return { passed: false, simulated: false, evidence };

  const diff = await git(['diff', '--stat']);
  evidence.push(`patch: ${diff.stdout.trim().split('\n').pop() || 'no change'}`);

  const after = await run(t.check);
  evidence.push(`re-check: exit ${after.code} in ${after.ms}ms${after.code === 0 ? ' (green)' : ''}`);
  return { passed: after.code === 0, simulated: false, evidence };
}
