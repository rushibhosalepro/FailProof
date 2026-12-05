import './env.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';
import { FailProofSIE } from './sie.js';
import { ALLOWED_ACTIONS, NEEDS_APPROVAL, runPipeline } from './pipeline.js';
import { AuditLog } from './audit.js';
import { toMarkdown } from './report.js';
import type { CIRun, PastIncident } from './types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function ask(q: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => {
      rl.close();
      done(a.trim().toLowerCase() === 'y');
    });
  });
}

async function main(): Promise<void> {
  const positionals = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const casesPath = positionals[0] ?? 'demo/cases.json';
  const historyPath = positionals[1] ?? 'demo/history.json';
  const cases = JSON.parse(readFileSync(join(root, casesPath), 'utf8')) as CIRun[];
  const history = JSON.parse(readFileSync(join(root, historyPath), 'utf8')) as PastIncident[];
  for (const c of cases) {
    if (c.logFile && !c.log) c.log = readFileSync(join(root, c.logFile), 'utf8');
  }
  const sie = new FailProofSIE();
  const audit = new AuditLog();
  console.log(`FailProof demo — SIE mode: ${sie.mode} — cases: ${casesPath}`);
  console.log(`allowed: ${ALLOWED_ACTIONS.join('; ')}`);
  console.log(`needs approval: ${NEEDS_APPROVAL.join('; ')}\n`);
  const verdicts = [];
  for (const run of cases) {
    const v = await runPipeline(run, history, sie, audit, { rootDir: root, targetMode: process.argv.includes('--target') });
    verdicts.push(v);
    const verify = v.guard.decision === 'block' ? 'BLOCKED' : v.verification.passed ? 'PASS' : 'PENDING';
    console.log(
      `▸ ${v.runId} → ${v.classification.kind} (${v.classification.confidence}) → ${v.decision.action.toUpperCase()} [${v.decision.label} ${v.decision.confidence}] guard=${v.guard.decision} verify=${verify}${v.verification.simulated ? '' : ' (REAL)'}`,
    );
    if (run.runUrl) console.log(`  ${run.runUrl}`);
  }
  const needsReview = verdicts.filter((v) => v.guard.decision === 'approve_with_review');
  if (needsReview.length > 0) {
    if (process.argv.includes('--auto-approve')) {
      audit.record('all', 'approval', 'granted', `${needsReview.length} proposal(s) via --auto-approve`);
      console.log(`\napproval: ${needsReview.length} proposal(s) approved via --auto-approve`);
    } else if (process.stdin.isTTY) {
      const ok = await ask(`\n${needsReview.length} proposal(s) need human approval. Approve? [y/N] `);
      audit.record('all', 'approval', ok ? 'granted' : 'denied', 'operator prompt');
      console.log(ok ? 'approval: granted' : 'approval: denied — proposals stay dry-run');
    } else {
      console.log(`\napproval: ${needsReview.length} proposal(s) pending (non-interactive; pass --auto-approve)`);
    }
  }
  const hits = verdicts.filter((v) => v.similar.length > 0).length;
  const avg = Math.round(verdicts.reduce((s, v) => s + v.decision.confidence, 0) / verdicts.length);
  const real = verdicts.filter((v) => !v.verification.simulated).length;
  console.log(
    `stats: retrieval hit rate ${hits}/${verdicts.length}, avg confidence ${avg}, real verifications ${real}/${verdicts.length}`,
  );
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = join(root, 'runs', stamp);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2));
  writeFileSync(join(outDir, 'audit.jsonl'), `${audit.all.map((e) => JSON.stringify(e)).join('\n')}\n`);
  writeFileSync(join(outDir, 'report.md'), toMarkdown(verdicts));
  console.log(`\nWrote ${outDir}/report.md, verdicts.json, audit.jsonl`);
}

await main();
