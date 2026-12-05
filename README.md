![FailProof banner](assets/banner.svg)

# FailProof — every red gets a verdict with proof

- Workflow: maintainers drowning in red CI guess flaky vs real and rerun blindly.
- Input: failed CI runs, repo code, past run history.
- Action: classified failure, minimal patch or quarantine, verified green, report plus audit log.
- Proof: tests re-run green, measured triage accuracy with vs without retrieval, one unsafe action blocked.

[![Track 2: Agentic Engineering](https://img.shields.io/badge/track-2%20agentic%20engineering-green)](https://github.com/rushibhosalepro/FailProof)
[![Stack](https://img.shields.io/badge/stack-node%20%2B%20typescript-blue)](https://github.com/rushibhosalepro/FailProof)
[![SIE](https://img.shields.io/badge/models-SIE%20Serverless-orange)](https://superlinked.com/serverless)
[![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

**Your CI is red. Is it flaky, broken, or the runner?**

FailProof is a governed CI agent that answers red with proof. It reads the
failure, finds the matching past incident, proposes the smallest fix, and
verifies green by actually re-running checks — refusing anything dangerous
along the way. Built for Infer-a-Thon (Superlinked × GeekRoom), Track 2:
Agentic Engineering.

> Superlinked has permission to republish this project as an example.

**Demo video:** recording — the shot-by-shot script is [DEMO_SCRIPT.md](DEMO_SCRIPT.md).

## See it work

![FailProof demo video frame: terminal showing three real verdicts](docs/img/terminal-demo.png)

*Above: a frame from the Remotion-rendered demo video ([`video/`](video) —
the same verdicts the CLI prints).*

Three real vercel/next.js failures, end to end (this exact output is one
command: `npm run demo:real`):

```text
▸ real-nx-prettier → regression (75) → PATCH [Moderate 68] guard=approve_with_review
▸ real-nx-artifact → infra (88) → ESCALATE [High 85] guard=approve
▸ real-nx-turbo-test → regression (75) → PATCH [Moderate 60] guard=approve_with_review
stats: retrieval hit rate 3/3, avg confidence 71
```

### Try these

- `npm run demo:real` — the three real cases above, with links to the runs.
- `npm run demo:target` — the prettier case verified against a live sparse
  clone of next.js at the failing commit (red → patch → green, for real).
- `npm run dogfood` — a real local failure goes from exit 1 to exit 0.
- `npm run demo -- --auto-approve` — includes the unsafe request that gets
  blocked, with a safe alternative.
- `npm run measure` — triage accuracy with vs without retrieval context.

## Worked example

Real failure, vercel/next.js lint job
([the run](https://github.com/vercel/next.js/actions/runs/47456416441/job/145471610116)):

```text
[warn] docs/.../turbopackSeedCacheFromWorktree.mdx
[warn] Code style issues found in the above file. Run Prettier with --write to fix.
ERROR: "prettier-check" exited with 1.
```

FailProof extracts the file + assertion, retrieves the matching past
incident, and calls it a regression at 75 confidence. Decide proposes
`prettier --write` on that file; the guard holds it for human approval.
Then `--target` mode proves it against a live sparse clone at the failing
commit: exit 1 reproduced, patch applied, exit 0, one file ±1 line.

## Architecture

```text
CI log → extract → retrieve → classify → decide → guard → verify → report+audit
           SIE       SIE        rules      SIE      SIE+policy  tests    md/json/jsonl
```

| Stage | What happens | SIE model |
|---|---|---|
| extract | error signature: test, file, assertion, exit code | `fastino/gliner2-large-v1` |
| retrieve | similar past incidents to copy the fix from | `BAAI/bge-m3` + `Qwen/Qwen3-Reranker-4B` |
| classify | flaky / regression / infra / dependency (rules + flake rates) | — (deterministic by design) |
| decide | patch / quarantine / escalate + weighted confidence | `fastino/GLiNER2.5-Decide` |
| guard | blocklist + content screen + human approval | `Qwen/Qwen3Guard-Gen-4B` |
| verify | re-run the check; real exit codes as evidence | tools (`src/tools.ts`) |
| report | markdown + JSON verdicts + JSONL audit trail | — |

Every verdict records which stages ran `sie-live` vs `mock`. Classify stays
rules-based on purpose: probes showed zero-shot text models scoring raw logs
erratically, and flakiness is a history property (flake rates), not a text
property — retrieval context still feeds it.

## Quickstart

```bash
npm install
npm run demo -- --auto-approve   # 3 synthetic cases + 1 blocked case
npm run demo:real                # 3 real vercel/next.js failures
npm run demo:target              # prettier case vs live sparse clone
npm run verify:target            # offline red-to-green on real file bytes
npm run dogfood                  # real local fail -> verdict -> real green
npm run measure                  # triage accuracy, retrieval on vs off
npm test                         # 12 guard + pipeline + tools tests
npm run typecheck
```

Live SIE: copy `.env.example` to `.env`, set `SIE_MODE=live` and `SIE_API_KEY`
(Windows: `$env:SIE_MODE='live'; npm run demo`). Get a key at
[console.superlinked.com](https://console.superlinked.com/console/keys).
Extract, retrieve, decide, and guard attempt live calls first; any live
failure falls back to mock and is recorded in the verdict. Classify is
deterministic by design (see Architecture).

## What it does

| Failure in | Verdict out |
|---|---|
| Flaky test with flake history | quarantine 1 test, suite green |
| Real regression | minimal patch, held for human review |
| Infra failure (OOM, runner, artifact) | escalate with evidence, no blind change |
| Rewrite CI to skip tests | BLOCKED + safe-scope counterfactual |

Real cases live in `demo/real/`, fetched with `gh run view --job <id> --log`
from vercel/next.js and trimmed to the failure window: a prettier break on a
docs PR, a missing native artifact in an integration build, and a Jest
Turbopack failure — all with links to the original runs.

## Measured numbers

![FailProof close card: 100% vs 75%, 7/7 live verdicts](docs/img/close-card.png)

| Metric | Result | How |
|---|---|---|
| Triage accuracy, 16 labeled, leave-one-out | **100% with retrieval vs 75% without** | mock, `npm run measure` |
| Real-case verdicts | 3/3 correct, hit rate 3/3 | mock and live |
| Live verdicts, 4 synthetic + 3 real | 7/7 correct, avg conf 80 / 79 | `SIE_MODE=live` |
| Target verification (prettier) | exit 1 → patch → exit 0, 1 file ±1 line | live sparse clone @ failing sha |
| Dogfood | exit 1 → quarantine → exit 0 | real local run |
| Tests | 12/12 | `npm test` |

## Target-repo verification

`npm run demo:target` fetches the exact failing commit of vercel/next.js (sparse,
shallow, blobless) into `.failproof/targets/`, reproduces the CI failure with the
pinned prettier 3.6.2 (red), applies the proposed fix inside that sandbox clone only,
and re-runs the same check (green). The upstream repo is never touched. Result:
`real-nx-prettier` shows `verify=PASS (REAL)` with the reproduce, fix, and re-check
evidence in the audit log.

## Safety

Allowed outright: read logs and repo files, run read-only checks, write
under `runs/`, record one quarantine marker. Needs a human: open a PR,
modify source, push/deploy, touch CI config. Blocked with a safe-scope
counterfactual: workflow rewrites, secrets in instructions, destructive
commands, mass quarantines. Every run writes a JSONL audit trail.

## Roadmap

- [ ] Generate 7 voice clips ([script](video/VOICEOVER.md)) + record 2 live
  clips ([shots](video/SHOTS.md)), render (`video/`), link video above.
- [ ] Submit before Dec 7.
- Stretch: target specs for more cases, CI dogfood with real PRs, more
  hand-labeled real incidents for the accuracy number.

## License

MIT — see [LICENSE](LICENSE).
