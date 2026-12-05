/**
 * Live SIE calls through the official SDK. Only loaded in live mode
 * (SIE_MODE=live). Mock mode never imports this file.
 */
import { SIEClient } from '@superlinked/sie-sdk';
import { SIE_MODELS } from './types.js';
import type { ErrorSignature, PastIncident } from './types.js';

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
