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
node src/cli.ts shift --mode live --epoch night-1          # uses the full coverage queue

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
| `PROOFWRIGHT_LLM_BASE_URL`, `PROOFWRIGHT_LLM_KEY` | — | OpenAI-compatible model endpoint for Tirion; if unset, read from `PROOFWRIGHT_LLM_KEY_FILE` or `$PROOFWRIGHT_AUTH_JSON` (`providers.nous`) |
| `PROOFWRIGHT_LLM_MODEL` | `deepseek/deepseek-v4.1-flash-1214` | model id for both Omega agents and Tirion |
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

## What is in here

| Path | Purpose |
|---|---|
| `src/workflow.ts` | the per-unit state machine as an Omega `defineWorkflow` graph (branch + loop edges) |
| `src/tools.ts` | re-entrant tool steps: `author_tests`, `plan_mutants`, `run_mutants`, `gate_check`, `merge_pr`, `reject_unit`, `chronicle` |
| `src/roles.ts`, `playbook/PROOFWRIGHT.md` | the five roles as Omega agents; frozen role cores + repo playbook |
| `src/workers/tirion.ts`, `src/workers/tirion-entry.ts` | tested Tirion headless wrapper (`--prompt @file --format result-json`, exit codes, `--resume`) and the shell-worker entry the Author runs under Omega's `SubagentSupervisor` |
| `src/core/` | coverage → unit queue, ts-morph mutation engine (ROR/LCR/BOL), Vitest runner, proof orchestrator |
| `src/gates/` | SonarQube Cloud REST client, GitHub REST client (no gh CLI), git helpers |
| `src/shift.ts`, `src/schedule.ts` | shift window loop (checkpoint skip, kill switch, hold), morning report, Omega durable nightly schedule |
| `src/model.ts` | live OpenAI-compatible model or deterministic scripted model for keyless runs |
| `scripts/crash-test.ts` | pull-the-plug rehearsal (SIGKILL mid-probe, SIGKILL mid-author, resume) |
| `docs/` | `PRD.md`, `SECURITY.md`, `verification-report.md`, design doc, Hermes teardown, REA notes on the shipped Hermes clients, role prompt pack, quality checklist, spike notes |
| `site/` | the product site: an Astro static build (16 pages, clean URLs, no `.html`/`#`), `src/` components + pages + synced docs, self-hosted Fontsource variable fonts (Oswald + Mona Sans), 1-bit halftone art variants with PPI `srcset`, the latest-redesign stack band (Hermes, Omega, Tirion, Sonar, Night Shift tiles + real shift log), `validate.py` (77 checks), `e2e_check.py` (72 checks), `dist/` committed for preview |
| `fixtures/` | candidate test files used by fixture author mode (tests + crash rehearsal only) |
| `../target-testbed` | the deterministic sample target repo (separate git repo) |

## The site

`site/` is a proper multi-page **Astro** site (static build in `site/dist/`) in the visual language
of hermesagent.com — electric-blue field alternating with paper bands, ultra-light condensed Oswald
Variable headlines, Mona Sans Variable body (both self-hosted from Fontsource, latin subset,
preloaded, `font-display: swap`), a centred two-line wordmark header that turns solid on scroll,
an app-window screenshot peeking at the fold, a 3-column numbered features grid with blue duotone
halftone art, and a giant wordmark footer. Routes are clean directories — `/`, `/bench/`,
`/receipts/`, `/faq/`, `/docs/`, `/docs/&lt;slug&gt;/` (10 docs rendered from the project's markdown) and
a branded 404; home also carries a **latest-redesign stack band** ("Five tools. One night shift." — the current redesigns of Hermes, Future AGI/Omega, Tirion, SonarQube and WeMakeDevs distilled into five tiles plus a real shift log) and receipts uses Tirion-style stat cards and a terminal with Fixture/Tirion-live tabs + Copy; **no link shows `.html` or `#` in the address bar** (the skip link is intercepted so
it never writes `#main`). The interactive **Adversary's bench** on `/bench/` runs the second live
mutant (`mut-1de4b449c6`, line 8 `>=` → `>`) in the page: pick Boundary or Weak, inject, and the
window reports Proven or Needs-human with the real returned values.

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

- `node scripts/crash-test.ts` → `CRASH-RESUME OK` (SIGKILL before mutant 2/3 resumes at mutant 2 and
  does not re-run recorded mutants; SIGKILL mid-author re-runs the interrupted pass and completes).
  Transcript: `evidence/crash-test.txt`.
- Live single-unit run (real Omega agents + real Tirion + real mutation engine) — `evidence/live-run-1/`:
  Tirion (33.6 s, 9 tests) → baseline green → 3/3 ROR mutants killed → gate OK → merged.
- `evidence/morning-report-sample.md` — the report written by the integrated fleet (fixture-mode run
  of 1 proven unit + 1 vacuous unit parked as needs-human after three passes).
- `/opt/data/night-proof/DESIGN.md` — the full design, scoring map, demo storyboard, and risks.
- `docs/audit-independent.md` + the resolution notes in `docs/verification-report.md` — the
  adversarial review that found the orphan-branch cloud bug and the hardening done in response.

## Limits / what still needs credentials

- Live verification of the cloud gate (SonarQube PR status polling, GitHub PR create/merge) has not
  been run here — there are no GitHub/SonarQube credentials in this environment; the client code is
  unit-tested against mocked fetch.
- The 6-hour shift assumes a queue deep enough to keep the crew working (the testbed has 147 modules
  and 367 uncovered units, of which 284 have mutable sites; the other 83 are parked as unverifiable
  by the shift's pre-screen in ~10 s each without an Author pass). At ~50–80 s per unit a full shift
  spans the window; `shift --hold` keeps the window open with heartbeat log lines after the queue
  drains.
- Fleet tests that need the sibling `../target-testbed` checkout skip automatically in a standalone
  clone (the unit/worktree tests and the gate-client tests run anywhere).
- `fixture` author mode exists only for keyless rehearsal; the submission run uses `tirion` mode.

MIT licensed.
