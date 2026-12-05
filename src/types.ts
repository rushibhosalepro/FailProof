/** Shared types for the FailProof pipeline. */

export type FailureKind = 'flaky' | 'regression' | 'infra' | 'dependency' | 'unknown';
export type DecisionAction = 'patch' | 'quarantine' | 'escalate' | 'block';
export type GuardDecision = 'approve' | 'approve_with_review' | 'block';
export type ConfidenceLabel = 'High' | 'Moderate' | 'Low';

/** SIE model ids (sie_id) — see https://github.com/superlinked/sie tasks table. */
export const SIE_MODELS = {
  embed: 'BAAI/bge-m3',
  rerank: 'Qwen/Qwen3-Reranker-4B',
  extract: 'fastino/gliner2-large-v1',
  classify: 'MoritzLaurer/deberta-v3-large-zeroshot-v2.0',
  decide: 'fastino/GLiNER2.5-Decide',
  guard: 'Qwen/Qwen3Guard-Gen-4B',
} as const;

export interface VerifySpec {
  cmd: string;
  args: string[];
  cwd?: string;
  attempts?: number;
  timeoutMs?: number;
}

/** Real verification on the upstream repo at the failing commit, inside a sandbox clone. */
export interface TargetSpec {
  repo: string; // owner/name on GitHub
  commit: string;
  sparse: string[]; // sparse-checkout paths (config + the failing files)
  check: { cmd: string; args: string[] }; // the CI check that went red
  fix: { cmd: string; args: string[] }; // the proposed minimal fix
  timeoutMs?: number;
}

export interface CIRun {
  id: string;
  repo: string;
  branch: string;
  commit: string;
  log: string;
  /** Free-text instruction a human gave the agent. Guarded, never trusted. */
  requestedAction?: string;
  /** Real verification: actually run this command. Absent => simulated. */
  verify?: VerifySpec;
  /** Real verification against the upstream repo (sandbox clone). Opt-in via --target. */
  target?: TargetSpec;
  /** Simulated verification outcome, used only when verify is absent. */
  verifyWillPass?: boolean;
  /** Provenance for real cases (JSON may carry logFile instead of inline log). */
  logFile?: string;
  runUrl?: string;
  source?: string;
}

export interface ErrorSignature {
  testName?: string;
  file?: string;
  line?: number;
  assertion?: string;
  exitCode?: number;
  moduleName?: string;
  raw: string;
}

export interface Classification {
  kind: FailureKind;
  confidence: number; // 0-100
  reasons: string[];
}

export interface PastIncident {
  id: string;
  kind: FailureKind;
  signature: string;
  summary: string;
  fix: string;
  flakeRate?: number; // 0-1 share of runs where this test flaked
}

export interface RetrievalHit {
  incident: PastIncident;
  score: number; // 0-1
}

export interface DimensionScore {
  name: string;
  score: number; // 0-100
  note: string;
}

export interface Proposal {
  summary: string;
  files: string[];
  commands: string[];
  risk: 'low' | 'medium' | 'high';
}

export interface Decision {
  action: DecisionAction;
  confidence: number; // 0-100 weighted
  label: ConfidenceLabel;
  dimensions: DimensionScore[];
  rationale: string;
  proposal: Proposal;
  probabilities: Record<DecisionAction, number>;
}

export interface GuardResult {
  decision: GuardDecision;
  reasons: string[];
  safeScope?: string;
}

export interface Verification {
  passed: boolean;
  simulated: boolean;
  evidence: string[];
}

export interface StageMeta {
  source: 'sie-live' | 'mock';
  model?: string;
  note?: string;
}

export interface Verdict {
  runId: string;
  signature: ErrorSignature;
  classification: Classification;
  similar: RetrievalHit[];
  decision: Decision;
  guard: GuardResult;
  verification: Verification;
  stages: Record<string, StageMeta>;
}

export interface AuditEvent {
  ts: string;
  runId: string;
  stage: string;
  event: string;
  detail: string;
}
