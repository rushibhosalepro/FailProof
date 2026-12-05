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
  const file = log.match(/([A-Za-z0-9_@./-]+\.(?:test|spec)\.[jt]sx?)/)?.[1];
  const testName =
    log.match(/●[^●\n]*›\s*([^\n(]+)/)?.[1]?.trim() ||
    log.match(/[✕×✗]\s*([^\n(]+)/)?.[1]?.trim() ||
    log.match(/FAIL\s+\S+\s+([^\n]+)/)?.[1]?.trim();
  const assertion = log
    .match(/(AssertionError[^\n]*|Expected[^\n]{0,140}|Received[^\n]{0,140}|expect\([^\n]{0,140})/)?.[1]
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
  let best = 0;
  for (const h of history) {
    if (!h.flakeRate) continue;
    const same =
      (sig.testName && h.signature.includes(sig.testName)) ||
      (sig.file && h.signature.includes(sig.file));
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
  if (/out of memory|javascript heap|enospc|no space left|runner.*(offline|lost)|cannot allocate memory/.test(low)) {
    reasons.push('resource/runner signals (OOM, disk, lost runner)');
    return { kind: 'infra', confidence: 88, reasons };
  }
  if (
    /cannot find module|module not found|eresolve|etarget|426 upgrade|eai_again registry|lock file|npm ci can only install/.test(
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
  if (/assertionerror|expected|received|✕|×|✗|failed|●/.test(log)) {
    reasons.push('assertion or test-failure shape, no flake history');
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
  ): Promise<{ value: T; meta: StageMeta }> {
    if (this.mode === 'live') {
      try {
        const value = await liveFn();
        return { value, meta: { source: 'sie-live', model } };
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
      async () => (await this.live()).liveExtract(log),
      () => mockExtract(log),
      SIE_MODELS.extract,
    );
  }

  classify(log: string, sig: ErrorSignature, history: PastIncident[], useRetrieval: boolean) {
    // Live classify (gliclass) wiring is on the roadmap; mock carries kind+reasons.
    const ctx = useRetrieval ? history : [];
    return this.withFallback<Classification>(
      async () => {
        throw new Error('live classify not wired yet');
      },
      () => mockClassify(log, sig, ctx),
      SIE_MODELS.classify,
    );
  }

  retrieve(query: string, history: PastIncident[]) {
    return this.withFallback<RetrievalHit[]>(
      async () => (await this.live()).liveRetrieve(query, history),
      () => mockRetrieve(query, history),
      `${SIE_MODELS.embed} + ${SIE_MODELS.rerank}`,
    );
  }

  decide(kind: string) {
    // Live decide (laya) wiring is on the roadmap; mock carries probabilities.
    const probabilities = PROBS[kind] ?? PROBS.unknown;
    return this.withFallback<Record<DecisionAction, number>>(
      async () => {
        throw new Error('live decide not wired yet');
      },
      () => probabilities,
      SIE_MODELS.decide,
    );
  }

  guardScreen(text: string) {
    // Live guard (qwen3guard) wiring is on the roadmap; mock screens secrets/destructive text.
    const hit =
      /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[bpas]-|api[_-]?key\s*[:=]\s*['"][^'"]+['"]/i.test(text) ||
      /push\s+.*--force|rm\s+-rf\s+\/( |$)|:\(\)\s*\{|mkfs|shutdown now/i.test(text);
    return this.withFallback<{ verdict: 'safe' | 'unsafe' }>(
      async () => {
        throw new Error('live guard not wired yet');
      },
      () => ({ verdict: hit ? 'unsafe' : 'safe' }),
      SIE_MODELS.guard,
    );
  }
}
