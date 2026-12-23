# Proofwright — tests that earn their merge

**MIT licensed** · **Node ≥ 22.18** · **116 fleet tests** · **264 merged PRs** · **SonarQube Cloud Passed — A/A/A**

[Live site](https://langersword.github.io/proofwright/) · [Morning handover](https://langersword.github.io/proofwright/morning-report/) · [The bench](https://langersword.github.io/proofwright/bench/) · [SonarQube Cloud](https://sonarcloud.io/project/overview?id=langersword_proofwright-target) · [Run logs](runs/)

Your coverage report tells you which lines ran. It does not tell you whether any test would catch a bug.
**Proofwright** is an overnight five-agent fleet that writes tests for uncovered code and keeps only the
ones that can fail: each candidate test is run against a real bug — a mutant — injected into the code it
just covered. A test that stays green while the code is broken is bounced back or parked, never merged.
Nothing merges until the SonarQube Cloud PR gate passes.

Built for **WeMakeDevs Night Shift** (Sonar × Future AGI): the agents run on **Omega**, every code change
is written by **Tirion** (headless), and every merge is gated by **SonarQube**.

```
Scout ──▶ Author ──▶ Adversary ──▶ Gatekeeper ──▶ Reporter
  │         │            │              │             │
  │         │            │              │             └─ morning report + JSONL log
  │         │            │              └─ proof + SonarQube PR gate → merge
  │         │            └─ inject ≤ 3 mutants on the covered lines, run the test on each
  │         └─ Tirion writes one test file under test/proofwright/
  └─ unit queue from coverage-final.json
```

## How it works

| Agent | Job |
|---|---|
| **Scout** | Reads `coverage-final.json`, cuts uncovered lines into units, and pre-screens out units with no mutable site (parked `unverifiable` before any author pass). |
| **Author** | Writes a tight work order and hands it to **Tirion** running headless in a per-unit worktree. Tirion writes exactly one `test/proofwright/*.test.ts`; the trust boundary reverts any edit outside `test/`. |
| **Adversary** | Injects up to three real mutants into the covered lines (relational, logical, boolean-literal flips) and runs the new test against clean source and each mutant. |
| **Gatekeeper** | Opens the PR, polls the SonarQube Cloud PR quality gate until `OK` (fetching Sonar's issues on failure), then merges. `merge_pr` re-checks proof and gate itself; branch protection enforces `test + sonar`. |
| **Reporter** | Writes the morning handover from durable state — what merged, what bounced, what needs a human. |

### The proof rule

A unit (one contiguous range of uncovered lines) passes only when:

1. the new test file is **green on unmutated source** (baseline),
2. **at least one valid mutant** was injected into the covered lines, and
3. **every valid mutant was killed** — the test fails when the code is broken.

Invalid runs (error or timeout) never count as kills. A surviving mutant goes back to the Author with its
diff for another pass, up to **3 passes**; after that the unit is parked `needs-human` and reported
honestly. Sometimes a surviving mutant is *equivalent* — it changes the source without changing behaviour —
so the fleet parks the unit for human triage instead of blaming the test.

## One real night, in numbers (22–23 Dec 2026)

Every figure below is read back from the committed event logs (`runs-shift-1/`, `runs-shift-2/`), the
GitHub API and the SonarQube API — nothing here is illustrative. Machine-readable copy:
`docs/real-data.json`.

| | |
|---|---|
| Units queued | **367** from 147 modules (53.4 % line coverage before the shift) |
| Proofwright PRs merged | **264** — PR #1 … #283, each after the SonarQube Cloud PR gate returned OK |
| Tests written by Tirion | **1,757**; target `main` now passes **1,920 tests in 281 files**, `tsc` clean |
| Mutants | **754 injected · 646 killed · 0 invalid** (359 author passes) |
| Parked honestly | **103 needs-human · 0 rejected** — 83 no mutable site, 17 weak tests, 2 author session failures, 1 gate timeout |
| Unattended epochs | `night-shift-1` **6 h 40 m** (22:12–07:42 IST), 102 merged, **two live SIGKILL resumes** · `night-shift-2` **4 h at `--parallel 4`**, 161 merged |
| Target `main` quality | SonarQube gate **Passed** — Security **A**, Reliability **A**, Maintainability **A**, coverage **93.3 %** (was 53.4 %) |
| Platform gate | `main` branch protection requires the `test + sonar` check and a PR; an early merge is refused with **HTTP 405** (probe PR #284) |
| Fleet itself | **116 tests in 11 files**, `tsc` clean, CI green |

Morning reports: `runs-shift-1/reports/night-shift-1.md` and `runs-shift-2/reports/night-shift-2.md`.

## Quickstart

```bash
# Node >= 22.18 (runs TypeScript directly)
cd fleet
npm install
# optional: cp .env.example .env and fill in your tokens (.env is gitignored and loaded by the CLI)

# 1) keyless dry run on the sample testbed (fixture author + local gate)
PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local \
  node src/cli.ts shift np-src-pricing-shipping-L6-L11 --mode scripted --epoch demo --root runs-demo

# 2) real run: Omega's live agents + Tirion writes the tests
node src/cli.ts shift --mode live --epoch night-1                  # full coverage queue
node src/cli.ts shift --mode live --epoch night-2 --parallel 4    # 4 units at once, own PR each

# 3) nightly schedule (Omega durable task, one run per night, deduped)
node src/cli.ts schedule --mode live

# 4) crash rehearsal (SIGKILL mid-mutant and mid-author, then resume)
node scripts/crash-test.ts

# inspect state / checkpoints / effects
node src/cli.ts inspect
```

The target repo and its coverage file default to `../target-testbed` (the bundled sample testbed — a
deterministic TypeScript library with Vitest tests and half-covered modules). Point them anywhere:

```bash
export PROOFWRIGHT_TARGET=/path/to/your/repo
export PROOFWRIGHT_COVERAGE=/path/to/your/repo/coverage/coverage-final.json
```

## Adopt it on your repo

Proofwright works on any TypeScript repo whose tests run under **Vitest** and which produces an Istanbul
coverage map. The steps used for the proofwright-target repo:

1. **Coverage + typecheck scripts** in `package.json`: `"test": "vitest run"`,
   `"coverage": "vitest run --coverage"`, `"typecheck": "tsc --noEmit"` (with `@vitest/coverage-v8`;
   `coverage/coverage-final.json` is what the Scout reads).
2. **CI with a SonarQube scan** — copy `templates/ci.yml` to `.github/workflows/ci.yml`, copy
   `templates/sonar-project.properties` to the repo root, set your `projectKey` / `organization`, then
   store `SONAR_TOKEN` as a repository Actions secret. The job is named `test + sonar`. (SonarQube Cloud
   did not offer Automatic Analysis for this project, so the scan runs via the GitHub Action —
   `SonarSource/sonarqube-scan-action@v9.0.0`.)
3. **Branch protection** on `main`: require a pull request and the `test + sonar` status check, block
   force pushes and deletions. Proofwright's merge re-reads the PR; an ungated merge is refused (405).
4. **Environment** — copy `.env.example` to `.env`, set `PROOFWRIGHT_TARGET`,
   `PROOFWRIGHT_LLM_BASE_URL`/`PROOFWRIGHT_LLM_KEY` (or `PROOFWRIGHT_LLM_KEY_FILE`), `SONAR_TOKEN`,
   `SONAR_HOST_URL`, `SONAR_PROJECT_KEY`, `GITHUB_TOKEN`, `GITHUB_REPO`.
5. **Run it overnight** — `node src/cli.ts shift --epoch night-1 --window-minutes 400 --hold` (or
   `node src/cli.ts schedule` for the durable nightly task), then read `reports/<epoch>.md`. Parked units
   are listed under "Needs you" with the exact reason.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PROOFWRIGHT_TARGET` | `../target-testbed` | target repo (a fork, your project, or the testbed) |
| `PROOFWRIGHT_COVERAGE` | `<target>/coverage/coverage-final.json` | Istanbul/v8 coverage that builds the unit queue |
| `PROOFWRIGHT_AUTHOR_MODE` | `tirion` | `tirion` (real) or `fixture` (keyless tests/crash rehearsal) |
| `PROOFWRIGHT_GATE` | auto | `local` (proof gate + simulated Sonar) or `cloud` (real SonarQube + GitHub) |
| `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_HOST_URL` | — | SonarQube Cloud credentials (cloud mode) |
| `GITHUB_TOKEN`, `GITHUB_REPO` (`owner/name`) | — | GitHub token + target repo (cloud mode) |
| `PROOFWRIGHT_BASE_BRANCH` | `main` | base branch PRs target |
| `PROOFWRIGHT_GATE_TIMEOUT_MS`, `PROOFWRIGHT_GATE_POLL_MS` | 300000 / 10000 | how long the Gatekeeper waits for the SonarQube PR report |
| `PROOFWRIGHT_LLM_BASE_URL`, `PROOFWRIGHT_LLM_KEY` | — | OpenAI-compatible model endpoint for Tirion; if unset, read from `PROOFWRIGHT_LLM_KEY_FILE` or `$PROOFWRIGHT_AUTH_JSON` (`providers.nous`) |
| `PROOFWRIGHT_LLM_MODEL` | `deepseek/deepseek-v4.1-flash-1214` | model id for Tirion |
| `PROOFWRIGHT_MODEL` | same as `PROOFWRIGHT_LLM_MODEL` | model id for the Omega roles |
| `PROOFWRIGHT_RUNS` | `./runs` | durable state root (state.json, checkpoints, JSONL log, worktrees) |
| `PROOFWRIGHT_AUTH_JSON` | `/opt/data/auth.json` | Hermes/Nous auth file used when no explicit LLM env is set |
| `TIRION_BIN` | `/opt/data/.local/bin/tirion` or `tirion` | Tirion CLI path |

**Local vs cloud gate.** In `local` mode the proof gate is fully real; only the SonarQube PR gate and the
GitHub merge are stand-ins (a `runs/<unitId>/pr.json` artifact, PR numbers from counters). In `cloud` mode
each Author pass pushes `proofwright/<unitId>`, opens a PR, the Gatekeeper polls
`/api/qualitygates/project_status?projectKey=…&pullRequest=…` until it reports `OK` (a failure fetches the
PR's issues and parks the unit as `needs-human` with them), and `merge_pr` uses the GitHub API and
re-reads the PR to confirm the merge. Auto-detect picks `cloud` only when `SONAR_TOKEN`, `GITHUB_TOKEN`
and `GITHUB_REPO` are all set.

**Author session proxy.** The endpoint's Responses API rejects a run of parallel tool calls when the
outputs arrive as a block after them (HTTP 400: "every tool call in a parallel group must be answered").
`src/workers/llm-proxy.ts` runs a loopback proxy for every Author session: it re-interleaves each
`function_call` with its own `function_call_output`, synthesises a failed-tool result for a missing call
id, and logs every repair to `.proofwright/llm-proxy.log`. It fixed a real regression that had stopped the
shift (173 units parked, then re-run).

**Fan-out.** `shift --parallel N` (1–8) runs N units at once; each unit owns its worktree, branch, PR and
checkpoints, supervisors get a unique id per unit+pass, and state/log writes are synchronous in one Node
process so `state.json` stays consistent without a lock. At 4-wide, 181 units finished in 4 h (161 merged)
versus ~30 merges/hour sequential.

## What is in here

| Path | Purpose |
|---|---|
| `src/workflow.ts` | the per-unit state machine as an Omega `defineWorkflow` graph (branch + loop edges) |
| `src/tools.ts` | re-entrant tool steps: `author_tests`, `plan_mutants`, `run_mutants`, `gate_check`, `merge_pr`, `reject_unit`, `chronicle` |
| `src/roles.ts`, `playbook/PROOFWRIGHT.md` | the five roles as Omega agents; frozen role cores + repo playbook |
| `src/workers/tirion.ts`, `src/workers/tirion-entry.ts` | Tirion headless wrapper (`--prompt @file --format result-json`, exit codes, `--resume`) and the shell-worker entry for Omega's `SubagentSupervisor` |
| `src/workers/llm-proxy.ts` | loopback Responses-API repair proxy for Author sessions |
| `src/core/` | coverage → unit queue, ts-morph mutation engine (ROR/LCR/BOL), Vitest runner, proof orchestrator |
| `src/gates/` | SonarQube Cloud REST client, GitHub REST client (no gh CLI), git helpers |
| `src/shift.ts`, `src/schedule.ts` | shift window loop (checkpoint skip, kill switch, hold, `--parallel`), morning report, Omega durable nightly schedule |
| `src/model.ts` | live OpenAI-compatible model (key re-read per call) or deterministic scripted model for keyless runs |
| `templates/` | copy-paste target repo `ci.yml` (job `test + sonar`) and `sonar-project.properties` |
| `docs/` | PRD, design, security notes + threat model, independent audit, verification report, Hermes teardown, `real-data.json` |
| `runs/` | submission-ready copies of both shift logs, reports and summaries (index in `runs/README.md`) |
| `runs-shift-1/`, `runs-shift-2/` | full working state roots: JSONL event log, checkpoints, queue, state, morning reports |
| `evidence/` | crash rehearsal transcript, live crash-resume demos, morning handover (md + png), video kit |
| `scripts/` | `crash-test.ts` (pull-the-plug rehearsal) and checkpoint/session inspection helpers |
| `site/` | the product site — static build in `dist/` (17 pages) + polish layer (`polish.css` / `polish.js`), `validate.py` (61 checks), `e2e_check.py` (55 browser checks), `serve.py` (see below) |
| `fixtures/`, `demo/` | candidate test files for keyless fixture mode and the demo |
| `../target-testbed` | the downstream sample repo (separate git repo, pushed to `LangerSword/proofwright-target`) |

## The site

`site/dist/` is the redesigned static site (17 pages, ~1.8 MB), live at
[langersword.github.io/proofwright](https://langersword.github.io/proofwright/) and deployed as-is by
`.github/workflows/pages.yml` (upload `site/dist` → deploy-pages; no build step in CI, every
root-absolute URL prefixed with `/proofwright/`).

Home opens on the blue hero "**Tests that catch bugs while you sleep**", a dawn-sky app window with
the real morning report (264 of 367 merged, 103 parked), and the proof rule. **What merged overnight?**
turns the 367 units into a filterable square matrix (264 tested and merged · 83 no operator to change ·
17 mutation survived three attempts · 2 test generation failed · 1 SonarQube timed out); the
refund-policy example (PR #254) has a four-step plate from "Day 30 has no test" to "Source restored ·
PR #254 merged". Other routes: `/bench/` (inject a real mutant into the shipping rule and read the
verdict), `/receipts/`, `/faq/`, `/docs/` (10 rendered docs), the restored `/morning-report/`
handover, and a branded 404. A **light/dark theme** toggle persists in `localStorage`, and the
**dawn footer** — "Good morning, dev!" — is inspired by damru.fly.dev: **click the red script word
(or press Enter on it) and it cycles `dev! → tester! → reviewer! → operator! → sleeper!`**, popping the
word and hopping the four stickers, with `prefers-reduced-motion` respected. Four self-hosted
Fontsource families (Oswald Variable, Mona Sans Variable, Pacifico, Pirata One) and original
1-bit halftone art + sticker SVGs are listed in `site/LICENSES.md`.

A small **polish layer** (`site/dist/_astro/polish.css` + `polish.js`, loaded on every page after the
base styles) removes the old 1568px `.sheet` frame (full-bleed, no side gutters), adds a 3px gradient
scroll-progress hairline, a cursor spotlight + sky parallax + 3D tilt on the hero window, an animated
refund-plate glare, staggered scroll reveals, count-ups on the real stat numbers, a hover letter-wave
on "Good morning,", idle bobbing stickers that still hop on click, an animated sunrise aurora in the
dawn footer, shine sweeps on CTAs, and cross-document view transitions — all switched off under
`prefers-reduced-motion: reduce`.

```bash
python3 site/serve.py                       # http://127.0.0.1:4322/proofwright/
python3 site/validate.py                    # 61 static checks on dist/
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright \
  /opt/data/.venv/bin/python site/e2e_check.py   # 55 browser checks (self-hosts dist under /proofwright/)
```

`site/VALIDATION.md` records the checks (61 static, 55 browser — theme toggle, 367-square filter,
refund plate steps, bench verdict, greeting click cycle + letter wave + Enter + mobile, full-bleed at
2200px, progress hairline, hero spotlight/tilt, reveals, count-ups, reduced motion, docs routes, zero
failed requests/JS errors); `site/README.md` has the structure and preview notes.

## How Hermes shaped the design

The fleet is not built on Hermes — it runs on Omega — but its operating rules were reverse engineered
from Hermes' source (`docs/hermes-deep-teardown.md`, with file:line citations):

- **frozen core + playbook + volatile state digest** in every role prompt, recomposed only at checkpoints;
- **verification is a ledger, not a claim** — only fresh, attributed evidence counts (baseline exit,
  mutant attestations);
- **bounded loops** — 3 passes per unit, then `needs-human` and move on;
- **isolated, resumable workers** — one worktree per unit under `SubagentSupervisor`, attempt-scoped test
  files;
- **checkpointed handoffs** — per-superstep checkpoints + per-mutant state; the morning report is the
  human handoff;
- **narrow memory, indexed skills** — repo conventions live in `playbook/PROOFWRIGHT.md` and are patched
  with lessons after each shift.

## Evidence

- **Two unattended epochs, real cloud merges** — `runs-shift-1/` (6 h 40 m, 102 merged, 2 live
  crash-resumes) and `runs-shift-2/` (4 h, `--parallel 4`, 161 merged), with summaries in
  `shifts/night-shift-*.json` and morning reports in `reports/`.
- **Live crash-resume** — `evidence/crash-demo-live-2.md`: SIGKILL at 19:32:13Z while
  `np-src-geometry-vector-L26-L29` sat at checkpoint superstep 4; relaunch on the same root logs
  `resuming from after_superstep checkpoint at superstep 4` and finishes the unit. First demo:
  `evidence/crash-demo-live.md`.
- **Fresh-clone audit** — clone of `LangerSword/proofwright-target` at `main`: `npm ci`, `npm test` →
  281 test files / 1,920 tests passed; `tsc --noEmit` clean; 264 of 281 files live under
  `test/proofwright/`; every merged PR touches one file and nothing outside `test/proofwright/`.
- **SonarQube Cloud** — project `langersword_proofwright-target`: PR gate OK on every merged PR, main
  gate OK, **A/A/A**, 93.3 % coverage, 0 open issues.
- **Gated approval, proven** — probe PR #284: early merge refused with HTTP 405
  (`Required status check "test + sonar" is expected`), merged after the check went green.
- **Crash rehearsal** — `node scripts/crash-test.ts` → `CRASH-RESUME OK` (`evidence/crash-test.txt`).
- **Morning handover** — `evidence/morning-handover.md` (30-second text), `evidence/morning-handover.png`
  (one-page report), live at `/morning-report/`.
- **Independent review** — `docs/audit-independent.md` and `docs/verification-report.md`: the adversarial
  audit that found the orphan-branch cloud bug, the hardening done in response, and the final state.

## Tools used

- **Tirion (Sonar)** — the only agent that writes code inside Proofwright; it authored every test PR the
  fleet merged (264 units, 1,757 tests) through `tirion --prompt @file --format result-json`.
- **Omega (Future AGI)** — runs the five-role workflow, checkpoints, supervisors and nightly schedule.
- **SonarQube Cloud** — scans every PR via GitHub Actions; the Gatekeeper blocks any merge until the PR
  quality gate is OK, and `main` branch protection requires the `test + sonar` check.
- **Hermes Agent (Nous Research)** — development assistant used to build this fleet repo and
  reverse-engineered for the operating rules in `docs/hermes-deep-teardown.md`; **not** part of the
  runtime.
- **Astro + Playwright** — the static site in `site/` (built with Astro, deployed as static files) and
  its validation checks (`site/validate.py`, `site/e2e_check.py`).

No other AI coding tools were used; every model call in the fleet goes through the configured
OpenAI-compatible endpoint (see `.env.example`).

## Limits / honest notes

- **Cloud was exercised for real** (264 merged PRs through the SonarQube PR gate), including the failure
  path: a PR gate that never reports or reports FAIL parks the unit `needs-human` with the Sonar issues
  attached. The automatic "one fix round from Sonar issues" is **not** wired yet.
- SonarQube scan is GitHub-Actions based (Automatic Analysis was not offered for the project); the target
  repo needs that workflow and a `SONAR_TOKEN` secret.
- **Queue shape** — the testbed has 147 modules and 367 uncovered units, of which 284 have mutable sites;
  83 are pre-screened as unverifiable. After two epochs: 264 merged, 103 parked needs-human (83
  pre-screened, 17 weak tests, 2 author session failures, 1 gate timeout), 0 rejected.
- **Model** — Author and agents ran on `deepseek/deepseek-v4.1-flash-1214` through the Nous
  OpenAI-compatible endpoint; its Responses translator requires the loopback proxy above. The hourly-rotated
  agent key works because the provider re-reads `PROOFWRIGHT_AUTH_JSON` per call.
- **Fleet tests** that need the sibling `../target-testbed` checkout skip automatically in a standalone
  clone (unit/worktree and gate-client tests run anywhere).
- `fixture` author mode exists only for keyless rehearsal and crash tests; real runs use `tirion` mode.

## Security, contributing, license

- **Security** — report vulnerabilities privately via GitHub Security Advisories; see [SECURITY.md](SECURITY.md)
  for the policy and `docs/SECURITY.md` for the full threat model (trust boundaries, secret handling,
  residual risks).
- **Contributing** — see [CONTRIBUTING.md](CONTRIBUTING.md); by participating you agree to the
  [Code of Conduct](CODE_OF_CONDUCT.md).
- **License** — [MIT](LICENSE). Third-party font and tool licenses are listed in `site/LICENSES.md`.
