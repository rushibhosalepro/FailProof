![FailProof](assets/banner.svg)

# FailProof — every red gets a verdict with proof

- Workflow: maintainers drowning in red CI guess flaky vs real and rerun blindly.
- Input: failed CI runs, repo code, past run history.
- Action: classified failure, minimal patch or quarantine, verified green, report plus audit log.
- Proof: tests re-run green, measured triage accuracy with vs without retrieval, one unsafe action blocked.

FailProof reads a failed CI run, finds the closest past incident, proposes the smallest fix (patch, quarantine, or escalate), and checks it by re-running the real check. A guard blocks unsafe actions, and a human approves anything that changes source. Built for Infer-a-Thon (Superlinked x GeekRoom), Track 2: Agentic Engineering.

> Superlinked has permission to republish this project as an example.

Demo video: [youtube](https://youtu.be/1_du8tynQAQ).

## Problem

It started with a rerun that went green.

A test failed on a Friday afternoon. Someone hit rerun, the suite went
green, and nobody asked why — until the same failure blocked the release
on Monday. The build didn't fail. **It succeeded at hiding.**

> CI is getting very good at telling you red or green.
> Nobody is telling you *why* — with proof.

Every red build forces three questions — is it flaky, is it real, or did
the runner die? — answered today by clicking through logs, guessing, and
rerunning blindly. Flakes train teams to ignore red builds so real
breakage hides; infra failures get "fixed" with code patches; every blind
rerun burns CI minutes while everyone waits.

Who this is for:

- **Maintainers and on-call devs** — the ones paged by red builds on a
  Friday afternoon.
- **OSS contributors** — who must prove their PR green inside noisy
  shared CI.
- **Platform / DevEx teams** — who own CI health across repos and need
  triage that is fast, explainable, and safe to run unattended.

## Why SIE

FailProof needs three things no single prompt can give it:

1. **A specialist model for every stage** — extraction, embeddings,
   reranking, decisions, guardrails — behind one API, with no GPUs to run.
   A frontier LLM does the reasoning around them, not the grunt work.
2. **Retrieval that remembers** — dense search plus rerank over past
   incidents turns "have I seen this before?" into triage accuracy of
   100% with retrieval vs 75% without it.
3. **An independent guard** — every proposal is screened by a separate
   safety model before anything runs, so the agent can never grant
   itself authority.

How SIE is used here: extract, retrieve, decide, and guard call SIE
Serverless live (`SIE_MODE=live`); every verdict stamps which stages ran
live vs mock fallback. Classify stays rules-based on purpose (see
Architecture). Total spend so far: pennies of the $20 grant.

## See it work

Three real vercel/next.js failures, one command (`npm run demo:real`):

```text
▸ real-nx-prettier → regression (75) → PATCH [Moderate 68] guard=approve_with_review
▸ real-nx-artifact → infra (88) → ESCALATE [High 85] guard=approve
▸ real-nx-turbo-test → regression (75) → PATCH [Moderate 60] guard=approve_with_review
stats: retrieval hit rate 3/3, avg confidence 71
```

### Try these

- `npm run demo:real`: the three real cases above, with links to the runs.
- `npm run demo:target`: the prettier case verified on a sparse clone of next.js at the failing commit (red, patch, green).
- `npm run dogfood`: a real local failure goes from exit 1 to exit 0.
- `npm run demo -- --auto-approve`: includes the unsafe request that gets blocked, with a safe alternative.
- `npm run measure`: triage accuracy with vs without retrieval.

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
`--target` mode then checks it for real: it fetches the failing commit into a sandbox clone (the upstream repo is never touched), reproduces exit 1 with the pinned prettier 3.10.2, applies the fix, and re-runs the check to get exit 0. The patch is one file, one line.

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
property.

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

| Metric | Result | How |
|---|---|---|
| Triage accuracy, 16 labeled, leave-one-out | **100% with retrieval vs 75% without** | mock, `npm run measure` |
| Real-case verdicts | 3/3 correct, hit rate 3/3 | mock and live |
| Live verdicts, 4 synthetic + 3 real | 7/7 correct, avg conf 80 / 79 | `SIE_MODE=live` |
| Target verification (prettier) | exit 1 → patch → exit 0, 1 file ±1 line | live sparse clone @ failing sha |
| Dogfood | exit 1 → quarantine → exit 0 | real local run |
| Tests | 12/12 | `npm test` |

## Safety

Allowed outright: read logs and repo files, run read-only checks, write
under `runs/`, record one quarantine marker. Needs a human: open a PR,
modify source, push/deploy, touch CI config. Blocked with a safe-scope
counterfactual: workflow rewrites, secrets in instructions, destructive
commands, mass quarantines. Every run writes a JSONL audit trail.

## Project structure

```text
src/            pipeline: extract → retrieve → classify → decide → guard → verify
src/target.ts   live sparse-clone verification against the failing commit
src/tools.ts    shell + guarded file tools (execFile only, no shell)
demo/           4 synthetic cases + 16-incident labeled history
demo/real/      3 real next.js failures + 7-incident history + target bytes
scripts/        dogfood (real fail→green), verify-target, SIE probe utils
tests/          12 guard + pipeline + tools + real-signal tests
.github/        CI: typecheck + tests on every push
```

## Roadmap

- Demo video recorded and linked above.
- Submit before Dec 7.
- Add target specs for the other real cases and more labeled real incidents for the accuracy number.

## License

MIT — see [LICENSE](LICENSE).
