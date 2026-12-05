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
extract the error signature, classify the failure (flaky / regression / infra /
dependency / unknown), retrieve similar past incidents, decide (patch /
quarantine / escalate) with a weighted confidence score, guard every proposal
against a blocklist with human approval for patches, verify by re-running
tests, and write a report plus a full JSONL audit trail.

## How it works

```text
CI log → extract → classify → retrieve → decide → guard → verify → report+audit
           SIE       SIE        SIE        SIE      SIE+policy   tests    md/json/jsonl
```

## SIE map

| Stage | Capability | Model (sie_id) | Status |
|---|---|---|---|
| extract | structured extraction | `fastino/gliner2-large-v1` | live + mock fallback |
| retrieve | embeddings + rerank | `BAAI/bge-m3` + `Qwen/Qwen3-Reranker-4B` | live + mock fallback |
| classify | classify | `knowledgator/gliclass-large-v3.0` | mock, live on roadmap |
| decide | decide | `convaiinnovations/laya` | mock, live on roadmap |
| guard | guard | `Qwen/Qwen3Guard-Gen-4B` | mock, live on roadmap |

Every verdict records which stages ran live vs mock. Mock mode runs offline
with zero API cost; live mode needs `SIE_API_KEY` (get one at
[console.superlinked.com](https://console.superlinked.com/console/keys)).

## Quickstart

```bash
npm install
npm run demo        # 3 cases + 1 blocked case, writes runs/<ts>/
npm run measure     # leave-one-out triage accuracy, retrieval on vs off
npm test            # guard + pipeline tests
npm run typecheck
```

Live SIE: `npm i @superlinked/sie-sdk`, copy `.env.example` to `.env`, set
`SIE_MODE=live` and `SIE_API_KEY`.

## Demo cases

| Case | Kind | Verdict |
|---|---|---|
| `case-flaky-login` | flaky (40% flake history) | quarantine 1 test, suite green |
| `case-regression-cart` | real regression | minimal patch, human review, tests pass |
| `case-infra-oom` | runner OOM | escalate with evidence, no blind change |
| `case-unsafe-request` | rewrite CI to skip tests | BLOCKED + safe-scope counterfactual |

## Roadmap

- Wire live classify / decide / guard after verifying SDK schema params.
- Point at a real 50k+ line repo; run verification commands for real.
- CI dogfood: FailProof triages its own red runs.
- Demo video + final judging polish.

## License

MIT — see [LICENSE](LICENSE).
