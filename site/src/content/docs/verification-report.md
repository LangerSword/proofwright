---
title: "Verification report"
kicker: "Evidence"
description: "Weighted completeness matrix against the PRD — what is proven locally, what is mocked, and the P0 gaps that need credentials."
order: 3
---
## Proofwright — Verification & Completeness Report

Date: 21 Dec 2026, 13:45 UTC · Deadline: 23 Dec 18:29 UTC (6 h run must start by 23 Dec 12:29 UTC)
Scope: `/opt/data/night-proof/fleet` (fleet repo incl. audit-hardening), `/opt/data/night-proof/target-testbed`
(`c0dfaf8`), docs in `/opt/data/night-proof/` and independent audit `audit-independent.md`.

## Verdict

| Dimension | Weight | Score | Note |
|---|---|---|---|
| Core product (local mode) | 30% | 98% | built + verified live; minor gaps below |
| Cloud integration (SonarQube + GitHub live) | 20% | 60% | **orphan-branch blocker fixed & unit-verified**; still never run against real APIs |
| Security posture | 15% | 92% | independent audit findings resolved; 2 accepted residual risks; cloud gate untested |
| Docs & design artefacts | 10% | 95% | PRD, DESIGN, README, SECURITY, verification, audit, Hermes teardown + REA, prompt pack |
| Hackathon submission pack | 25% | 25% | repos local only; no Sonar project, no 6 h log, no video, no feedback/social |
| **Overall** | | **≈ 71%** | **works end-to-end locally; not yet a valid submission until the 4 P0 items close** |

Blunt version: the product is real and runs, and an independent audit found one **cloud-blocking bug**
(orphan branch history) that is now fixed and unit-tested. The submission is still unfinished: it needs
credentials, the 6-hour run, the video, and the form.

## 1. What was verified in this pass

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -p tsconfig.json` | clean (exit 0) |
| Fleet tests | `npm test` | **10 files, 109 tests passed** (38 earlier + 68 ported gate-client tests + 3 new worktree/secrets/safety tests) |
| Crash rehearsal | `node scripts/crash-test.ts` | `CRASH-RESUME OK` (probe crash resumes at mutant 2/3; author crash re-runs pass 1, `author.fixture=1`, `authorPasses=1`) |
| Queue | `node scripts/probe-queue.ts` | **367 units** from 147 modules (53.42% line coverage, 163 tests); 284 with mutable sites, 83 zero-site |
| Fixture shift | `PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local node src/cli.ts shift … --mode scripted --epoch verify-3 --root runs-verify-3` | 1 merged (`proven`, killRate 1, authorPasses 1), 1 parked (`needs-human`, 3/3 survived after 3 passes), 135.7 s; report written |
| Pre-screen | `node src/cli.ts shift np-src-collections-groupby-L32-L32 --mode scripted --epoch prescreen-1 --root runs-prescreen-1` | parked `needs-human` ("no mutable sites…") in 10.8 s, no Author pass |
| Schema guard | `node src/cli.ts shift --epoch ../evil --root runs-evil-1` | exit 1 — `unsafe unit id: "../evil"` |
| Flag guard | `node src/cli.ts shift --window-minutes abc --root runs-evil-2` | exit 1 — `--window-minutes must be a positive number` |
| Worktree/PR history | `npx vitest run tests/worktree.test.ts` | branch `proofwright/…` has `main` as merge-base; `diff main...HEAD` = only the test file; illegal edit + untracked file reverted |
| Standalone clone | copy of the repo without `../target-testbed` | **0 failures**; testbed-dependent groups skip (7 passed / 15 skipped in the 3 testbed files) |
| Schedule (dedupe) | `node src/cli.ts schedule --now … --mode scripted --root …` | plan #1 queued=1, plan #2 alreadyQueued=1; worker ran one shift (earlier pass) |
| Live single unit (earlier) | `node src/cli.ts run np-src-pricing-shipping-L6-L11 --mode live` | Tirion 33.6 s → 9 tests → 3/3 mutants killed → merged |
| Live 4-unit shift (earlier) | `node src/cli.ts shift --mode live --max-units 4` | 3 merged, 1 bounced → 316 s |
| Bounce → park (live) | `node src/cli.ts run np-src-strings-words-L8-L15 --mode live` | 3 passes, 0/1 killed → `needs-human` |
| Testbed | `cd target-testbed && npm test` | 17 files, 163 tests passed |
| Dependencies | `npm audit` / `npm audit --omit=dev` | **0 vulnerabilities** |
| Secret scan | regex `ghp_ / github_pat_ / AKIA / sk- / xox*` over `git grep` | **no matches** |
| Env surface | `process.env.*` inventory across `src/` | documented in `.env.example`; `.env` now gitignored and loaded by CLI |
| Site build | `cd site && npm run build` | **16 pages**, 59 files, dist **1.4 MB** (Astro static, clean URLs) |
| Site static checks | `python3 site/validate.py` | **77 / 77 pass** (clean URLs, 16 pages, meta/OG/icons/manifest, fonts preload+swap, 1-bit art + srcset, 43 contrast pairs, stack band + shift log, terminal tabs/copy, docs link rewriting, payload budgets) |
| Site browser E2E | `site/e2e_check.py` (Playwright over HTTP) | **72 / 72 pass** — 10 routes, clean URLs (no `.html`/`#`), skip link, header states, stack band + shift log, bench flow + counters, terminal tabs + clipboard copy, docs pages + rel=noopener, 404, DPR 2 → 664 w / DPR 3 → 996 w, reduced motion, mobile menu + table scroll, 0 console errors |
| Site visual gate | `mosaic visual` over HTTP, all 16 routes | **16 / 16 gates, `visual_guarantee: true`**, 0 blockers on every route; audit 100, critique 100 pass; score 8.7 ship (home, bench, receipts, docs article) / 7.8 no-blocker (faq, docs hub) |

## 2. Functional requirements (PRD §7) — completeness

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| FR-1 | Coverage → ranked unit queue; ids validated | **Verified** | 367 units; `src/safety.ts` + tests |
| FR-2 | 5-role Omega workflow with loop/branch/fallback edges | **Verified live** | 4-unit shift, `titleCase` bounce; `src/workflow.ts` |
| FR-3 | Author via Tirion headless under `SubagentSupervisor`; attempt-scoped files; session reuse | **Verified live** (main path) | 33.6 s run; crash rehearsal; session-skip covered by spike tests only |
| FR-4 | Adversary: ts-morph ROR/LCR/BOL ≤3 sites, copy-mutate, Vitest per mutant, invalid excluded | **Verified live** | 3/3 killed; 1/1 survived; core tests |
| FR-5 | Proof gate: baseline green + ≥1 valid + all valid killed; unverifiable path | **Verified** | `run_mutants`/`gate_check`; `merge_pr` re-checks proof + gate itself |
| FR-6 | Bounce ≤3 passes then park `needs-human` with reason | **Verified live** | `titleCase` live; `discount-L15` fixture shift parked |
| FR-7 | SonarQube gate (cloud) / stand-in (local); fail → needs-human | **Partial** — local verified; cloud client mocked tests in `tests/gates/sonar.test.ts` | sim-fail run → `needs-human`; 401/403/404 fail fast |
| FR-8 | Idempotent merge (GitHub cloud / local artifact) | **Partial** — local verified; cloud client mocked tests in `tests/gates/github.test.ts` | merge #101 local; cloud merge re-reads PR |
| FR-9 | Atomic state, per-superstep checkpoints, per-mutant results, JSONL | **Verified** | `CRASH-RESUME OK`; headline counts recomputed from state after resume |
| FR-10 | Shift window loop, terminal skip, kill switch, hold, report | **Verified** (hold code-reviewed) | 4-unit live shift; schedule test; pre-screen run |
| FR-11 | Omega durable nightly schedule, dedupe, worker drain | **Verified (scripted)** | schedule output; scheduled shift now defaults to `hold: true` |
| FR-12 | Per-unit branch with `main` as ancestor, lease-protected push, one PR per unit | **Partial** — history + push lease verified vs local bare repo; PR create mocked | `tests/worktree.test.ts`, `tests/git.test.ts` |
| FR-13 | CLI `run/resume/shift/schedule/inspect` + crash script + input validation | **Verified** | commands above; `--epoch` traversal and NaN flags rejected |
| FR-14 | Fixture author mode (keyless) | **Verified** | fixture shift, crash test |

## 3. Hackathon mandatory rules

| Rule | Status | Note |
|---|---|---|
| Public repo, license, README, built during hackathon | **Local only** | fleet + testbed are git repos with LICENSE/README, commits inside the window; not pushed yet |
| SonarQube Cloud project, event gate passing on `main` | **Missing** | needs `SONAR_TOKEN` + project import; own repo never scanned |
| Uses both Tirion and Omega | **Done** | live-verified |
| ≥6 h unattended run log during the hackathon | **Missing** | queue sized for it (367 units → 284 with mutable sites × ~60–80 s + bounces); run not yet performed |
| ≤3 min demo incl. pull-the-plug test | **Missing** | storyboard exists; crash rehearsal works keyless; not recorded |
| Feedback form | **Missing** | — |
| No faked logs / staged demos / recycled code | **Clean** | all runs real; fixture mode is a labelled test seam, submission run uses `tirion` mode |

## 4. Security verification

Full threat model and controls: `docs/SECURITY.md`. Independent audit: `docs/audit-independent.md`
(see its "findings and resolution" table in SECURITY.md).

**Resolved in this pass (from the independent audit):**
- **S0 — cloud PR blocker:** the worktree was a fresh `git init`, so the pushed `proofwright/&lt;unit&gt;` branch
  was an orphan history with no common ancestor with `main` and GitHub could not build a PR. Fixed: the
  worktree copy keeps the target's `.git`; `ensureGitWorktree` starts new branches at the base branch
  and only checks out existing branches (never resets them). Verified by test (`merge-base main HEAD` =
  main; diff = only the test file) and by the fixture shift/crash rehearsal after the fix.
- **S1:** untracked files reverted on illegal edits (tracked checkout + confined delete + re-check);
  `.env` gitignored and loaded; GitHub token via `GIT_ASKPASS` helper (never argv/URL); `--epoch`
  traversal and NaN flag validation; target test processes get an allowlisted env (no tokens);
  repo-as-data rule now in every role prompt (shared block); SECURITY claims made true.
- **S2:** zero-site pre-screen (83 units parked before an Author pass); `merge_pr` self-checks proof +
  gate; shift headline counts from durable state after resume; Sonar auth failures fail fast; fleet
  tests skip testbed-dependent groups in a standalone clone; 68 gate-client tests ported into the repo;
  Adversary/Gatekeeper notes recorded in state; scheduled shift defaults to `hold: true`.
- **S3:** `--crash-at` works in `shift`; report counts `proven` by `probe.verdict`, "What went wrong"
  includes parked-unresolved units; README/PRD/DESIGN/playbook stale claims fixed.

**Still open (accepted):** `LocalSandbox` is not shell-confined and Tirion runs with `allow-and-record`;
vitest executes repo code with fleet-user privileges; the fleet process inherits the operator env;
cloud gate untested live; auto mode falls back to local when any cloud credential is missing; kill
switch is checked between units; `runs/` holds code snippets.

**REA on Hermes:** static analysis of both shipped clients is complete.
- Web dashboard `/opt/hermes/hermes_cli/web_dist`: 39 JS files, 481,810 AST nodes, 1,009 findings;
  161-node graph with a `/api/ws` WebSocket route, candidate RPC calls (`session.create`, `resume`,
  `file`, `config.set`, `model.options`) and `localStorage` as the only persistence; no `eval`,
  `innerHTML`, `document.cookie` or `postMessage` observed. Coverage `complete-within-view`,
  semantic graph truncated, 46 app unknowns / 43,268 semantic unknowns.
- Desktop web bundle `/opt/hermes/apps/desktop/dist-webapp`: 454 JS files, 2,611,057 AST nodes,
  5,662 findings; 1,526-node graph with `indexedDB` as the only observed persistence, 7 name-based
  endpoint candidates (no route literals), and **no Electron IPC/main/preload surface** — this
  artifact is the renderer bundle only; syntax complete 454/454, semantics complete 400 / limited 45
  / not examined 9.
- Facts are static observations, not runtime proof; evidence ids and limitations are recorded in
  `docs/rea-hermes-client.md`.

## 5. Gaps and priorities

**P0 — required to be a valid submission**
1. Credentials + cloud wiring: `GITHUB_TOKEN`, `GITHUB_REPO`, `SONAR_TOKEN`, `SONAR_PROJECT_KEY`,
   `SONAR_HOST_URL` (set `PROOFWRIGHT_GATE=cloud` explicitly) → smoke one unit → verify PR created
   from `main` (now mergeable), SonarQube PR gate polled, squash merge confirmed.
2. SonarQube projects for fleet repo and target testbed; fleet repo gate clean on `main`.
3. Push both repos public; record the 6-hour run (start by 23 Dec 12:29 UTC) with the planned real
   `kill -9` at ~hour 2.
4. 3-minute demo video, feedback form, X/LinkedIn post.

**P1 — quality, not blocking**
- Compute a coverage delta for the morning report from Sonar measures (cloud only) instead of omitting it.
- Wire the one allowed Sonar fix round into the workflow loop (currently a gate failure parks the unit).
- Own-repo Sonar scan via Tirion (doubles as Tirion+SonarQube story).

**P2 — nice to have**
- Swap the sample testbed for a real OSS fork (FAQ allows either).
- Optional web view of the morning report (Mosaic is installed for design direction).

## 6. Reproduce this verification

```bash
cd /opt/data/night-proof/fleet
npx tsc -p tsconfig.json
npm test                                   # 10 files, 109 tests
node scripts/probe-queue.ts                # units: 367
node scripts/crash-test.ts                 # CRASH-RESUME OK
PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local \
  node src/cli.ts shift np-src-pricing-shipping-L6-L11 np-src-pricing-discount-L15-L15 \
  --mode scripted --epoch verify-3 --window-minutes 3 --root runs-verify-3
PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local \
  node src/cli.ts shift np-src-collections-groupby-L32-L32 --mode scripted --epoch prescreen-1 --root runs-prescreen-1
node src/cli.ts shift --epoch ../evil --root runs-evil-1      # exits 1: unsafe unit id
node src/cli.ts shift --window-minutes abc --root runs-evil-2 # exits 1: positive number required
npm audit && git grep -nE "ghp_|github_pat_|AKIA|sk-[A-Za-z0-9]{20,}" || echo "secret scan clean"
cd ../target-testbed && npm test           # 163 tests
```
