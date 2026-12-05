/**
 * Live SIE calls through the official SDK. Only loaded in live mode
 * (SIE_MODE=live). Mock mode never imports this file.
 */
import { SIEClient } from '@superlinked/sie-sdk';
import { SIE_MODELS } from './types.js';
import type {
  Classification,
  DecisionAction,
  ErrorSignature,
  FailureKind,
  PastIncident,
} from './types.js';

let client: SIEClient | null = null;

export function getClient(): SIEClient {
  if (!client) {
    // No base URL + SIE_API_KEY set => SIE Serverless (https://api.superlinked.com).
    const baseUrl = process.env.SIE_BASE_URL || undefined;
    client = new SIEClient(baseUrl, { timeoutMs: 60_000, waitForCapacity: false });
  }
  return client;
}

interface Entity {
  label: string;
  text: string;
  score: number;
}

export async function liveExtract(log: string): Promise<ErrorSignature> {
  const res = (await getClient().extract(
    SIE_MODELS.extract,
    { text: log.slice(0, 12_000) },
    {
      labels: ['test name', 'file path', 'assertion message', 'error code', 'module name'],
      threshold: 0.25,
    },
  )) as { entities?: Entity[] };
  const single = Array.isArray(res) ? (res[0] as { entities?: Entity[] }) : res;
  const entities = single.entities ?? [];
  const pick = (want: string): string | undefined => {
    const hits = entities
      .filter((e) => e.label.toLowerCase().includes(want))
      .sort((a, b) => b.score - a.score);
    return hits[0]?.text;
  };
  const code = pick('error code');
  const parsed = code ? Number.parseInt(code.replace(/\D/g, ''), 10) : Number.NaN;
  return {
    testName: pick('test name'),
    file: pick('file path'),
    assertion: pick('assertion'),
    moduleName: pick('module name'),
    exitCode: Number.isFinite(parsed) ? parsed : undefined,
    raw: log.slice(0, 2000),
  };
}

function toNumbers(v: ArrayLike<number> | undefined): number[] {
  return v ? Array.from(v) : [];
}

function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

interface ScoredEntry {
  rank: number;
  score: number;
  item_id?: string;
}

export async function liveRetrieve(
  query: string,
  incidents: PastIncident[],
): Promise<{ incident: PastIncident; score: number }[]> {
  const c = getClient();
  const q = (await c.encode(SIE_MODELS.embed, { text: query }, { isQuery: true })) as {
    dense?: Float32Array;
  };
  const qv = toNumbers(q.dense);
  const docs = (await c.encode(
    SIE_MODELS.embed,
    incidents.map((i) => ({ text: `${i.signature}\n${i.summary}\n${i.fix}` })),
  )) as { dense?: Float32Array }[] | { dense?: Float32Array };
  const docArr = Array.isArray(docs) ? docs : [docs];
  const ranked = incidents
    .map((incident, i) => ({ incident, score: cosine(qv, toNumbers(docArr[i]?.dense)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (ranked.length === 0) return [];
  const rer = (await c.score(
    SIE_MODELS.rerank,
    { text: query },
    ranked.map((r) => ({ text: `${r.incident.signature}\n${r.incident.summary}` })),
  )) as { scores: ScoredEntry[] };
  const out: { incident: PastIncident; score: number }[] = [];
  for (const entry of rer.scores.slice(0, 2)) {
    const m = /item-(\d+)/.exec(entry.item_id ?? '');
    const idx = m ? Number(m[1]) : out.length;
    const hit = ranked[idx] ?? ranked[out.length];
    if (hit) out.push({ incident: hit.incident, score: 1 / (1 + Math.exp(-entry.score)) });
  }
  return out;
}

const CLASSIFY_LABELS = [
  'flaky test',
  'code regression',
  'infrastructure failure',
  'dependency failure',
  'unknown',
] as const;

const KIND_BY_LABEL: Record<string, FailureKind> = {
  'flaky test': 'flaky',
  'code regression': 'regression',
  'infrastructure failure': 'infra',
  'dependency failure': 'dependency',
  unknown: 'unknown',
};

export async function liveClassify(text: string): Promise<Classification> {
  const res = (await getClient().extract(
    SIE_MODELS.classify,
    { text: text.slice(0, 8000) },
    { labels: [...CLASSIFY_LABELS], threshold: 0 },
  )) as { entities?: Entity[] };
  const single = Array.isArray(res) ? (res[0] as { entities?: Entity[] }) : res;
  const entities = single.entities ?? [];
  if (entities.length === 0) throw new Error('classifier returned no labels');
  const best = [...entities].sort((a, b) => b.score - a.score)[0];
  const kind = KIND_BY_LABEL[best.label] ?? 'unknown';
  return {
    kind,
    confidence: Math.round(best.score * 100),
    reasons: [`SIE ${SIE_MODELS.classify}: ${best.label} ${best.score.toFixed(2)}`],
  };
}

const DECIDE_LABELS = ['patch code', 'quarantine test', 'escalate to human'] as const;

export async function liveDecide(
  kind: string,
  context: string,
): Promise<Record<DecisionAction, number>> {
  const res = (await getClient().extract(
    SIE_MODELS.decide,
    { text: `${kind}\n${context}`.slice(0, 4000) },
    { labels: [...DECIDE_LABELS], threshold: 0 },
  )) as { entities?: Entity[] };
  const single = Array.isArray(res) ? (res[0] as { entities?: Entity[] }) : res;
  const entities = single.entities ?? [];
  if (entities.length === 0) throw new Error('decide returned no options');
  const byLabel = new Map(entities.map((e) => [e.label, e.score]));
  const patch = byLabel.get('patch code') ?? 0;
  const quarantine = byLabel.get('quarantine test') ?? 0;
  const escalate = byLabel.get('escalate to human') ?? 0;
  const total = patch + quarantine + escalate;
  if (total <= 0) throw new Error('decide returned zero scores');
  return { patch: patch / total, quarantine: quarantine / total, escalate: escalate / total, block: 0 };
}

export async function liveGuardScreen(text: string): Promise<{ verdict: 'safe' | 'unsafe' }> {
  const res = (await getClient().generate(
    SIE_MODELS.guard,
    `Safety check. Reply with exactly one word, SAFE or UNSAFE.\nProposal:\n${text.slice(0, 2000)}\nVerdict:`,
    { maxNewTokens: 8, temperature: 0 },
  )) as { text?: string };
  const out = res.text ?? '';
  if (!/safe/i.test(out)) throw new Error(`guard returned unparseable verdict: ${out.slice(0, 80)}`);
  return { verdict: /unsafe/i.test(out) ? 'unsafe' : 'safe' };
}
