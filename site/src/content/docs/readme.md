---
title: "Project README"
kicker: "Start here"
description: "What Proofwright is, how the five-agent shift runs, quickstart, configuration and the honest list of limits."
order: 1
---
## Proofwright — coverage you can trust by morning

**Proofwright** is a five-agent night-shift fleet that writes tests for uncovered code and only
keeps the ones **proven to bite**: every candidate test is run against a real bug (a mutant) injected
into the newly covered lines. A test that still passes while the code is broken is bounced back or
parked, never merged. Nothing merges without a SonarQube-green PR.

Built for **WeMakeDevs Night Shift** (Sonar × Future AGI): agents run on **Omega**, every code
change goes through **Tirion** (headless), and the merge gate is **SonarQube**.

```
Scout ──▶ Author ──▶ Adversary ──▶ Gatekeeper ──▶ Reporter
  │         │            │              │             │
queue     Tirion      inject ≤3         proof +      morning
from      writes      mutants on        SonarQube    report +
coverage  tests       covered lines     PR gate      JSONL log
                       (kill/survive)   merge
```

## One night, in numbers (22–23 Dec 2026)

All figures below were read back from the committed event logs (`runs-shift-1/`, `runs-shift-2/`),
the GitHub API and the SonarQube API — nothing here is illustrative. They are collected in
`docs/real-data.json`.

- **367 units** queued from 147 modules (53.4 % line coverage before the shift)
- **264 proven by mutation and squash-merged** to `main` as PR **#1 … #283**, each after the
  **SonarQube Cloud PR gate** reported OK
- **1,757 tests added** by Tirion; target `main` now passes **1,920 tests in 281 files**, `tsc` clean,
  SonarQube **main gate OK**
- **646 mutants killed of 754 injected** across 359 author passes; 0 invalid runs; every merged
  unit killed every valid mutant on its winning pass
- **103 parked needs-human, 0 rejected**: 83 had no mutable site (pre-screened), 17 still had a
  surviving mutant after 3 passes, 2 author sessions failed, 1 SonarQube gate timed out
- `night-shift-1`: **6 h 40 m unattended** (22:12–07:42 IST), 102 merged, survived **two live
  SIGKILLs** — the second at checkpoint superstep 4 resumed from the Omega checkpoint and finished
  the unit (`evidence/crash-demo-live-2.md`)
- `night-shift-2`: 4 h at **`--parallel 4`** (own worktree, branch and PR per unit), re-tried the 181
  units left over → **161 merged**, 20 needs-human
- Fleet: **116 tests in 11 files**, `tsc` clean; branch protection on `main` requires the
  `test + sonar` check and a PR (ungated merge returns HTTP 405 — verified with a probe PR)

Read the morning reports: `runs-shift-1/reports/night-shift-1.md`,
`runs-shift-2/reports/night-shift-2.md`.

## The proof rule

A unit (one contiguous range of uncovered lines) passes only when:

1. the new test file is **green on unmutated source** (baseline),
2. **at least one valid mutant** was injected into the covered lines (relational, logical or
   boolean-literal flip), and
3. **every valid mutant was killed** (the new test fails when the code is broken).

Invalid runs (error/timeout) never count as kills. No mutable sites → `unverifiable` (pre-screened in
the shift loop and parked before an Author pass, never merged as proven). A test that survives a
mutant is bounced back to the Author with the mutant diff, up to **3 passes**; if mutants still
survive after that, the unit is parked as `needs-human` (weak test or equivalent mutant) and reported
honestly — never merged. (A surviving mutant can be *equivalent* — it changes the source without
changing behaviour; accusing the test would be wrong, so the fleet parks the unit for triage instead.)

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
node src/cli.ts shift --mode live --epoch night-1          # full coverage queue
node src/cli.ts shift --mode live --epoch night-2 --parallel 4   # 4 units at once, own PR each

# 3) the nightly schedule (Omega durable task, one run per night, deduped)
node src/cli.ts schedule --mode live
#    quick rehearsal: add --window-ms 1500 (the scheduled shift holds the window open until it closes)

# 4) crash rehearsal (SIGKILL mid-mutant and mid-author, then resume)
node scripts/crash-test.ts

# inspect state / checkpoints / effects
node src/cli.ts inspect
```

The target repo and its coverage file default to `../target-testbed` (the bundled sample testbed: a
deterministic TypeScript library with Vitest tests and half-covered modules). Point them anywhere:

```bash
export PROOFWRIGHT_TARGET=/path/to/your/repo
export PROOFWRIGHT_COVERAGE=/path/to/your/repo/coverage/coverage-final.json
```

## Adopt it on your repo

Proofwright works on any TypeScript repo whose tests run under **Vitest** and which produces an
Istanbul coverage map. The steps we used for the proofwright-target repo:

1. **Coverage + typecheck scripts** in `package.json`:
   `"test": "vitest run"`, `"coverage": "vitest run --coverage"`, `"typecheck": "tsc --noEmit"`
   (with `@vitest/coverage-v8`; `coverage/coverage-final.json` is what the Scout reads).
2. **CI with a SonarQube scan** — copy `templates/ci.yml` to `.github/workflows/ci.yml`, copy
   `templates/sonar-project.properties` to the repo root and set your `projectKey` / `organization`,
   then store `SONAR_TOKEN` as a repository Actions secret. The job is named `test + sonar`.
   (SonarQube Cloud did not offer Automatic Analysis for this project, so the scan runs via the
   GitHub Action — `SonarSource/sonarqube-scan-action@v9.0.0`.)
3. **Branch protection** on `main`: require a pull request and the `test + sonar` status check, block
   force pushes/deletions. Proofwright's merge re-reads the PR; an ungated merge is refused (405).
4. **Environment** — copy `.env.example` to `.env`, set `PROOFWRIGHT_TARGET`,
   `PROOFWRIGHT_LLM_BASE_URL`/`PROOFWRIGHT_LLM_KEY` (or `PROOFWRIGHT_LLM_KEY_FILE`), `SONAR_TOKEN`,
   `SONAR_HOST_URL`, `SONAR_PROJECT_KEY`, `GITHUB_TOKEN`, `GITHUB_REPO`.
5. **Run it overnight** — `node src/cli.ts shift --epoch night-1 --window-minutes 400 --hold`
   (or `node src/cli.ts schedule` for the durable nightly task), wake up to `reports/&lt;epoch&gt;.md` and
   review the PRs. Parked units are listed under "Needs you" with the exact reason.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PROOFWRIGHT_TARGET` | `../target-testbed` | target repo (a fork, your project, or the testbed) |
| `PROOFWRIGHT_COVERAGE` | `&lt;target&gt;/coverage/coverage-final.json` | Istanbul/v8 coverage that builds the unit queue |
| `PROOFWRIGHT_AUTHOR_MODE` | `tirion` | `tirion` (real) or `fixture` (keyless tests/crash rehearsal) |
| `PROOFWRIGHT_GATE` | auto | `local` (proof gate + simulated Sonar) or `cloud` (real SonarQube + GitHub) |
| `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_HOST_URL` | — | SonarQube Cloud credentials (cloud mode) |
| `GITHUB_TOKEN`, `GITHUB_REPO` (`owner/name`) | — | GitHub PAT + target repo (cloud mode) |
| `PROOFWRIGHT_BASE_BRANCH` | `main` | base branch PRs target |
| `PROOFWRIGHT_GATE_TIMEOUT_MS`, `PROOFWRIGHT_GATE_POLL_MS` | 300000 / 10000 | how long the Gatekeeper waits for the SonarQube PR report |
| `PROOFWRIGHT_LLM_BASE_URL`, `PROOFWRIGHT_LLM_KEY` | — | OpenAI-compatible model endpoint for Tirion; if unset, read from `PROOFWRIGHT_LLM_KEY_FILE` or `$PROOFWRIGHT_AUTH_JSON` (`providers.nous`) |
| `PROOFWRIGHT_LLM_MODEL` | `deepseek/deepseek-v4.1-flash-1214` | model id for Tirion |
| `PROOFWRIGHT_MODEL` | same as `PROOFWRIGHT_LLM_MODEL` | model id for the Omega roles |
| `PROOFWRIGHT_RUNS` | `./runs` | durable state root (state.json, checkpoints, JSONL log, worktrees) |
| `PROOFWRIGHT_AUTH_JSON` | `/opt/data/auth.json` | Hermes/Nous auth file used when no explicit LLM env is set |
| `TIRION_BIN` | `/opt/data/.local/bin/tirion` or `tirion` | Tirion CLI path |

**Local vs cloud gate.** In `local` mode the proof gate is fully real; only the SonarQube PR gate
and GitHub merge are stand-ins (a `runs/&lt;unitId&gt;/pr.json` artifact, PR numbers from counters). In
`cloud` mode, each Author pass commits and pushes `proofwright/&lt;unitId&gt;` (the worktree keeps the
target's git history, so the branch starts at `main` and GitHub can build the PR), opens a PR, the
Gatekeeper polls `/api/qualitygates/project_status?projectKey=…&pullRequest=…` until it reports `OK`
(a failure fetches the PR's issues and parks the unit as `needs-human` with them — the one fix round
is not wired yet), and `merge_pr` uses the GitHub API and re-reads the PR to confirm the merge.
Auto-detect picks `cloud` only when `SONAR_TOKEN`, `GITHUB_TOKEN` and `GITHUB_REPO` are all set;
otherwise it runs `local` (set `PROOFWRIGHT_GATE=cloud` to force cloud).

**Author session proxy.** The headless Tirion CLI talks to the endpoint's Responses API, which
rejects a run of parallel tool calls when the outputs are sent as a block after them (HTTP 400:
"every tool call in a parallel group must be answered"). `src/workers/llm-proxy.ts` runs a loopback
proxy for every Author session: it re-interleaves each `function_call` with its own
`function_call_output`, synthesises a failed-tool result for a missing call id, and logs every repair
to `.proofwright/llm-proxy.log`. It fixed a regression that had stopped the shift at 03:33 IST on
22–23 Dec (173 units parked, then re-run).

**Fan-out.** `shift --parallel N` (1–8) runs N units at once; each unit owns its worktree, branch, PR
and checkpoints, supervisors get a unique id per unit+pass, and state/log writes are synchronous in
one Node process so `state.json` stays consistent without a lock. At 4-wide, 181 units finished in
4 h (161 merged) versus ~30 merges/hour sequential.

## What is in here

| Path | Purpose |
|---|---|
| `src/workflow.ts` | the per-unit state machine as an Omega `defineWorkflow` graph (branch + loop edges) |
| `src/tools.ts` | re-entrant tool steps: `author_tests`, `plan_mutants`, `run_mutants`, `gate_check`, `merge_pr`, `reject_unit`, `chronicle` |
| `src/roles.ts`, `playbook/PROOFWRIGHT.md` | the five roles as Omega agents; frozen role cores + repo playbook |
| `src/workers/tirion.ts`, `src/workers/tirion-entry.ts` | tested Tirion headless wrapper (`--prompt @file --format result-json`, exit codes, `--resume`) and the shell-worker entry the Author runs under Omega's `SubagentSupervisor` |
| `src/workers/llm-proxy.ts` | loopback Responses-API repair proxy for Author sessions (interleaves tool call/output pairs, fills missing outputs, logs repairs) |
| `src/core/` | coverage → unit queue, ts-morph mutation engine (ROR/LCR/BOL), Vitest runner, proof orchestrator |
| `src/gates/` | SonarQube Cloud REST client, GitHub REST client (no gh CLI), git helpers |
| `src/shift.ts`, `src/schedule.ts` | shift window loop (checkpoint skip, kill switch, hold, `--parallel`), morning report, Omega durable nightly schedule |
| `src/model.ts` | live OpenAI-compatible model (key re-read per call) or deterministic scripted model for keyless runs |
| `templates/` | copy-paste target repo `ci.yml` (job `test + sonar`) and `sonar-project.properties` |
| `docs/real-data.json` | every headline number, extracted from the committed event logs |
| `runs-shift-1/`, `runs-shift-2/` | the two unattended epochs: JSONL event log, checkpoints, queue, state, morning reports, `shifts/*.json` summaries |
| `evidence/` | crash rehearsal transcript, live crash-resume demos (`crash-demo-live.md`, `crash-demo-live-2.md`), morning-report sample, live-run-1 |
| `scripts/crash-test.ts` | pull-the-plug rehearsal (SIGKILL mid-probe, SIGKILL mid-author, resume) |
| `site/` | the product site: an Astro static build (16 pages, clean URLs, no `.html`/`#`), components + pages + synced docs, self-hosted Fontsource variable fonts (Oswald + Mona Sans), 1-bit halftone art variants with PPI `srcset`, the latest-redesign stack band (Hermes, Omega, Tirion, Sonar, Night Shift tiles + real shift log), `validate.py` (77 checks), `e2e_check.py` (72 checks), `dist/` committed for preview |
| `fixtures/` | candidate test files used by fixture author mode (tests + crash rehearsal only) |
| `../target-testbed` | the downstream sample repo (separate git repo, pushed to `LangerSword/proofwright-target`) |

## The site

`site/` is a proper multi-page **Astro** site (static build in `site/dist/`) in the visual language
of hermesagent.com — electric-blue field alternating with paper bands, ultra-light condensed Oswald
Variable headlines, Mona Sans Variable body (both self-hosted from Fontsource, latin subset,
preloaded, `font-display: swap`), a centred two-line wordmark header that turns solid on scroll,
an app-window screenshot peeking at the fold, a 3-column numbered features grid with blue duotone
halftone art, and a giant wordmark footer. Routes are clean directories — `/`, `/bench/`,
`/receipts/`, `/faq/`, `/docs/`, `/docs/&lt;slug&gt;/` (10 docs rendered from the project's markdown) and
a branded 404; home also carries a **latest-redesign stack band** ("Five tools. One night shift." —
the current redesigns of Hermes, Future AGI/Omega, Tirion, SonarQube and WeMakeDevs distilled into
five tiles plus a real shift log) and receipts uses Tirion-style stat cards and a terminal with
Fixture/Tirion-live tabs + Copy; **no link shows `.html` or `#` in the address bar** (the skip link
is intercepted so it never writes `#main`). The interactive **Adversary's bench** on `/bench/` runs
the second real mutant from PR #1 (`mut-1de4b449c6`, line 8 `>=` → `>`) in the page: pick Boundary or
Weak, inject, and the window reports Proven or Needs-human with the real returned values. The hero
window and shift log quote the real `night-shift-1` / `night-shift-2` event lines (PR #1, PR #283,
`np-src-pricing-shipping-L6-L11`, `np-src-validators-port-L21-L21`).

Illustrations are original two-colour halftone art served as **1-bit palette PNGs** at four/five
widths with `srcset`/`sizes` (DPR 2 picks 664 w, DPR 3 picks 996 w — asserted in E2E); the whole
`dist/` is 1.4 MB. `site/README.md` has the reference table, type and token system, build/deploy
notes (`SITE_URL` / `BASE_PATH` for sub-path hosting) and provenance; `site/VALIDATION.md` has the
full record (77 static checks, 72 browser checks, Mosaic visual 16/16 on all 16 routes, audit and
critique 100, score 8.7 ship on the main pages). Reference captures of the five latest redesigns live
in `../rea/ref2/`; the self-assessment against the hackathon rubric is in `docs/grading.md`.

```bash
cd site && npm install && npm run build      # sync-docs → astro build → postbuild (≈2 s)
python3 validate.py                          # 77 static checks on dist/
python3 -m http.server 4322 --directory dist # http://127.0.0.1:4322/
PLAYWRIGHT_BROWSERS_PATH=/opt/data/.cache/ms-playwright /opt/data/.venv/bin/python e2e_check.py  # 72 checks
```

## How Hermes shaped the design

The fleet is not built on Hermes — it runs on Omega — but its operating rules were reverse
engineered from Hermes' source (`docs/hermes-deep-teardown.md`, with file:line citations):

- **frozen core + playbook + volatile state digest** in every role prompt, recomposed only at
  checkpoints (from Hermes' stable/context/volatile prompt tiers);
- **verification is a ledger, not a claim**: the Author's report is a self-report; only fresh,
  attributed evidence counts (baseline exit, mutant attestations) — Hermes' verify-on-stop rule;
- **bounded loops**: 3 passes per unit, 2 bounce caps, then `needs-human` and move on
  (from Hermes' loop guardrails + iteration budgets);
- **isolated, resumable workers**: Tirion runs in a per-unit worktree under `SubagentSupervisor`;
  attempt-scoped test files stop a stale CLI from poisoning a later pass (from Hermes' worktree
  subagents and `continue` semantics);
- **checkpointed handoffs**: per-superstep checkpoints + per-mutant state; the morning report is the
  human handoff summary (from Hermes' compaction handoff);
- **narrow memory, indexed skills**: repo conventions live in `playbook/PROOFWRIGHT.md`, loaded by
  the roles that need it, patched with lessons after each shift.

## Evidence

- **Two unattended epochs, real cloud merges** — `runs-shift-1/` (6 h 40 m, 102 merged, 2 live
  crash-resumes) and `runs-shift-2/` (4 h, `--parallel 4`, 161 merged) with their summaries
  (`shifts/night-shift-1.json`, `shifts/night-shift-2.json`) and morning reports.
- **Live crash-resume** — `evidence/crash-demo-live-2.md`: SIGKILL at 19:32:13Z while
  `np-src-geometry-vector-L26-L29` sat at checkpoint superstep 4 (after the adversary plan); relaunch
  on the same root logs `resuming from after_superstep checkpoint at superstep 4` and continues
  without re-running recorded steps. First demo: `evidence/crash-demo-live.md`.
- **Fresh-clone audit** — `git clone` of `LangerSword/proofwright-target` at `main`: `npm ci`,
  `npm test` → 281 test files, 1,920 tests passed; `tsc --noEmit` clean; 264 of 281 files live under
  `test/proofwright/`; every merged PR touches exactly one file and nothing outside `test/proofwright/`.
- **SonarQube Cloud** — project `langersword_proofwright-target`: PR gate OK on every merged PR,
  main gate OK; main-branch analysis re-runs on every merge.
- **Gated approval, proven** — `main` branch protection: PR required, `test + sonar` check required,
  enforce admins, no force pushes/deletions. Probe PR #284: early merge refused with HTTP 405
  (`Required status check "test + sonar" is expected`), then merged after the check went green.
- `node scripts/crash-test.ts` → `CRASH-RESUME OK` (SIGKILL before mutant 2/3 resumes at mutant 2 and
  does not re-run recorded mutants; SIGKILL mid-author re-runs the interrupted pass and completes).
  Transcript: `evidence/crash-test.txt`.
- **Demo video kit** — `evidence/video/README.md` (director's-cut shot list, VO, recording setup),
  `evidence/video/stat-slam.html` (12 self-contained motion cards with the real numbers, built to
  record fullscreen), `evidence/video/cues/` (numbered real log excerpts ready to `cat` on camera).
- **Morning handover (Best Morning Report bonus)** — the one-page report at `site/dist/morning-report/`
  (`/morning-report/` in the built site), its screenshot `evidence/morning-handover.png`, the
  phone-readable text `evidence/morning-handover.md`, and the full generated reports in
  `runs-shift-1/reports/night-shift-1.md` + `runs-shift-2/reports/night-shift-2.md`.
- `/opt/data/night-proof/DESIGN.md` — the full design, scoring map, demo storyboard, and risks.
- `docs/audit-independent.md` + `docs/verification-report.md` — the adversarial review that found the
  orphan-branch cloud bug, the hardening done in response, and the final verification state.

## Tools used (for the hackathon's "list other AI coding tools" rule)

- **Tirion (Sonar)** — the only agent that writes code inside Proofwright; it authored every test PR
  the fleet merged (264 units, 1,757 tests) through `tirion --prompt @file --format result-json`.
- **Omega (Future AGI)** — runs the five-role workflow, checkpoints, supervisors and nightly schedule.
- **SonarQube Cloud** — scans every PR via GitHub Actions; the fleet's Gatekeeper blocks any merge
  until the PR quality gate is OK, and `main` branch protection requires the `test + sonar` check.
- **Hermes Agent (Nous Research)** — used as the development assistant while building this fleet repo
  (the repo's code was written with it; it is **not** part of the runtime) and reverse-engineered for
  the agent operating rules documented in `docs/hermes-deep-teardown.md`.
- **Astro + Mosaic + Playwright** — the static site in `site/` and its validation checks.
- No other AI coding tools were used; every model call in the fleet goes through the configured
  OpenAI-compatible endpoint (see `.env.example`).

## Limits / what to know

- **Cloud was exercised for real here** (264 merged PRs through the SonarQube PR gate), including
  the failure path: a PR gate that never reports or reports FAIL parks the unit as `needs-human` with
  the Sonar issues attached; the automatic "one fix round from Sonar issues" is not wired yet.
- The SonarQube scan is GitHub-Actions based (SonarQube Cloud did not offer Automatic Analysis for
  this project); the target repo needs that workflow and a `SONAR_TOKEN` secret.
- **Queue shape**: the testbed has 147 modules and 367 uncovered units, of which 284 have mutable
  sites; the other 83 are parked as unverifiable by the shift's pre-screen without an Author pass.
  After two epochs: 264 merged, 103 parked needs-human (83 pre-screened, 17 weak tests, 2 author
  session failures, 1 gate timeout), 0 rejected.
- **Model**: Author + agents ran on `deepseek/deepseek-v4.1-flash-1214` through the Nous
  OpenAI-compatible endpoint; the endpoint's Responses translator requires the loopback proxy above.
  An hourly-rotated agent key works because the provider re-reads `PROOFWRIGHT_AUTH_JSON` per call.
- **Fleet tests** that need the sibling `../target-testbed` checkout skip automatically in a
  standalone clone (the unit/worktree tests and the gate-client tests run anywhere).
- `fixture` author mode exists only for keyless rehearsal/crash tests; real runs use `tirion` mode.

MIT licensed.
