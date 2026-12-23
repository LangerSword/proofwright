---
title: "Verification report"
kicker: "Evidence"
description: "Weighted completeness matrix against the PRD — what is proven locally, what is mocked, and the P0 gaps that need credentials."
order: 3
---
## Verification report — Proofwright (post-run)

Date: 2026-12-23 (IST) · Scope: `/opt/data/night-proof/fleet`, `target-testbed`
(`LangerSword/proofwright-target`), cloud records on GitHub + SonarQube Cloud, the Astro site in
`fleet/site`, and the two unattended shift epochs.

Every number in this file and on the site comes from one of: the committed JSONL event logs
(`runs-shift-1/`, `runs-shift-2/`), the shift summaries, a fresh clone of the target's `main`, the
GitHub API, or the SonarQube API. `fleet/docs/real-data.json` is the extracted dataset.

## Headline

| Fact | Value | How it was measured |
|---|---|---|
| Units queued | 367 from 147 modules (53.4 % line coverage before the shift) | `node scripts/probe-queue.ts`; `runs-shift-1/queue.json` |
| Proven & merged | **264** (PR #1 … #283, one file per PR, `test/proofwright/&lt;unit&gt;.test.ts`) | GitHub API audit of every merged PR's files; `runs-shift-1` + `runs-shift-2` state |
| Parked needs-human | **103** = 83 no mutable site (pre-screen) + 17 weak test after 3 passes + 2 author-session failures + 1 gate timeout | final union of both roots, latest reason per unit (`docs/real-data.json`) |
| Rejected | 0 | shift summaries |
| Tests added | **1,757**; target now 1,920 tests in 281 files | fresh `git clone` → `npm ci` → `npm test` = 281 files, 1,920 passed |
| Mutants | 754 injected, **646 killed**, 108 survived (on bounced/vacuous passes), 0 invalid | `mutant` events in both roots; 359 `probe.done` events (268 proven, 91 vacuous) |
| Author passes | 359 `author.done`; median 44.3 s, max 369 s | event logs |
| Cloud gate | OK on every merged PR; main branch gate **OK** | `gate` events; SonarQube API `api/qualitygates/project_status` |
| `night-shift-1` | window 6 h 40 m (19:32:19Z → 02:12:19Z = 22:12 → 07:42 IST), 367 attempted, 102 merged, 265 needs-human, 0 rejected | `runs-shift-1/shifts/night-shift-1.json` |
| `night-shift-2` | window 4 h (00:01:00Z → 04:01:00Z = 05:31 → 09:31 IST), `--parallel 4`, 181 re-tried, 161 merged, 20 needs-human | `runs-shift-2/shifts/night-shift-2.json` |
| Live crash-resume | 2 (18:45:01Z, 19:32:13Z); second resumed `at superstep 4` after SIGKILL mid-workflow | `evidence/crash-demo-live.md`, `evidence/crash-demo-live-2.md` |
| Target main | 1,920 tests pass, `tsc --noEmit` clean, SonarQube main gate OK | fresh clone + `rea/sonar_main_gate.py` |
| Branch protection | PR required + status check `test + sonar`, enforce admins, no force pushes/deletions; early merge on probe PR #284 → HTTP 405, merged after check green | GitHub API (`rea/branch_protection.py`) |
| Fleet tests | **116 passed in 11 files**, `tsc` clean | `npm test`, `npx tsc -p tsconfig.json` |
| Site | 16 pages, clean routes; `validate.py` / `e2e_check.py` / Mosaic visual | see `site/VALIDATION.md` |

## Rubric map (WeMakeDevs Night Shift)

| Criterion | Points | Evidence |
|---|---|---|
| Tirion + SonarQube | 25 | Tirion headless is the only author (359 author passes; 264 merged units); SonarQube Cloud runs via the GitHub Action on every PR, the Gatekeeper polls the PR gate and blocks merges (1 gate timeout parked honestly), Sonar issues are fetched on FAIL, main gate OK; gate clients driven by 68 tests |
| Omega | 25 | five-role `defineWorkflow` graph with branch/loop edges, per-superstep + per-mutant checkpoints, durable nightly schedule, live SIGKILL resume at superstep 4, `SubagentSupervisor` author sessions |
| How they work together | 20 | one queue → Scout → Author (Tirion) → Adversary (mutants) → Gatekeeper (proof + Sonar PR gate) → merge → Reporter; 264 real PRs; a bad gate parks the unit with the Sonar issues; merge re-checks proof + gate |
| Would a real team leave it running | 20 | 6 h 40 m unattended window + 4 h parallel epoch; pre-screen saves wasted author passes; bounded 3-pass loops; crash-resume proven live twice; morning report + "Needs you" triage list; branch protection enforces the gate |
| Demo video | 10 | script + links in `DEMO-VIDEO-BRIEF.md` (user records via local Hermes) |

## Failures we hit, and how they are reflected

- **03:33 IST regression:** the endpoint's Responses translator rejected parallel tool-call blocks.
  172 author sessions died with HTTP 400; all parked `needs-human` honestly. Fix: loopback proxy
  (`src/workers/llm-proxy.ts`) that interleaves call/output pairs and synthesises missing outputs;
  verified on PR #113, then 161 more merges at `--parallel 4`.
- **CI side:** a Tirion test once imported with a `.ts` suffix and failed `tsc` (parked, later fixed
  by an Author prompt rule); one SonarQube upload failed transiently (parked, retried later and merged).
- **Gate 404 on early PRs:** before the first CI-based Sonar scan indexed the project, PR #1's gate
  404'd for 720 s and parked. Fixed by switching to the CI scan (Automatic Analysis was not offered).

## Reproduce

```bash
cd /opt/data/night-proof/fleet
npm test                                     # 116 passed (11 files)
python3 /opt/data/night-proof/rea/build_real_data.py   # re-extract docs/real-data.json from the logs
python3 /opt/data/night-proof/rea/sonar_main_gate.py   # SonarQube main gate + branch status
python3 /opt/data/night-proof/rea/audit_merged_prs.py  # every merged PR touches only test/proofwright/*.test.ts
# fresh-clone check:
git clone --depth 1 https://github.com/LangerSword/proofwright-target.git /tmp/pw-verify
cd /tmp/pw-verify && npm ci && npm test && npx tsc --noEmit
```

## Honest limits

- Target must be Vitest-based with an Istanbul `coverage-final.json`; the sample testbed is small
  (147 modules) and mostly ROR/LCR/BOL mutation sites.
- 83 of 367 units are unverifiable by construction (no mutable sites) — pre-screened, never merged.
- The automatic Sonar-issue fix round is not wired; gate failures park the unit.
- The Author depends on a live OpenAI-compatible endpoint; the Responses-API repair proxy is a
  workaround for one provider quirk, not a general gateway.
- Fleet runs single-process; `--parallel 4` is proven, 8 is the hard cap. No multi-machine runner.
- Submission tasks still owned by the user: 3-minute demo video, feedback form, social post,
  starring `future-agi/omega`.
