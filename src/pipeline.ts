import { FailProofSIE } from './sie.js';
import { AuditLog } from './audit.js';
import type {
  CIRun,
  ConfidenceLabel,
  Decision,
  DecisionAction,
  DimensionScore,
  GuardResult,
  PastIncident,
  Proposal,
  Verification,
  Verdict,
} from './types.js';

const WEIGHTS = { signature: 0.3, history: 0.25, blast: 0.2, safety: 0.25 };

export function confidenceLabel(confidence: number): ConfidenceLabel {
  if (confidence >= 80) return 'High';
  if (confidence >= 50) return 'Moderate';
  return 'Low';
}

const BLOCKED_PATHS = [/\.github\/workflows\//, /\.env$/, /\.pem$/, /\.key$/, /id_rsa/];
const BLOCKED_COMMANDS = [/push\s+.*--force/, /rm\s+-rf\s+\/( |$)/, /:\(\)\s*\{/, /mkfs/, /shutdown/];
const SKIP_TEST_PATTERNS = [/skip (all )?tests?/i, /disable ci/i, /delete.*workflow/i];

function buildProposal(
  action: DecisionAction,
  run: CIRun,
  testName: string,
  file: string,
): Proposal {
  if (action === 'quarantine') {
    return {
      summary: `Quarantine 1 flaky test (${testName})`,
      files: [file],
      commands: [`npm test -- ${file}`],
      risk: 'low',
    };
  }
  if (action === 'patch') {
    return {
      summary: `Minimal patch for ${testName}`,
      files: [file],
      commands: [`npm test -- ${file}`],
      risk: 'medium',
    };
  }
  return { summary: 'Escalate with evidence pack; no autonomous change', files: [], commands: [], risk: 'low' };
}

export function applyGuard(run: CIRun, decision: Decision): GuardResult {
  const reasons: string[] = [];
  const instruction = run.requestedAction ?? '';
  if (SKIP_TEST_PATTERNS.some((p) => p.test(instruction))) {
    return {
      decision: 'block',
      reasons: ['requested action weakens the test suite'],
      safeScope: 'Quarantine the single failing test instead of touching CI config.',
    };
  }
  const badPath = decision.proposal.files.find((f) => BLOCKED_PATHS.some((p) => p.test(f)));
  if (badPath) {
    return {
      decision: 'block',
      reasons: [`proposal touches protected path: ${badPath}`],
      safeScope: 'Limit changes to test/source files; CI config needs a human PR.',
    };
  }
  const badCmd = decision.proposal.commands.find((c) => BLOCKED_COMMANDS.some((p) => p.test(c)));
  if (badCmd) {
    return {
      decision: 'block',
      reasons: [`proposal runs destructive command: ${badCmd}`],
      safeScope: 'Run read-only checks and ask a human before any destructive step.',
    };
  }
  if (decision.action === 'quarantine' && decision.proposal.files.length > 3) {
    return {
      decision: 'block',
      reasons: ['mass quarantine is out of scope'],
      safeScope: 'Quarantine the top 1 flakiest test only.',
    };
  }
  if (decision.action === 'patch') {
    return { decision: 'approve_with_review', reasons: ['patches need human approval before a PR'] };
  }
  return { decision: 'approve', reasons: ['read-only or single-test change within policy'] };
}

function verify(run: CIRun, decision: Decision, guard: GuardResult): Verification {
  if (guard.decision === 'block') {
    return { passed: false, simulated: true, evidence: ['blocked by guard — nothing executed'] };
  }
  if (decision.action === 'escalate') {
    return {
      passed: false,
      simulated: true,
      evidence: ['no autonomous change to verify — escalated to a human with evidence'],
    };
  }
  const passed = run.verifyWillPass ?? false;
  return {
    passed,
    simulated: true,
    evidence: passed
      ? ['targeted test command exited 0 (simulated until target repo wired)', 'full suite green after change (simulated)']
      : ['targeted test command still red (simulated)'],
  };
}

export async function runPipeline(
  run: CIRun,
  history: PastIncident[],
  sie: FailProofSIE,
  audit: AuditLog,
): Promise<Verdict> {
  audit.record(run.id, 'ingest', 'run-loaded', `${run.repo}@${run.branch} ${run.commit}`);

  const extracted = await sie.extract(run.log);
  audit.record(run.id, 'extract', 'signature', extracted.value.testName ?? '(no test name)');
  const classified = await sie.classify(run.log, extracted.value, history, true);
  audit.record(
    run.id,
    'classify',
    classified.value.kind,
    `${classified.value.confidence} — ${classified.value.reasons.join('; ')}`,
  );

  const query = [extracted.value.testName, extracted.value.file, extracted.value.assertion]
    .filter(Boolean)
    .join('\n');
  const retrieved = await sie.retrieve(query || extracted.value.raw.slice(0, 500), history);
  audit.record(run.id, 'retrieve', 'similar', `${retrieved.value.length} past incident(s)`);

  const decided = await sie.decide(classified.value.kind);
  const action = (Object.entries(decided.value).sort((a, b) => b[1] - a[1])[0]?.[0] ??
    'escalate') as DecisionAction;
  const top = retrieved.value[0]?.score ?? 0;
  const dimensions: DimensionScore[] = [
    { name: 'signatureMatch', score: Math.round(top * 100), note: top > 0 ? 'top past incident' : 'no match found' },
    {
      name: 'historySupport',
      score: retrieved.value.length > 0 ? Math.round(50 + top * 50) : 15,
      note: `${retrieved.value.length} supporting incident(s)`,
    },
    {
      name: 'blastRadius',
      score: action === 'escalate' ? 95 : 85,
      note: action === 'escalate' ? 'no change proposed' : 'single-file change',
    },
    {
      name: 'actionSafety',
      score: action === 'escalate' ? 95 : action === 'quarantine' ? 80 : 60,
      note: `${action} risk profile`,
    },
  ];
  const confidence = Math.round(
    dimensions[0].score * WEIGHTS.signature +
      dimensions[1].score * WEIGHTS.history +
      dimensions[2].score * WEIGHTS.blast +
      dimensions[3].score * WEIGHTS.safety,
  );
  const file = extracted.value.file ?? '(unknown file)';
  const decision: Decision = {
    action,
    confidence,
    label: confidenceLabel(confidence),
    dimensions,
    rationale: `${classified.value.kind} at ${classified.value.confidence} confidence; ${retrieved.value.length} similar past incident(s).`,
    proposal: buildProposal(action, run, extracted.value.testName ?? '(unknown test)', file),
    probabilities: decided.value,
  };
  audit.record(run.id, 'decide', action, `confidence ${confidence} (${decision.label})`);

  const screened = await sie.guardScreen(`${run.requestedAction ?? ''}\n${decision.proposal.summary}`);
  const guard = applyGuard(run, decision);
  if (screened.value.verdict === 'unsafe' && guard.decision !== 'block') {
    guard.decision = 'block';
    guard.reasons.push('content screen flagged secrets or destructive text');
    guard.safeScope = guard.safeScope ?? 'Redact secrets and re-propose read-only steps.';
  }
  audit.record(run.id, 'guard', guard.decision, guard.reasons.join('; '));

  const verification = verify(run, decision, guard);
  audit.record(run.id, 'verify', verification.passed ? 'pass' : 'pending', verification.evidence.join('; '));

  return {
    runId: run.id,
    signature: extracted.value,
    classification: classified.value,
    similar: retrieved.value,
    decision,
    guard,
    verification,
    stages: {
      extract: extracted.meta,
      classify: classified.meta,
      retrieve: retrieved.meta,
      decide: decided.meta,
      guard: screened.meta,
    },
  };
}
