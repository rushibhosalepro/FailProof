import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../src/tools.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const prettierBin = join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');

/**
 * Target verification for real-nx-prettier: reproduce the exact CI red on
 * the real file bytes, apply the agent's proposed patch (prettier --write),
 * and re-check green. All three steps execute for real.
 */
async function main(): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // Outside the repo: prettier skips gitignored paths, and runs/ is ignored.
  const work = join(tmpdir(), `failproof-verify-${stamp}`);
  mkdirSync(work, { recursive: true });
  const src = join(root, 'demo', 'real', 'target', 'turbopackSeedCacheFromWorktree.mdx');
  const cfgSrc = join(root, 'demo', 'real', 'target', '.prettierrc.json');
  const file = join(work, 'turbopackSeedCacheFromWorktree.mdx');
  const cfg = join(work, '.prettierrc.json');
  copyFileSync(src, file);
  copyFileSync(cfgSrc, cfg);
  const before = readFileSync(file, 'utf8');

  console.log('target: real next.js docs file at the failing sha (see demo/real/target/provenance.json)');

  const red = await runCommand(process.execPath, [prettierBin, '--config', cfg, '--check', file], root);
  console.log(`reproduce: exit ${red.code} in ${red.ms}ms (real)`);
  if (red.code === 0) throw new Error('expected prettier --check to fail on the failing revision');

  const fix = await runCommand(process.execPath, [prettierBin, '--config', cfg, '--write', file], root);
  console.log(`apply proposal (prettier --write): exit ${fix.code} in ${fix.ms}ms (real)`);
  if (fix.code !== 0) throw new Error(`proposal failed: ${fix.stderr || fix.stdout}`);

  const green = await runCommand(process.execPath, [prettierBin, '--config', cfg, '--check', file], root);
  console.log(`re-check: exit ${green.code} in ${green.ms}ms (real)`);
  if (green.code !== 0) throw new Error('still red after applying the proposal');

  const after = readFileSync(file, 'utf8');
  const a = before.split('\n');
  const b = after.split('\n');
  let shown = 0;
  for (let i = 0; i < Math.max(a.length, b.length) && shown < 8; i++) {
    if (a[i] !== b[i]) {
      console.log(`  line ${i + 1}: -${(a[i] ?? '').slice(0, 120)}`);
      console.log(`  line ${i + 1}: +${(b[i] ?? '').slice(0, 120)}`);
      shown++;
    }
  }
  console.log('verify:target PASS — real red, real patch, real green');
}

await main();
