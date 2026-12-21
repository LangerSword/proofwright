# Night Proof — Verification & Completeness Report

Date: 21 Dec 2026, 12:50 UTC · Deadline: 23 Dec 18:29 UTC (6 h run must start by 23 Dec 12:29 UTC)
Scope: `/opt/data/night-proof/fleet` (fleet repo, `e3a9c81` + this pass's uncommitted hardening),
`/opt/data/night-proof/target-testbed` (`c0dfaf8`), docs in `/opt/data/night-proof/`.

## Verdict

| Dimension | Weight | Score | Note |
|---|---|---|---|
| Core product (local mode) | 30% | 98% | built + verified live; minor gaps below |
| Cloud integration (SonarQube + GitHub live) | 20% | 60% | code + mocked tests done; never run against real APIs |
| Security posture | 15% | 85% | controls tested; 2 accepted residual risks; independent audit pending |
| Docs & design artefacts | 10% | 95% | PRD, DESIGN, README, SECURITY, Hermes teardown + REA notes, prompt pack |
| Hackathon submission pack | 25% | 25% | repos local only; no Sonar project, no 6 h log, no video, no feedback/social |
| **Overall** | | **≈ 70%** | **works end-to-end locally; not yet a valid submission until the 4 P0 items close** |

Blunt version: the product is real and runs. The submission is not finished: it needs credentials,
the 6-hour run, the video, and the form.

## 1. What was verified in this pass

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc -p tsconfig.json` | clean (exit 0) |
| Fleet tests | `npm test` | 6 files, **38 tests passed** |
| Crash rehearsal | `node scripts/crash-test.ts` | `CRASH-RESUME OK` (probe crash resumes at mutant 2/3; author crash re-runs pass) |
| Queue | `node scripts/probe-queue.ts` | **367 units** from the 147-module testbed (53.42% line coverage, 163 tests) |
| Fixture shift | `NIGHT_PROOF_AUTHOR_MODE=fixture NIGHT_PROOF_GATE=local node src/cli.ts shift … --mode scripted` | 2 proven merged, 1 parked after 3 passes; morning report written |
| Schedule (dedupe) | `node src/cli.ts schedule --now … --mode scripted --root …` | plan #1 queued=1, plan #2 alreadyQueued=1; worker ran one shift |
| Live single unit (earlier) | `node src/cli.ts run np-src-pricing-shipping-L6-L11 --mode live` | Tirion 33.6 s → 9 tests → 3/3 mutants killed → merged |
| Live 4-unit shift (earlier) | `node src/cli.ts shift --mode live --max-units 4` | 3 merged, 1 bounced → 316 s |
| Bounce → park (live) | `node src/cli.ts run np-src-strings-words-L8-L15 --mode live` | 3 passes, 0/1 killed → `needs-human` (equivalent-mutant triage) |
| Testbed | `cd target-testbed && npm test` | 17 files, 163 tests passed, 1.9 s |
| Dependencies | `npm audit` / `npm audit --omit=dev` | **0 vulnerabilities** |
| Secret scan | regex `ghp_ / github_pat_ / AKIA / sk- / xox*` over `git grep` | **no matches** |
| Env surface | `process.env.*` inventory across `src/` | 12 names, all documented in `.env.example` |

## 2. Functional requirements (PRD §7) — completeness

| ID | Requirement | Status | Evidence |
|---|---|---|---|
| FR-1 | Coverage → ranked unit queue; ids validated | **Verified** | 367 units; `src/safety.ts` + 3 safety tests |
| FR-2 | 5-role Omega workflow with loop/branch/fallback edges | **Verified live** | 4-unit shift, `titleCase` bounce; `src/workflow.ts` |
| FR-3 | Author via Tirion headless under `SubagentSupervisor`; attempt-scoped files; session reuse | **Verified live** (main path) | 33.6 s run; crash scenario B; session-skip path implemented, exercised in spike |
| FR-4 | Adversary: ts-morph ROR/LCR/BOL ≤3 sites, copy-mutate, Vitest per mutant, invalid excluded | **Verified live** | 3/3 killed; 1/1 survived; core tests (31) |
| FR-5 | Proof gate: baseline green + ≥1 valid + all valid killed; unverifiable path | **Verified** | `run_mutants`/`gate_check`; core prove tests |
| FR-6 | Bounce ≤3 passes then park `needs-human` with reason | **Verified live** | `titleCase`: 3 passes → parked |
| FR-7 | SonarQube gate (cloud) / stand-in (local); fail → needs-human | **Partial** — local verified, cloud mocked only | sim-fail run → `needs-human`; `src/gates/sonar.ts` mock tests in lab |
| FR-8 | Idempotent merge (GitHub cloud / local artifact) | **Partial** — local verified, cloud mocked only | merge #101 local; github client mock tests in lab |
| FR-9 | Atomic state, per-superstep checkpoints, per-mutant results, JSONL | **Verified** | `CRASH-RESUME OK` |
| FR-10 | Shift window loop, terminal skip, kill switch, hold, report | **Verified** (hold only code-reviewed) | 4-unit live shift; schedule test |
| FR-11 | Omega durable nightly schedule, dedupe, worker drain | **Verified (scripted)** | schedule test output; live variant proven in spike |
| FR-12 | Per-unit branch, lease-protected push, one PR per unit | **Partial** — push lease verified vs local bare repo; PR path mocked | `tests/git.test.ts`; github mock tests in lab |
| FR-13 | CLI `run/resume/shift/schedule/inspect` + crash script | **Verified** | commands above |
| FR-14 | Fixture author mode (keyless) | **Verified** | fixture shift, crash test |

## 3. Hackathon mandatory rules

| Rule | Status | Note |
|---|---|---|
| Public repo, license, README, built during hackathon | **Local only** | fleet + testbed are git repos with LICENSE/README, commits inside the window; not pushed yet |
| SonarQube Cloud project, event gate passing on `main` | **Missing** | needs `SONAR_TOKEN` + project import; own repo never scanned |
| Uses both Tirion and Omega | **Done** | live-verified |
| ≥6 h unattended run log during the hackathon | **Missing** | queue sized for it (367 units × ~60–80 s); run not yet performed |
| ≤3 min demo incl. pull-the-plug test | **Missing** | storyboard exists; crash rehearsal works in fixture mode; not recorded |
| Feedback form | **Missing** | — |
| No faked logs / staged demos / recycled code | **Clean** | all runs real; fixture mode is a labelled test seam, submission run uses `tirion` mode |

## 4. Security verification

Full threat model: `docs/SECURITY.md`. Status of each control after this pass:

- **Added in this pass:** `src/safety.ts` (unit-id charset + `safeJoin` confinement) with tests;
  lease-protected `pushBranch` (reads remote sha, `--force-with-lease=<ref>:<sha>`) with a local
  bare-repo test; `.env.example`; `docs/SECURITY.md`; `docs/rea-hermes-client.md` (pending desktop run).
- **Verified controls:** no secrets in tracked files; key only in child env (not argv); generated
  Tirion settings contain no key; `redactGitText` strips token URLs from every git output; diff check
  reverts anything outside `test/`; merge gated by proof + Sonar status and re-read after merge; kill
  switch file; per-unit budgets (3 passes, 3 mutants, 60 s test timeout, author timeout); npm audit 0;
  runs/node_modules/coverage gitignored.
- **Residual risks (accepted for the hackathon):** Omega `LocalSandbox` is not shell-confined and
  Tirion runs with `allow-and-record` (ordinary workspace approvals allowed once, recorded; network
  denied unless explicitly allowed); vitest executes repo code with fleet privileges; cloud gate
  untested live; `NIGHT_PROOF_AUTH_JSON` fallback reads the Hermes portal key.
- **REA on Hermes:** static analysis of both shipped clients is complete.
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
- **Independent audit:** dispatched to a separate reviewer agent; findings to be appended
  (`audit-independent.md`).

## 5. Gaps and priorities

**P0 — required to be a valid submission**
1. Credentials + cloud wiring: `GITHUB_TOKEN`, `GITHUB_REPO`, `SONAR_TOKEN`, `SONAR_PROJECT_KEY`,
   `SONAR_HOST_URL` → smoke one unit with `NIGHT_PROOF_GATE=cloud` → verify PR created, SonarQube
   PR gate polled, squash merge confirmed.
2. SonarQube projects for fleet repo and target testbed; fleet repo gate clean on `main`.
3. Push both repos public; record the 6-hour run (start by 23 Dec 12:29 UTC) with the planned real
   `kill -9` at ~hour 2.
4. 3-minute demo video, feedback form, X/LinkedIn post.

**P1 — quality, not blocking**
- Port the 108 gates mock tests from `/opt/data/night-proof/lab/gates` into the fleet repo (client
  coverage currently not part of `npm test`).
- Compute a coverage delta for the morning report from Sonar measures (cloud only) instead of
  omitting it.
- Own-repo Sonar scan via Tirion (doubles as Tirion+SonarQube story).

**P2 — nice to have**
- Wire the one allowed Sonar fix round into the workflow loop.
- Swap the sample testbed for a real OSS fork (FAQ allows either).
- Optional web view of the morning report (Mosaic is installed for design direction).

## 6. Reproduce this verification

```bash
cd /opt/data/night-proof/fleet
npx tsc -p tsconfig.json
npm test                                   # 38 tests
node scripts/probe-queue.ts                # units: 367
node scripts/crash-test.ts                 # CRASH-RESUME OK
NIGHT_PROOF_AUTHOR_MODE=fixture NIGHT_PROOF_GATE=local \
  node src/cli.ts shift np-src-pricing-shipping-L6-L11 np-src-pricing-discount-L15-L15 \
  --mode scripted --epoch verify --window-minutes 3 --root runs-verify
npm audit && git grep -nE "ghp_|github_pat_|AKIA|sk-[A-Za-z0-9]{20,}" || echo "secret scan clean"
cd ../target-testbed && npm test           # 163 tests
```
