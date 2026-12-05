import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FailProofSIE } from './sie.js';
import { runPipeline } from './pipeline.js';
import { AuditLog } from './audit.js';
import { toMarkdown } from './report.js';
import type { CIRun, PastIncident } from './types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

async function main(): Promise<void> {
  const cases = JSON.parse(readFileSync(join(root, 'demo/cases.json'), 'utf8')) as CIRun[];
  const history = JSON.parse(readFileSync(join(root, 'demo/history.json'), 'utf8')) as PastIncident[];
  const sie = new FailProofSIE();
  const audit = new AuditLog();
  console.log(`FailProof demo — SIE mode: ${sie.mode}\n`);
  const verdicts = [];
  for (const run of cases) {
    const v = await runPipeline(run, history, sie, audit);
    verdicts.push(v);
    const verify = v.guard.decision === 'block' ? 'BLOCKED' : v.verification.passed ? 'PASS' : 'PENDING';
    console.log(
      `▸ ${v.runId} → ${v.classification.kind} (${v.classification.confidence}) → ${v.decision.action.toUpperCase()} [${v.decision.label} ${v.decision.confidence}] guard=${v.guard.decision} verify=${verify}`,
    );
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = join(root, 'runs', stamp);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'verdicts.json'), JSON.stringify(verdicts, null, 2));
  writeFileSync(join(outDir, 'audit.jsonl'), `${audit.all.map((e) => JSON.stringify(e)).join('\n')}\n`);
  writeFileSync(join(outDir, 'report.md'), toMarkdown(verdicts));
  console.log(`\nWrote ${outDir}/report.md, verdicts.json, audit.jsonl`);
}

await main();
