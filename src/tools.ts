import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
  ms: number;
  timedOut: boolean;
}

/** Run a command with no shell. Never passes through cmd/sh. */
export function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<CommandResult> {
  return new Promise((done) => {
    const t0 = Date.now();
    execFile(
      cmd,
      args,
      { cwd, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, shell: false },
      (err, stdout, stderr) => {
        const code = err && 'code' in err && typeof err.code === 'number' ? err.code : err ? 1 : 0;
        const killed = !!err && (err as { killed?: boolean }).killed === true;
        done({
          code,
          stdout: String(stdout).slice(-4000),
          stderr: String(stderr).slice(-4000),
          ms: Date.now() - t0,
          timedOut: killed,
        });
      },
    );
  });
}

const WRITE_ROOTS = ['runs', '.failproof'];

function inside(rootDir: string, abs: string): boolean {
  const root = resolve(rootDir) + sep;
  return abs.startsWith(root);
}

/** Read a repo-relative file. Throws outside the repo root. */
export function safeRead(rootDir: string, relPath: string, maxBytes = 200_000): string {
  const abs = resolve(rootDir, relPath);
  if (!inside(rootDir, abs)) throw new Error(`read blocked outside repo: ${relPath}`);
  return readFileSync(abs, 'utf8').slice(0, maxBytes);
}

/** Write a repo-relative file. Only runs/ and .failproof/ are writable. */
export function safeWrite(rootDir: string, relPath: string, content: string): string {
  const abs = resolve(rootDir, relPath);
  const allowed = WRITE_ROOTS.some((r) => {
    const base = resolve(rootDir, r) + sep;
    return abs.startsWith(base);
  });
  if (!allowed) throw new Error(`write blocked outside allowlist: ${relPath}`);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

/** Open a GitHub PR. Dry-run by default; real runs need --allow-write. */
export async function openPR(
  rootDir: string,
  opts: { title: string; body: string; dryRun: boolean },
): Promise<{ url?: string; dryRun: boolean; note: string }> {
  if (opts.dryRun) return { dryRun: true, note: `dry-run: would open PR "${opts.title}"` };
  const r = await runCommand('gh', ['pr', 'create', '--title', opts.title, '--body', opts.body], rootDir, 60_000);
  if (r.code !== 0) throw new Error(`gh pr create failed: ${r.stderr || r.stdout}`);
  return { dryRun: false, url: r.stdout.trim(), note: 'PR opened' };
}

export function runsDir(rootDir: string): string {
  return join(rootDir, 'runs');
}
