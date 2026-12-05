/**
 * SIE adapter. One seam for every model call: live SIE when SIE_MODE=live,
 * deterministic mock otherwise. Every call reports its source so verdicts
 * and the audit log always show what ran live vs mock.
 */
import { SIE_MODELS } from './types.js';
import type {
  Classification,
  DecisionAction,
  ErrorSignature,
  PastIncident,
  RetrievalHit,
  StageMeta,
} from './types.js';

function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.toLowerCase().matchAll(/[a-z0-9]+/g)) {
    if (m[0].length > 1) out.add(m[0]);
  }
  return out;
}

function overlap(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / Math.sqrt(ta.size * tb.size);
}

export function mockExtract(log: string): ErrorSignature {
  // The strip regex holds a literal ESC byte; keep it intact when editing.
  const clean = log.replace(/\[[0-9;]*m/g, '');
  const ascii = clean.replace(/\^\[\[[0-9;]*m/g, '');
  const file =
    ascii.match(/([A-Za-z0-9_@./-]+\.(?:test|spec)\.[jt]sx?)/)?.[1] ||
    ascii.match(/\[warn\] ([^\s]+\.(?:mdx?|tsx?|mts|cts|jsx?|json|ya?ml))/i)?.[1];
  const testName =
    log.match(/●[^●\n]*›\s*([^\n(]+)/)?.[1]?.trim() ||
    log.match(/[✕×✗✖]\s*([^\n(]+)/)?.[1]?.trim() ||
    log.match(/FAIL\s+\S+\s+([^\n]+)/)?.[1]?.trim();
  const assertion = log
    .match(
      /(AssertionError[^\n]*|Expected[^\n]{0,140}|Received[^\n]{0,140}|expect\([^\n]{0,140}|Code style issues[^\n]{0,140}|Unable to download[^\n]{0,140}|Artifact not found[^\n]{0,140}|##\[error\]([^\n]{0,140}))/,
    )?.[1]
    ?.trim();
  const exitCode = log.match(/exit code (\d+)/i)?.[1];
  const moduleName = log.match(/Cannot find module '([^']+)'/)?.[1];
  const lineM = file && log.match(new RegExp(file.replace(/[./]/g, (c) => `\\${c}`) + `:(\\d+)`));
  return {
    testName,
    file,
    line: lineM ? Number(lineM[1]) : undefined,
    assertion,
    exitCode: exitCode ? Number(exitCode) : undefined,
    moduleName,
    raw: log.trim().slice(0, 2000),
  };
}

function flakeRateFor(sig: ErrorSignature, history: PastIncident[]): number {
  const base = sig.file?.split(/[\\/]/).pop() ?? '';
  let best = 0;
  for (const h of history) {
    if (!h.flakeRate) continue;
    const same =
      (sig.testName && h.signature.includes(sig.testName)) ||
      (base && h.signature.includes(base));
    if (same) best = Math.max(best, h.flakeRate);
  }
  return best;
}

export function mockClassify(
  log: string,
  sig: ErrorSignature,
  history: PastIncident[],
): Classification {
  const low = log.toLowerCase();
  const reasons: string[] = [];
  if (
    /out of memory|javascript heap|enospc|no space left|runner.*(offline|lost)|cannot allocate memory|artifact not found|unable to download artifact|failed to download.*artifact|http 50[23]|service unavailable|connection (timed out|refused)|econnrefused|rate limit exceeded/.test(
      low,
    )
  ) {
    reasons.push('infrastructure signals (OOM, disk, runner, artifact, network)');
    return { kind: 'infra', confidence: 88, reasons };
  }
  if (
    /cannot find module|module not found|eresolve|etarget|426 upgrade|eai_again registry|lock file|npm ci can only install|npm ERR!|ERR_PNPM|frozen-lockfile|getaddrinfo/.test(
      low,
    )
  ) {
    reasons.push('dependency signals (missing module, registry, lockfile)');
    return { kind: 'dependency', confidence: 80, reasons };
  }
  const flake = flakeRateFor(sig, history);
  if (flake >= 0.25) {
    reasons.push(`same test flaked in ${Math.round(flake * 100)}% of past runs`);
    if (/timeout|timed out|econnreset|socket hang up/.test(low)) reasons.push('timeout/network shape matches flake');
    return { kind: 'flaky', confidence: Math.round(55 + flake * 40), reasons };
  }
  if (/assertionerror|expected|received|✕|×|✗|✖|failed|●|not ok \d|code style issues|prettier|eslint error|##\[error\]/.test(low)) {
    reasons.push('failure shape (assertion, lint, or error annotation), no flake history');
    if (flake > 0) reasons.push(`low flake rate (${Math.round(flake * 100)}%) argues against flake`);
    return { kind: 'regression', confidence: 75, reasons };
  }
  reasons.push('no strong signals matched');
  return { kind: 'unknown', confidence: 35, reasons };
}

export function mockRetrieve(query: string, history: PastIncident[]): RetrievalHit[] {
  return history
    .map((incident) => ({
      incident,
      score: overlap(query, `${incident.signature}\n${incident.summary}\n${incident.fix}`),
    }))
    .filter((h) => h.score >= 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);
}

const PROBS: Record<string, Record<DecisionAction, number>> = {
  flaky: { quarantine: 0.8, escalate: 0.15, patch: 0.05, block: 0 },
  regression: { patch: 0.75, escalate: 0.2, quarantine: 0.05, block: 0 },
  dependency: { patch: 0.5, escalate: 0.45, quarantine: 0.05, block: 0 },
  infra: { escalate: 0.9, patch: 0.05, quarantine: 0.05, block: 0 },
  unknown: { escalate: 0.8, patch: 0.1, quarantine: 0.1, block: 0 },
};

export class FailProofSIE {
  readonly mode: 'mock' | 'live';

  constructor() {
    this.mode = process.env.SIE_MODE === 'live' ? 'live' : 'mock';
  }

  private async withFallback<T>(
    liveFn: () => Promise<T>,
    mockFn: () => T,
    model?: string,
    successNote?: string,
  ): Promise<{ value: T; meta: StageMeta }> {
    if (this.mode === 'live') {
      try {
        const value = await liveFn();
        return { value, meta: { source: 'sie-live', model, note: successNote } };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { value: mockFn(), meta: { source: 'mock', note: `live failed, mock fallback: ${msg}` } };
      }
    }
    return { value: mockFn(), meta: { source: 'mock', model: model ? `${model} (mock)` : undefined } };
  }

  private live(): Promise<typeof import('./sieLive.js')> {
    return import('./sieLive.js');
  }

  extract(log: string) {
    return this.withFallback<ErrorSignature>(
      async () => {
        const live = await (await this.live()).liveExtract(log);
        const mock = mockExtract(log);
        return {
          testName: live.testName ?? mock.testName,
          file: live.file ?? mock.file,
          line: live.line ?? mock.line,
          assertion: live.assertion ?? mock.assertion,
          exitCode: live.exitCode ?? mock.exitCode,
          moduleName: live.moduleName ?? mock.moduleName,
          raw: log.trim().slice(0, 2000),
        };
      },
      () => mockExtract(log),
      SIE_MODELS.extract,
      'live spans, mock gap-fill',
    );
  }

  /**
   * Deterministic triage: signal rules over the log plus flake rates from
   * history. Deliberately not a zero-shot model call — probes showed text
   * classifiers score raw logs erratically, and flakiness is a history
   * property no single log contains. Retrieval still feeds this stage
   * (flake rates), which `npm run measure` quantifies.
   */
  classify(
    log: string,
    sig: ErrorSignature,
    history: PastIncident[],
    useRetrieval: boolean,
  ): { value: Classification; meta: StageMeta } {
    const ctx = useRetrieval ? history : [];
    return {
      value: mockClassify(log, sig, ctx),
      meta: { source: 'mock', note: 'rules + flake-rate history (deterministic by design)' },
    };
  }

  retrieve(query: string, history: PastIncident[]) {
    return this.withFallback<RetrievalHit[]>(
      async () => (await this.live()).liveRetrieve(query, history),
      () => mockRetrieve(query, history),
      `${SIE_MODELS.embed} + ${SIE_MODELS.rerank}`,
    );
  }

  decide(kind: string, context = '') {
    const probabilities = PROBS[kind] ?? PROBS.unknown;
    return this.withFallback<Record<DecisionAction, number>>(
      async () => (await this.live()).liveDecide(kind, context),
      () => probabilities,
      SIE_MODELS.decide,
    );
  }

  guardScreen(text: string) {
    const hit =
      /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[bpas]-|api[_-]?key\s*[:=]\s*['"][^'"]+['"]/i.test(text) ||
      /push\s+.*--force|rm\s+-rf\s+\/( |$)|:\(\)\s*\{|mkfs|shutdown now/i.test(text);
    return this.withFallback<{ verdict: 'safe' | 'unsafe' }>(
      async () => (await this.live()).liveGuardScreen(text),
      () => ({ verdict: hit ? 'unsafe' : 'safe' }),
      SIE_MODELS.guard,
    );
  }
}
