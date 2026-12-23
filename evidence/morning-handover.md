# Proofwright — morning handover (the 30-second version)

**Night Shift · 22–23 Dec 2026 · written 07:42 IST at window close**
Design page: `site/dist/morning-report/` · full reports: `runs-shift-1/reports/night-shift-1.md`,
`runs-shift-2/reports/night-shift-2.md`

**What your agents did while you slept**
6 h 40 m unattended (22:12 → 07:42 IST) + a 4 h `--parallel 4` epoch. **264 units proven and
merged** (PR #1 … #283, every merge after the SonarQube Cloud PR gate was OK), **1,757 tests written
by Tirion**, **646 of 754 injected mutants killed**, 0 invalid runs. Target `main` now passes
**1,920 tests in 281 files**, `tsc` clean, SonarQube main gate **OK** (Security A / Reliability A /
Maintainability A, coverage 93.3 %, was 53.4 %). Branch protection enforces the `test + sonar` check —
a probe merge was refused with HTTP 405 until CI went green.

**What needs you (~12 minutes) — 103 parked, 0 rejected**
- **17 weak tests** parked after 3 passes (e.g. `np-src-strings-words-L8-L15` — `mut-c27e842c48`
  `<=` → `<` line 12 survived; `np-src-formatters-accountmask-L3-L3`; `np-src-geometry-triangle-L12-L12`
  3/3 survived). Read the surviving mutant, decide weak test vs equivalent mutant — do not merge.
- **2 author sessions failed** after the 22:03 UTC endpoint regression → re-run
  `node src/cli.ts run <unitId> --mode live`.
- **1 SonarQube gate timeout** (`np-src-dates-dateclamp-L17-L22` first attempt) → re-run; the other
  timed-out units merged on retry.
- **83 pre-screened as no mutable site** → no action needed; honest tail of the queue.

**What went wrong (the honest part)**
- 22:03 UTC: the model endpoint began rejecting parallel tool-call blocks — 172 Tirion sessions
  ended HTTP 400; all parked, none merged. Fixed with a loopback proxy that interleaves each call
  with its own output (verified on PR #113) → shift 2 merged 161 more.
- A test imported with a `.ts` suffix and failed CI `tsc`; parked, fixed with an Author prompt rule.
- The first cloud PR gate 404'd for 720 s before the CI-based Sonar scan indexed the project; fixed.
- Cleanup PR #285 dropped Sonar `new_coverage` to 78.2 % (< 80 % gate); PR #286 added 12 edge-branch
  tests → 100 % new coverage, gate OK.
- One SonarQube upload error and one gate timeout — parked, merged on retry.

**One for the playbook**
A passing test is easy; a test that can't fail is the quiet risk. After three surviving mutants the
fleet parks the unit with the mutant beside it — never calls it rejected, never merges it.

**Verify it yourself**
```bash
grep "Needs you" runs-shift-1/reports/night-shift-1.md
node src/cli.ts inspect --root runs-shift-1
```
https://github.com/LangerSword/proofwright · https://sonarcloud.io/project/overview?id=langersword_proofwright-target
