# Proofwright — completeness grading

Date: 22 Dec 2026 (~15:15 UTC) · Submission: **23 Dec 18:29 UTC** · 6 h unattended log must start by **23 Dec 12:29 UTC**
Basis: `VERIFICATION.md` (weighted matrix, 71 %), independent audit, live runs, `site/VALIDATION.md`.
This is a self-assessment against the hackathon's published 100-point rubric, not a judge score.

## 1. Weighted completeness (from VERIFICATION.md)

| Dimension | Weight | Score | Weighted | Grade | Note |
|---|---|---|---|---|---|
| Core product (local mode) | 30 % | 98 % | 29.4 | **A+** | fleet end-to-end: 109 tests, tsc clean, CRASH-RESUME OK, 367-unit queue, live unit 3/3 mutants → PR #101 |
| Cloud integration (SonarQube + GitHub live) | 20 % | 60 % | 12.0 | **D** | clients + mocks + simulated gate pass; orphan-branch blocker fixed & unit-tested; never run against real APIs |
| Security posture | 15 % | 92 % | 13.8 | **A−** | audit blocker + 6 findings fixed; 2 accepted residual risks (LocalSandbox not shell-confined; cloud gate untested) |
| Docs & design artefacts | 10 % | 95 % | 9.5 | **A** | PRD, SECURITY, verification, audit, Hermes teardown + REA, prompt pack, Astro site (16 pages, 77 static + 72 browser checks, Mosaic visual 16/16 on all routes) |
| Hackathon submission pack | 25 % | 25 % | 6.25 | **F** | repos local only; no Sonar project, no 6 h log, no video, no feedback form / social post |
| **Overall** | 100 % | **71 %** | **70.95** | **C** | working product, **not yet a valid submission** until the P0 items close |

Grade key: A ≥ 90 · B 80–89 · C 70–79 · D 60–69 · F < 60.
Sub-grades: engineering quality (core + security + docs) = **95.8 % → A**; cloud integration **D**; submission readiness **F**.
If the product were graded alone it is an A; if the submission were graded alone it is an F. The 71 % is the blend.

## 2. Hackathon rubric — points today and where the rest are

Weights from the Night Shift rules: Tirion + SonarQube 25 · Omega 25 · how they work together 20 ·
would a real team leave it running 20 · demo video 10. Points are estimated from the evidence we can show today.

| Criterion | Max | Today | Grade | Why this number | Points still on the table |
|---|---|---|---|---|---|
| Tirion + SonarQube (mandatory tools) | 25 | **17** | C | Tirion live verified: 33.6 s → 9 tests → 3/3 mutants killed → merged; second live unit bounced 3 passes → parked honestly. SonarQube client built + 68 gate-client tests; local gate simulates pass/fail (S9999). **No real SonarQube project/token, no green PR gate against SonarCloud/SonarQube, no Sonar scan of our own repo.** | +8: Sonar project + token, run `PROOFWRIGHT_GATE=cloud` on one unit, scan fleet repo (P1 "own-repo Sonar scan via Tirion" doubles the story) |
| Omega (agent framework) | 25 | **21** | B+ | `@future-agi/omega*` 1.9.0 in the fleet; 5-role workflow (defineWorkflow), `workflowLoopEdge` maxPasses 3, per-superstep and per-mutant checkpoints, durable nightly schedule with dedupe, crash-resume proven with SIGKILL mid-probe and mid-author, admission gates, morning report rebuilt from durable state. Loses: no multi-hour run through the Omega schedule; the one allowed Sonar fix round not wired; coverage delta from Sonar measures not computed. | +4: run the real 6 h shift from the Omega schedule; wire the fix round; add coverage delta |
| How they work together | 20 | **16** | B | One pipeline: queue → pre-screen (83 zero-site units parked) → Tirion author → baseline → mutants → probe → SonarQube gate → GitHub PR → merge; merge re-checks proof and gate; gate failure simulation parks the unit; worktree reverts edits outside `test/` + `.proofwright/`; branch built on `main` (PR mergeable); reports what merged / bounced / needs-human. Loses: the cloud path (real PR + real Sonar gate) is the one link never demonstrated live. | +4: one cloud-gated unit end-to-end with a real PR and real SonarQube check |
| Would a real team leave it running? | 20 | **11** | D+ | Design evidence: bounded 00:30–07:00 IST window, nightly schedule, per-mutant checkpoints, crash-resume, honest park-not-reject semantics, pre-screen, allowlisted env for target tests, tokens via `GIT_ASKPASS` never argv/logs, redaction, id/path guards, independent audit fixes, standalone-clone tests, kill switch between units. Missing evidence: **no real unattended 6 h run**, **no public repo**, no real Sonar project, testbed is our 147-module sample repo (not an OSS fork), `LocalSandbox` not shell-confined (accepted), no cloud credentials. | +9: push both repos public, create Sonar projects, run the 6 h shift with a real `kill -9` at ~hour 2 and resume; consider OSS fork (P2) |
| Demo video (≤ 3 min, includes pull-the-plug) | 10 | **0** | F | Not recorded. Script exists in the story (live run 33.6 s, mutant kill, crash-resume, morning report) but no video file. | +10: 3-min screen recording: problem → live unit → inject mutant → kill → PR → crash-resume → morning report |
| **Total** | **100** | **65** | **D+ / C−** | Strong engineering, incomplete proof-of-submission | **+35 available**; closing P0 items 1–4 plausibly lands **90–95** |

### Grade summary

- **Product & engineering**: A (≈96 %) — runs, tested, documented, audited, crash-proven, site validated.
- **Integration with the sponsor stack as actually connected**: C (Tirion live yes; SonarQube real no; Omega schedule untested at length).
- **Submission readiness**: F (25 %) — the four P0 items decide the score.
- **Rubric estimate today: 65 / 100 — D+.** With P0 closed: **90–95 / 100 (A / A−)** is realistic; nothing in the code is blocking it.

## 3. What moves the grade (ordered, with the clock)

Now ~15:15 UTC 22 Dec → **21 h to the 6 h-run start (12:29 UTC 23 Dec)**, **27 h to submission (18:29 UTC 23 Dec)**.

1. **Credentials + cloud smoke** (≈1–2 h): GitHub token + repo, `GITHUB_TOKEN/GITHUB_REPO`, Sonar token/project, `PROOFWRIGHT_GATE=cloud`; run one unit; verify PR is built on `main` and mergeable, SonarQube PR gate polled, squash merge confirmed. → rubric +8 to +12; cloud grade D → B.
2. **SonarQube projects for fleet + testbed** (≈30 min): gate clean on `main`; optional own-repo scan via Tirion (P1) strengthens criterion 1.
3. **Push both repos public** (≈15 min) and **start the 6 h unattended run by 12:29 UTC** with a real `kill -9` around hour 2 and resume; keep the log + morning report. → +9 to +14; submission pack 25 → 70+.
4. **Demo video ≤ 3 min** (≈1–2 h): live unit with mutant kill, gate pass, crash-resume clip, morning report. → +10.
5. **Feedback form + X/LinkedIn post** (≈20 min): the last submission-pack items.
6. P1 polish if time: wire one Sonar fix round, coverage delta in the report; P2: swap testbed for an OSS fork.

## 4. Evidence index

- `fleet/` — 10 test files, 109 tests; `docs/` PRD, SECURITY, verification, audit, REA, Hermes teardown, prompts.
- `fleet/site/` — Astro site: 16 pages, `dist/` 1.4 MB; 77 static checks, 72 browser checks, Mosaic visual 16/16 gates on every route, audit/critique 100, score 8.7 ship (home, bench, receipts, docs article).
- `VERIFICATION.md` — weighted matrix, 71 %; P0/P1/P2 gap list; reproduce commands.
- `audit-independent.md` — adversarial audit (1 blocker + 6 findings, all resolved).
- `rea/` — REA evidence bundles for both Hermes clients, reference captures of the five latest redesigns (`rea/ref2/`), site art generators.
