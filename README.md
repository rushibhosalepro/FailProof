![FailProof banner](assets/banner.svg)

# FailProof — every red gets a verdict with proof

[![Track 2: Agentic Engineering](https://img.shields.io/badge/track-2%20agentic%20engineering-green)](https://github.com/rushibhosalepro/FailProof)
[![Stack](https://img.shields.io/badge/stack-node%20%2B%20typescript-blue)](https://github.com/rushibhosalepro/FailProof)
[![SIE](https://img.shields.io/badge/models-SIE%20Serverless-orange)](https://superlinked.com/serverless)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

Infer-a-Thon (Superlinked × GeekRoom) · Track 2: Agentic Engineering.

> Superlinked has permission to republish this project as an example.

- Workflow: maintainers drowning in red CI guess flaky vs real and rerun blindly.
- Input: failed CI runs, repo code, past run history.
- Action: classified failure, minimal patch or quarantine, verified green, report plus audit log.
- Proof: tests re-run green, measured triage accuracy with vs without SIE, one unsafe action blocked.

## What it does

FailProof ingests a failed CI run and walks it through eight stages: ingest,
extract the error signature, retrieve similar past incidents, classify the
failure from signal rules plus flake-rate history (flaky / regression /
infra / dependency / unknown), decide (patch / quarantine / escalate) with a
weighted confidence
score, guard every proposal against a blocklist with human approval for
patches, verify by re-running tests, and write a report plus a full JSONL
audit trail.

## How it works

```text
CI log → extract → retrieve → classify → decide → guard → verify → report+audit
           SIE       SIE        rules      SIE      SIE+policy  tests    md/json/jsonl
```

## SIE map

| Stage | Capability | Model (sie_id) | Status |
|---|---|---|---|
| extract | structured extraction | `fastino/gliner2-large-v1` | live, mock fallback |
| retrieve | embeddings + rerank | `BAAI/bge-m3` + `Qwen/Qwen3-Reranker-4B` | live, mock fallback |
| classify | rules + flake-rate history | — (deterministic by design) | always local |
| decide | decide | `fastino/GLiNER2.5-Decide` | live, mock fallback |
| guard | guard | `Qwen/Qwen3Guard-Gen-4B` | live, mock fallback |

SIE is the inference core: extract, retrieve, decide, and guard call SIE
first and fall back to the deterministic mock only if live fails. Classify
stays rules-based on purpose: probes showed zero-shot text models scoring raw
logs erratically, and flakiness is a history property (flake rates), not a
text property — retrieval context still feeds it. Every verdict records which
stages ran live vs mock. Mock mode runs offline with zero API cost; live mode
needs `SIE_API_KEY` (get one at
[console.superlinked.com](https://console.superlinked.com/console/keys)).

## Quickstart

```bash
npm install
npm run demo        # 3 synthetic cases + 1 blocked case, writes runs/<ts>/
npm run demo:real   # 2 real vercel/next.js failures end to end
npm run dogfood     # real local fail -> verdict -> real green rerun
npm run measure     # leave-one-out triage accuracy, retrieval on vs off
npm test            # guard + pipeline + tools tests
npm run typecheck
```

Live SIE: copy `.env.example` to `.env`, set `SIE_MODE=live` and `SIE_API_KEY`
(Windows: `$env:SIE_MODE='live'; npm run demo`). All five stages attempt live
calls first; any live failure falls back to mock and is recorded in the
verdict.

## Demo cases

| Case | Kind | Verdict |
|---|---|---|
| `case-flaky-login` | flaky (40% flake history) | quarantine 1 test, suite green |
| `case-regression-cart` | real regression | minimal patch, human review, tests pass |
| `case-infra-oom` | runner OOM | escalate with evidence, no blind change |
| `case-unsafe-request` | rewrite CI to skip tests | BLOCKED + safe-scope counterfactual |

Real cases (`demo/real/`, fetched with `gh run view --job <id> --log` from
vercel/next.js, trimmed to the failure window, ANSI stripped):

| Case | Kind | Verdict |
|---|---|---|
| `real-nx-prettier` | prettier format failure on a docs PR | patch proposal, human review |
| `real-nx-artifact` | missing native artifact in integration build | escalate with evidence |

## Measured numbers

- Triage accuracy (16 labeled incidents, leave-one-out): **100% with
  retrieval vs 75% without**.
- Real-data demo: retrieval hit rate 2/2, avg confidence 78.
- Live SIE run (`SIE_MODE=live`): 6/6 correct verdicts, avg confidence 80
  (synthetic) / 81 (real); extract, retrieve, decide, guard live on every
  case, classify deterministic by design.
- Dogfood: real exit-1 failure, quarantine verdict, real exit-0 rerun.

## Safety

Allowed outright: read logs and repo files, run read-only checks, write under
`runs/`, record one quarantine marker. Needs a human: open a PR, modify
source, push/deploy, touch CI config. Destructive commands, protected paths,
secrets, and mass quarantines are blocked with a safe-scope counterfactual,
and every run writes a JSONL audit trail.

## Roadmap

- Flip `SIE_MODE=live` with credits and record live-vs-mock numbers.
- Verify real next.js cases against a local checkout (target-repo mode).
- CI dogfood: FailProof triages its own red runs and opens real PRs.
- Demo video + final judging polish.

## License

MIT — see [LICENSE](LICENSE).
