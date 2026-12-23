---
title: "Independent audit"
kicker: "Review"
description: "An adversarial audit of the fleet and testbed: one blocker plus six findings, each mapped to its resolution."
order: 6
---
## Proofwright — Independent Security & Completeness Audit

> **Historical snapshot (21 Dec 2026, before cloud credentials, the two shift epochs and the final
> fix pass).** The findings below were real for the code as audited and were resolved; the final
> state, measured after the runs, is in `verification-report.md` and `docs/real-data.json`.

| | |
|---|---|
| **Auditor** | Independent reviewer (adversarial pass, read-only on the repos) |
| **Date** | 21 Dec 2026, 13:05 UTC |
| **Fleet repo** | `/opt/data/night-proof/fleet` — audited `HEAD 39317a7` (source tree identical to `2d34a1c`; `39317a7` is docs-only) |
| **Target** | `/opt/data/night-proof/target-testbed` — `c0dfaf8` (clean, 163 tests pass) |
| **Docs** | `PRD.md`, `DESIGN.md`, `fleet/docs/SECURITY.md`, `fleet/docs/design.md`, `fleet/docs/verification-report.md` |
| **Method** | Full read of `src/**`, `scripts/**`, tests, docs; executed the reproduction suite in fixture/local mode; adversarial edge-case runs (restart, empty queue, missing coverage, bad config, path traversal, orphan-history simulation, zero-mutable-site census). No live Tirion/Omega-model/Sonar/GitHub calls. |
| **Repo churn note** | The repo was being edited during the audit: `2d34a1c` landed at 12:47 UTC and `39317a7` at 12:51 UTC. Findings were re-checked against `39317a7`; only docs changed between the two. Earlier "uncommitted hardening" (security.ts, SECURITY.md, safety tests) is now committed. |

---

## Verdict

**Local mode is real and it works. Cloud mode — the mode the hackathon requires — has a blocking defect that no test covers, and the submission pack is not yet valid.**

- Local product: typecheck clean, 38/38 tests, crash rehearsal `CRASH-RESUME OK`, 367-unit queue, fixture shift merges and parks correctly, morning report is written. The proof gate (baseline green + ≥1 valid mutant + all valid killed) is enforced in code, not just in prose. This is a credible core.
- **Blocker (technical):** the Author's per-unit worktree is a fresh `git init` (`.git` excluded from the copy), so the pushed `proofwright/&lt;unitId&gt;` branch is an **orphan history with no common ancestor with `main`**. Verified locally: `git merge-base main proofwright/&lt;unit&gt;` fails and the branch root is the synthetic `proofwright: worktree base` commit. GitHub cannot build a one-test PR from unrelated histories (422 / "no commits between"); if it did, the PR would propose replacing `main` with the snapshot. Every cloud-mode unit would fail at PR creation. This was never exercised because the push test uses a fresh local bare repo, which accepts orphan branches.
- **Submission blockers (known, still open):** no ≥6 h run (longest recorded shift 5.3 min), no SonarQube project/gate on `main`, no public remote (no `git remote`), no demo video, no feedback form.
- Security posture is better than typical hackathon code (no secrets in tracked files, key not in Tirion argv, PAT redacted from git output, unit ids charset-checked, lease-protected push, atomic state, bounded loops). The gaps are specific and fixable: untracked files are not reverted by the "diff guard", `.env` is neither ignored nor loaded, the PAT is still in `git` argv, `--epoch` is a path-traversal vector, and vitest runs with the fleet's full environment (tokens included) while executing LLM-written code.
- Several docs overclaim: README promises a Sonar "fix round" that does not exist; SECURITY.md says every role prompt treats repo content as data (only the Tirion prompt does); the sample morning report and README disagree; PRD's "session skip path tested by crash rehearsal" is not true (the rehearsal runs in fixture mode and never touches the supervisor).

**Recommended go/no-go:** do not flip `PROOFWRIGHT_GATE=cloud` until `S0-1` is fixed and a one-unit cloud smoke test passes (PR created, Sonar gate polled, squash merge confirmed). The 6-hour run must start by **23 Dec 12:29 UTC**.

---

## 1. Findings

### S0 — Blockers

| ID | Finding | Evidence | Fix |
|---|---|---|---|
| **S0-1** | **Cloud-mode PR branch has no history with `main`.** `ensureWorktree` copies the target without `.git` (`WORKTREE_SKIP`), then `ensureGitWorktree` does `git init` + `git add -A` + root commit "proofwright: worktree base"; `pushBranch` pushes that orphan branch. GitHub cannot compute a PR diff (no common ancestor). Every cloud unit fails at `createPR`; if a PR were forced, it would replace `main` with the snapshot. | `src/tools.ts:60,157-168`; `src/gates/git.ts:42-53,84-95`. Repro: `merge-base main proofwright/np-src-pricing-shipping-L6-L11` → exit non-zero; branch root `6d1f8f0` has no parent, `main` root is `e546b48`. | Build the worktree from the target's real history: `git clone`/`git fetch` `origin` then `checkout -B proofwright/&lt;unit&gt;` at `origin/&lt;base&gt;`, or copy `.git` and reset. Ensure base commit equals `main` so the PR diff is only `test/`. Add a test asserting `merge-base` is non-empty and that `git diff main...HEAD --name-only` is test-only. |
| **S0-2** | **No ≥6 h unattended run log** (mandatory rule). Longest recorded shift: 5.3 min (4 units, `runs-live-2/shifts/live-shift-1.json`). The sample report says `0 h 00 m unattended`. | `docs/verification-report.md:65`; `runs-live-2`. | Start the real run by 23 Dec 12:29 UTC with `shift --hold --mode live`, planned `kill -9` at ~h2 and resume; keep `runs/` as evidence. |
| **S0-3** | **SonarQube gate on `main` does not exist.** No Sonar project/key configured; fleet repo never scanned; `PROOFWRIGHT_GATE=cloud` never executed live. Auto-detection silently falls back to `local` when the 4 env vars are absent — a run can look successful while the Sonar gate is a stand-in. | `src/config.ts:47-52`; `docs/verification-report.md:63`; `src/tools.ts:646-651` labels local as "simulated OK". | Create SonarQube Cloud projects for fleet and target, scan both, set gate on `main`, export `SONAR_TOKEN`/`SONAR_PROJECT_KEY`/`SONAR_HOST_URL` + `GITHUB_TOKEN`/`GITHUB_REPO`, smoke one unit in cloud mode, and assert `gate.mode === "cloud"` in the report/artifact. |
| **S0-4** | **Repos are not public.** `git remote -v` is empty for fleet and target; the public-repo rule (license + README + public) is unmet. LICENSE (MIT) and README exist. | `git remote -v` → none; `LICENSE:1`; `README.md:1`. | Push both repos (public); pin the target commit SHA in the fleet README (see S2-11). |
| **S0-5** | **No demo video (≤3 min incl. pull-the-plug) and no feedback form.** Crash rehearsal exists and runs in ~30 s in fixture mode, so the beat is filmable. | `docs/verification-report.md:66-67`; `scripts/crash-test.ts`. | Record the storyboard in `DESIGN.md §5`; submit the feedback form. |

### S1 — High

None beyond S0-1. The security issues below are S2 because the project's own testbed is trusted; the env-exposure chain (S2-1) becomes **S1 for any third-party target**.

### S2 — Medium

| ID | Finding | Evidence | Fix |
|---|---|---|---|
| **S2-1** | **Vitest runs LLM-written tests with the fleet's full environment** (`GITHUB_TOKEN`, `SONAR_TOKEN`, `PROOFWRIGHT_LLM_KEY`, …). Tirion is given `allow-and-record`. A repo-borne prompt injection can become a test that reads `process.env` and fetches it out during the baseline run — before any gate. SECURITY.md acknowledges env inheritance but not the injection chain. | `src/core/runner.ts:198-203` (`env: { ...process.env, ... }`); `src/workers/tirion-entry.ts:172`; `docs/SECURITY.md:40-41,64-66`. | Scrub the test-runner env to an allowlist (PATH, HOME, TMPDIR, CI, NO_COLOR, NODE_OPTIONS) and delete token vars explicitly; do not keep cloud tokens in the process that executes target code (read them from a file per API client, or run tests under a separate user). |
| **S2-2** | **Diff guard does not revert untracked files outside `test/`.** `git checkout -- &lt;path&gt;` fails with "pathspec did not match" for new files; the pass throws (unit → needs-human) but the file stays in the worktree and is copied into every mutant run. "Anything else is reverted" is false for new files. | `src/tools.ts:365-369`; demo: `git checkout -- evil.ts` → `error: pathspec 'evil.ts' did not match…`, file survives. `docs/SECURITY.md:30-31`, `playbook/PROOFWRIGHT.md:13`. | For each illegal path: `git checkout -- <p>` for tracked, `git clean -fd -- <p>` (or remove path directly after `safeJoin`) for untracked; then re-run `changedPaths` and fail if anything remains. |
| **S2-3** | **GitHub PAT is in `git` argv** for `ls-remote` and `push` (`https://x-access-token:&lt;token&gt;@github.com/…`), visible in `ps`/`/proc/&lt;pid&gt;/cmdline`. SECURITY only claims the LLM key is not in argv and that token URLs are not remotes. | `src/gates/git.ts:85-94`; `src/tools.ts:398`. | Use `GIT_ASKPASS` (temp script reading env) or a credential helper fed via env; keep the URL token-free. |
| **S2-4** | **`--epoch` is not validated → path traversal.** `shiftFile`/report use `${epochId}` directly; `--epoch ../../np-epoch-escape` wrote the morning report outside `--root`. | `src/shift.ts:50-52,151`; `src/cli.ts:91`. Repro below. | Validate epoch with the same conservative charset as unit ids (`src/safety.ts`) and `safeJoin` under `runsRoot()`; reject otherwise. |
| **S2-5** | **`.env` is neither gitignored nor loaded.** `.env.example` says "Copy to .env and fill in; never commit real values", but `.gitignore` has no `.env` and no dotenv/`--env-file` loader exists. Following the instruction risks committing tokens and silently does nothing. | `.gitignore:1-8`; `.env.example:1-2`; `grep dotenv|env-file` → none. | Add `.env` to `.gitignore`; either load it (`node --env-file=.env`) or change the template to `export` instructions. |
| **S2-6** | **`merge_pr` does not check proof or gate itself.** Only the workflow edge blocks it; a direct tool call (or any future graph edit) merges an unproven unit, and the local path writes `pr.json` and marks `merged`. | `src/tools.ts:657-706` (no assertion); graph guard `src/workflow.ts:120-124`. | At the top of `merge_pr`: require `rec.probe?.verdict === "proven"`, `rec.gate?.status === "OK"`, ≥1 valid killed mutant; throw otherwise. |
| **S2-7** | **Morning report miscounts after a crash/restart.** After killing a shift between units and resuming the same epoch, the report header said `1 units attempted · 1 PRs merged` while the same report listed `Merged: #101 … · #102 …` and `proven by mutant kill 2`. Skipped terminal units are not counted into `summary.merged/rejected/needsHuman`. | `src/shift.ts:198-204,228-230`; `src/shift.ts:84-99,113-121`. Repro below. | Compute headline counts from `records`/`state` (or add skipped terminal units to the counters); add a restart-report test. |
| **S2-8** | **83 of 367 queued units (22.6 %) have zero mutable sites** and are guaranteed `unverifiable` → `needs-human`, each after spending an Author pass. Provable ceiling is 284/367; the 6 h sizing claim counts all 367. | Audit census (method in §6): 367 units / 147 files, `zeroSites=83`; `src/tools.ts:219-225,554`, `src/tools.ts:724-726`. | Pre-screen the queue with the mutator (`planSites`-equivalent) and drop/tag `unverifiable` units before Author; report the expected provable yield. |
| **S2-9** | **Numeric config is unvalidated.** `--window-minutes abc` → `windowMs=NaN` → `deadline=NaN`; `Date.now() > deadline` is always false, so the window never closes and the shift will run the entire queue. `--max-units abc` disables the cap; `PROOFWRIGHT_GATE_POLL_MS=abc` yields a 0 ms poll loop. | `src/cli.ts:92-98`; `src/shift.ts:171,205`; repro log `window open, NaN ms`. | Parse with a helper that rejects non-finite/non-positive values (fail fast). |
| **S2-10** | **Sonar auth/permission errors poll for the full timeout.** `gate_check` catches every error inside the poll loop, so a wrong `SONAR_TOKEN` (401/403) waits 300 s per proven unit before parking — a 6.5 h run capped at ~72 units if the token is misconfigured. | `src/tools.ts:615-627`. | Break on `SonarHttpError` status 401/403/404 (config error) and surface immediately; only retry transport/5xx/NONE. |
| **S2-11** | **Fleet repo is not self-contained.** Tests and default target require a sibling `../target-testbed`; a standalone checkout fails 8/38 tests (3 files) and `shift` has no coverage file because `target-testbed/coverage/` is gitignored (README quickstart never says `npm run coverage`). README calls it "the bundled sample testbed". | Repro `np-head` (git archive) → `8 failed | 30 passed`; `tests/prove.test.ts:10`, `tests/runner.test.ts:10`; `src/config.ts:41-42`; `README.md:60`. | Publish both repos with a pinned SHA or make the testbed a fixture/submodule; skip real-testbed tests when the sibling is absent; document `npm install && npm run coverage` in the target. |
| **S2-12** | **Two of the five agent roles have no effect.** `adversary` and `gatekeeper` agent turns are executed and checkpointed, but their outputs are referenced nowhere; proof and gate decisions are made by deterministic tools. A judge asking "fleet or script with five names?" will find this. | `src/workflow.ts:61-72`; grep for `nodes.adversary`/`nodes.gatekeeper` → none; only scout/author/reporter outputs feed later steps (`:55,58,84`). | Feed their content into `gate_check`/report (or make their verdict binding), or describe them honestly as advisory reviewers; at minimum record their output in the unit record. |
| **S2-13** | **README claims a Sonar fix round that is not implemented.** README says gate failures "fetch PR issues and route them to a fix round" and "one fix round". Actual: fetch issues → gate FAILED → `reject_unit` → `needs-human`. PRD §14 admits it is open; the playbook repeats it. | `README.md:89,118`; `src/tools.ts:628-640,721-723`; `playbook/PROOFWRIGHT.md:20`. | Change README/playbook to "parks as needs-human with the failing conditions", or wire the fix round before the run. |
| **S2-14** | **No in-repo tests for the credential and cloud paths.** `npm test` covers core + safety + git helpers only. No repo tests for `gates/sonar.ts`, `gates/github.ts`, `gates/http.ts`, `workers/tirion.ts`, `tools.ts`, `shift.ts`, `schedule.ts`, `workflow.ts`, `roles.ts`. The 108 gate tests and 31 core tests exist only in `/opt/data/night-proof/lab` (both pass), and `lab/tirion-spike` is a script that vitest rejects ("No test suite found"). A judge cannot verify FR-7/8/12 from the repo. | `tests/` (6 files, 38 tests); lab run: 108 passed / 31 passed; `lab/tirion-spike/tirionWorker.test.ts` → 0 tests. | Port `lab/gates/tests` into `fleet/tests/gates.*.test.ts`, add a `tools`/`shift` integration test, and a push-history test (S0-1). |

### S3 — Low / accuracy

| ID | Finding | Evidence | Fix |
|---|---|---|---|
| S3-1 | SECURITY.md: "Every role prompt states that repository content is data, not instructions". Only the Tirion prompt and `docs/prompts/gatekeeper.md` have it; runtime role prompts and the playbook do not. Exposure is low (role agents have no repo-reading tools). | `docs/SECURITY.md:21-22`; `src/workers/tirion-entry.ts:104`; `src/roles.ts:13-43`; `playbook/PROOFWRIGHT.md`. | Add the rule to `ROLE_CORE`/playbook or correct the doc. |
| S3-2 | Playbook says a unit unproven after 3 passes becomes `rejected` (vacuous); actual and documented behavior (DESIGN §10) is `needs-human`. Every role sees the stale rule. | `playbook/PROOFWRIGHT.md:18` vs `src/tools.ts:710-741`. | Update playbook. |
| S3-3 | Kill switch is checked only between units, so latency can reach a full unit (author 420 s ×3 passes + mutants ≈ 30 min worst case); `run` ignores it entirely. SECURITY says "between units" so the claim is accurate; the demo risk is a slow stop. | `src/shift.ts:210,243-251`; `src/cli.ts:47-83`. | Check inside author/probe loops (or abort signal) and document the latency. |
| S3-4 | The scheduled path never enables `hold`, so an automated night can close when the queue drains; the 6 h safety net is only on the manual CLI `--hold`. Live pace (≈80 s/unit) makes drain unlikely before 6.5 h, but it is not wired. | `src/shift.ts:289-291`; `README.md:145`. | Pass `hold: true` in `open_shift_window`. |
| S3-5 | Report wording: "proven by mutant kill" counts `merged` units (a gate-failed unit with 3/3 killed prints `proven by mutant kill 0`); "What went wrong: (nothing rejected)" prints while a unit is parked unresolved; the checked-in sample report says `parked unresolved 0` with one needs-human. | `src/shift.ts:91-92,138-141`; repro gatefail report; `evidence/morning-report-sample.md:4-7`. | Count proven by `probe.verdict`; include needs-human in "what went wrong"; regenerate the sample with current code. |
| S3-6 | Evidence/claim drift: README describes the sample as "2 proven units + 1 vacuous unit rejected after three passes" but the report shows 1 needs-human / 0 rejected; PRD FR-3 says the session-skip path is "tested by crash rehearsal" but rehearsal scenario B is fixture mode and never touches `SubagentSupervisor`; DESIGN says the 4-unit live shift parked a unit "after a bounce" — `runs-live-2` failed with `tirion touched files outside tests/: est/…` (a path-parsing bug since fixed; the 3-pass park is `runs-live-5`). | `README.md:136`; `docs/PRD.md` FR-3; `DESIGN.md:141`; `runs-live-2` checkpoint error; `evidence/morning-report-sample.md`. | Correct the claims or re-run the evidence after the fix. |
| S3-7 | `model.ts` ignores `PROOFWRIGHT_AUTH_JSON` (hardcodes `/opt/data/auth.json`); only `tirion-entry` honours it, while README documents it fleet-wide. | `src/model.ts:9,24-36`; `README.md:82`. | Read the env var in `model.ts`. |
| S3-8 | `shift --crash-at` is silently ignored (the flag is parsed but only `run` passes `crashAt`). CLI usage lists `--crash-at` on `run` only, but a judge may try it on `shift`. | `src/cli.ts:65,100-107`. | Pass it through or reject unknown flags. |
| S3-9 | Target testbed README is stale: says 25 modules (now 147 per `git log`/queue) and points at `../lab/nightproof-core/fixtures/coverage-final.json`. | `target-testbed/README.md`; `target-testbed` git log `c0dfaf8`. | Update module count and fixture path. |
| S3-10 | Test seams `PROOFWRIGHT_FIXTURE_DELAY_MS` and `PROOFWRIGHT_SIMULATE_GATE_FAIL` are undocumented; verification-report claims "12 names, all documented in .env.example". The simulate-fail switch is fail-closed (cannot fake a pass), so risk is low. | `src/tools.ts:274,642`; `docs/verification-report.md:37`; `.env.example`. | Document them under a "test seams" heading. |
| S3-11 | Local merge artifact `join(runsRoot(), unitId, "pr.json")` has no `safeJoin`/`assertSafeUnitId`; unitId is queue-derived today, so not reachable from the CLI, but inconsistent with the stated confinement. | `src/tools.ts:699`; `src/store.ts:68-76` (creates records for any id). | `assertSafeUnitId(unitId)` + `safeJoin` at tool entry points. |
| S3-12 | `changedPaths` still mis-parses quoted paths (spaces/non-ASCII): git quotes them, `slice(3)` leaves quotes → treated as illegal. Unit ids cannot contain spaces, so this only bites test helpers with spaces. | `src/gates/git.ts:57-68`; current test covers deleted paths only. | Use `git status --porcelain=v1 -z` and parse NUL records. |

---

## 2. Key reproductions (actual output excerpts)

**S0-1 — pushed branch is an orphan (simulated against a bare clone of the real testbed, using the real `ensureGitWorktree`/`commitPaths`/`pushBranch`):**

```
ensureGitWorktree ok: true
push ok: true   * [new branch] HEAD -> proofwright/np-src-pricing-shipping-L6-L11
remote branches: main, proofwright/np-src-pricing-shipping-L6-L11
merge-base main..branch: {"ok":false,"out":""}
commits main..branch: 2
branch root: 6d1f8f0…  (no parent)  proofwright: worktree base
main root:   e546b48…  Expand sample testbed to 147 modules…
```

**S2-4 — epoch traversal (report written outside `--root`):**

```
$ node src/cli.ts shift np-nonexistent --mode scripted --epoch ../../np-epoch-escape --root …/np-epoch
[nf] shift ../../np-epoch-escape: complete — attempted 0 …
[nf] morning report: /opt/data/cache/scratch/np-epoch-escape.md
```

**S2-7 — report after SIGKILL mid-shift + resume (same epoch):**

```
run 1 (killed at 40 s): state → U1 merged (3/3), U2 authoring
run 2: [nf] shift resume-test3: complete — attempted 1, merged 1, …, skipped 1
report:
  Shift … 1 units attempted · 1 PRs merged · 0 needs-human · 0 rejected
  Tests written 2 · proven by mutant kill 2 …
  Merged: #101 np-src-pricing-shipping-L6-L11 · #102 np-src-pricing-discount-L19-L22
```

**S2-9 — NaN window:**

```
$ node src/cli.ts shift np-nonexistent --mode scripted --window-minutes abc --hold --root …
[nf] shift nan-test: window open, NaN ms, queue []
```

**S2-2 — untracked file survives "revert":**

```
$ git checkout -- evil.ts
error: pathspec 'evil.ts' did not match any file(s) known to git
$ ls evil.ts      → evil.ts   (FILE SURVIVED)
```

**S2-8 — zero-mutable-site census over the real coverage (per-file `mutate(..., {includeOutsideRange:true})`, then count sites per unit line range — same filter as `planSites`):**

```
units=367 files=147 zeroSites=83
hist(0..6+= {"0":83,"1":92,"2":44,"3":93,"4":20,"5":18,"6":17})
examples: np-src-formatters-phone-L8-L12 (also asserted unverifiable in tests), np-src-math-factorial-L11-L11, np-src-collections-groupby-L32-L32 …
```

**S2-11 — standalone checkout of `HEAD` (`git archive`), sibling testbed absent:**

```
Test Files  3 failed | 3 passed (6)
Tests       8 failed | 30 passed (38)
```

---

## 3. SECURITY.md claimed controls — verified?

| Claim | Verdict | Evidence |
|---|---|---|
| Unit-id charset + `safeJoin` confinement | **PASS** | `src/safety.ts:4-26`; 3 tests pass; used in `buildQueue`, `testFileFor`, `planSites`, mutant copy. |
| "Every role prompt states repo content is data, not instructions" | **FAIL (claim)** | Only `tirion-entry.ts:104` and `docs/prompts/gatekeeper.md:10`; runtime `roles.ts`/playbook lack it. Low exposure. |
| Author scope: non-`test/` changes reverted and pass fails | **PARTIAL** | Tracked paths reverted (`tools.ts:367`); untracked files survive (S2-2). |
| Never pushes to `main`; lease-protected push | **PASS (lease) / FAIL (cloud outcome)** | `branchName` forces `proofwright/…`; `--force-with-lease=&lt;ref&gt;:&lt;sha&gt;`; local bare-repo test passes. But branch is orphan (S0-1). |
| Merge only after proof + Sonar `OK` | **PASS (graph) / PARTIAL (tool)** | `workflow.ts:114-124`; `gate_check` checks proof (`tools.ts:594-599`). `merge_pr` has no self-check (S2-6). |
| Secrets: env-only; Tirion key not in argv; settings file has no key | **PASS (LLM key)** | `tirion-entry.ts:61-76,160-171`; lab test; `config/tirion-settings.template.toml` has no key. |
| "Secrets stay out of files and argv" (general) | **PARTIAL** | PAT in `git` argv (S2-3); `.env` not ignored (S2-5). |
| Token URLs redacted from every git output | **PASS** | `git.ts:21-23`, unit test; error paths use `pushed.stderr` already redacted. |
| Hard caps: 3 passes, 3 mutants, 60 s test, author timeout, bounded gate poll | **PASS** | `workflow.ts:38`; `tools.ts:45-46`; `config.ts:64-66`; `tools.ts:615-627`. Gate poll bound but auth-slow (S2-10). |
| Kill switch | **PASS (between units)** | `shift.ts:210`; verified with `KILL_SWITCH` present → `kill-switch`, attempted 0. Latency unbounded within a unit (S3-3). |
| `npm audit` clean | **PASS** | `npm audit` and `--omit=dev`: 0 vulnerabilities. |
| Tracked-file secret scan clean | **PASS** | `git grep` for `ghp_/github_pat_/AKIA/sk-/xox/PRIVATE KEY/AIza` → only the scan regexes in `docs/verification-report.md`. No literals. |
| Repo hygiene: runs/node_modules/coverage/.proofwright ignored | **PASS (with `.env` gap)** | `.gitignore:1-8`; `.env` missing (S2-5). |
| Atomic state, append-only JSONL, checkpoints | **PASS** | `store.ts:40-45,95-106`; `workflow.ts:133-165`; crash rehearsal. |

---

## 4. Functional requirements (PRD §7)

| ID | Status | Evidence |
|---|---|---|
| FR-1 coverage → ranked queue; LCOV fallback; ids validated | **Verified** | `coverage.ts:184-255`; `tools.ts:63-88`; 367 units; 9 coverage tests. |
| FR-2 5-role Omega workflow, branch/loop/fallback, cap 3 | **Verified (caveat S2-12)** | `workflow.ts:46-130`; `MAX_AUTHOR_PASSES:38`; live evidence `runs-live-2` 4 steps. Two role outputs unused. |
| FR-3 Tirion headless under supervisor, attempt-scoped files, session reuse | **Verified (session-skip untested)** | `tools.ts:237-385`; `evidence/live-run-1/state.json` (33 609 ms, 9 tests, session `sess_8c22166a…`). Session-skip branch `tools.ts:303-316` has no test; PRD's "tested by crash rehearsal" is false (S3-6). |
| FR-4 ts-morph ROR/LCR/BOL ≤3, copy-mutate, Vitest per mutant, invalid excluded | **Verified** | `mutator.ts:238-340`; `tools.ts:45,219-225,432-580`; 9 mutator tests; live 3/3 and 0/3. |
| FR-5 proof gate (baseline, ≥1 valid, all killed, unverifiable) | **Verified** | `tools.ts:554,594-599`; `prove.ts:212`; 5 prove tests; audit shift. |
| FR-6 bounce ≤3 then `needs-human` | **Verified** | `workflow.ts:103-113`; `tools.ts:710-741`; `runs-live-5` (3 passes → needs-human), audit shift `discount-L15`. |
| FR-7 Sonar gate (cloud) / stand-in (local); fail → needs-human | **Partial** | Local + simulated failure verified (audit `gatefail` → needs-human with issues). Cloud code `tools.ts:604-640` + `sonar.ts`, mocked tests only in `lab/gates` (not in repo); never live; auth-slow (S2-10). |
| FR-8 idempotent merge | **Partial** | Local merge verified; `github.ts:816-1010` re-reads PR and treats 405/already-merged as success, mocked tests only; cloud unreachable end-to-end (S0-1). |
| FR-9 atomic state, per-superstep checkpoints, per-mutant results, JSONL | **Verified** | `store.ts`; `workflow.ts:133`; `tools.ts:539`; `CRASH-RESUME OK`. |
| FR-10 shift loop, terminal skip, kill switch, hold, report | **Verified (report bug S2-7)** | `shift.ts:161-272`; audit runs; restart report miscounts. Hold path exercised only by code (headless). |
| FR-11 Omega durable nightly schedule, dedupe, worker drain | **Verified** | `schedule.ts:77-131`; audit: `plan #1 queued=1 alreadyQueued=0`, `plan #2 queued=0 alreadyQueued=1`, one durable run succeeded. No hold (S3-4). |
| FR-12 per-unit branch, lease push, one PR per unit | **Partial** | `git.ts:84-95` + `tests/git.test.ts` vs bare repo; `ensurePullRequest` idempotent via state + 422 lookup. Cloud PR cannot be created due to orphan history (S0-1). |
| FR-13 CLI run/resume/shift/schedule/inspect + crash script | **Verified** | All executed; `scripts/crash-test.ts`. (`shift --crash-at` ignored, S3-8.) |
| FR-14 fixture author mode | **Verified** | `tools.ts:266-286`; fixture shift, crash test, gatefail run. |

---

## 5. Hackathon mandatory rules

| Rule | Status | Evidence |
|---|---|---|
| Public repo with license + README | **Missing** | Both repos local only (`git remote -v` empty); MIT `LICENSE`, README present. |
| Built during hackathon (Dec 17–23) | **Verified** | Fleet commits 21 Dec 11:46–12:51 UTC; target commits 21 Dec. All within window. |
| SonarQube gate on `main` | **Missing** | No project/key; fleet never scanned; cloud mode never live (S0-3). |
| Uses both tools (Tirion + Omega) | **Verified (local)** | `evidence/live-run-1` real Tirion session 33.6 s → 9 tests; Omega workflow checkpoints/events in `runs-live-2`; roles in `roles.ts`. |
| ≥6 h unattended log | **Missing** | Longest shift 5.3 min (4 units); no 6 h JSONL. |
| ≤3 min demo incl. pull-the-plug | **Partial** | Rehearsal works (`CRASH-RESUME OK`, ~30 s) and storyboard exists; no recording. |
| Feedback form | **Missing** | None. |
| No faked logs / staged demos | **Verified (with labelling)** | Fixture runs are labelled (`author.fixture`, `mode: local` in `pr.json`, report `status`); live evidence has real session ids/durations; Sonar is explicitly "simulated OK" in local mode. The README's fix-round claim is a doc overclaim (S2-13), not a fake log. |

---

## 6. Commands reproduced (this audit)

```bash
cd /opt/data/night-proof/fleet
npx tsc -p tsconfig.json                  # exit 0
npm test                                  # 6 files, 38 tests passed
node scripts/probe-queue.ts               # units: 367
node scripts/crash-test.ts                # CRASH-RESUME OK (scenarios A + B), exit 0, ~30 s
npm audit; npm audit --omit=dev           # found 0 vulnerabilities (both)
git grep -nEI "ghp_|gho_|github_pat_|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|xox[baprs]-|-----BEGIN .*PRIVATE KEY|AIza[0-9A-Za-z_-]{35}"  # only self-referential doc lines
PROOFWRIGHT_AUTHOR_MODE=fixture PROOFWRIGHT_GATE=local \
  node src/cli.ts shift np-src-pricing-shipping-L6-L11 np-src-pricing-discount-L15-L15 \
  --mode scripted --window-minutes 2 --epoch audit-shift --root /opt/data/cache/scratch/np-audit-runs
#   → 21.2 s: attempted 2, merged 1 (shipping, 3/3), needs-human 1 (discount-L15, 0/3 after 3 passes)
#   → report: /opt/data/cache/scratch/np-audit-runs/reports/audit-shift.md
node src/cli.ts schedule --now 2026-12-21T19:00:00Z --mode scripted --root … --window-ms 1
#   → plan #1 queued=1 alreadyQueued=0; plan #2 queued=0 alreadyQueued=1; worker run succeeded
PROOFWRIGHT_SIMULATE_GATE_FAIL=np-src-pricing-shipping-L6-L11 … shift …      # gate failed → needs-human, report written
touch &lt;root&gt;/KILL_SWITCH && … shift …                                       # kill-switch, attempted 0
PROOFWRIGHT_COVERAGE=/nonexistent/cov.json … shift … (root with queue.json) # falls back to snapshot
PROOFWRIGHT_COVERAGE=/nonexistent/cov.json … shift … (fresh root)           # throws "coverage file not found" + stack trace
cd ../target-testbed && npm test && npm run typecheck && git status --short # 17 files / 163 tests, clean
cd ../lab/gates && npx vitest run                                           # 4 files / 108 tests passed
cd ../lab/nightproof-core && npx vitest run                                 # 4 files / 31 tests passed
cd ../lab/tirion-spike && npx vitest run                                    # 1 file failed: "No test suite found"
```

Standalone check (`git archive HEAD` into a temp dir, sibling target absent): `8 failed | 30 passed (38)`.
Zero-site census script: `/opt/data/cache/scratch/count-sites.ts` (`units=367 files=147 zeroSites=83`).
Cloud-history simulation: `/opt/data/cache/scratch/cloud-hist.ts`.

*Artifacts written by this audit live under `/opt/data/cache/scratch/` (audit roots `np-*`) and this report; the repos were not modified. The crash rehearsal wrote its normal gitignored `runs/crash-test-a|b` outputs.*

---

## 7. Not verifiable without credentials

- **SonarQube PR gate** against the real API: gate poll → OK, PR issues fetch, condition parsing, auth/permission behavior (the 300 s poll on 401 in S2-10 is inferred from code, not observed live).
- **GitHub PR create / Sonar re-read / squash merge** live; the S0-1 consequence (422 on unrelated histories) is inferred from local git (`merge-base` empty), not a live API call.
- **PAT-authenticated push** and its redaction in real error output.
- **Tirion live** runs (live-run evidence is from recorded artifacts; not re-executed here as instructed).
- **Omega live model** role outputs and prompt-injection resistance of the live model.
- **The 6-hour run** behavior (queue pacing, hold heartbeats, window enforcement, cost) — only fixture-scale shifts were run.
- **SonarQube scan of the fleet repo itself** and its gate on `main`.

## 8. Suggested fix order

1. **S0-1** worktree history (blocker for cloud) + a `merge-base`/diff-names test; then one-unit cloud smoke test with real tokens.
2. **S2-6** gate assert in `merge_pr`; **S2-4** epoch validation; **S2-2** untracked-file clean; **S2-9** numeric validation.
3. **S2-1** env scrubbing for vitest; **S2-3** PAT via askpass; **S2-5** `.env` ignore + loader.
4. **S2-7** report counters after restart (this is the demo's closing artifact); **S2-8** pre-screen unprovable units; **S2-10** fail-fast Sonar auth.
5. **S2-11** self-contained repo/testbed; **S2-14** port lab gate tests; **S2-13/S3-6** correct README/PRD/evidence claims; **S2-12** make the two unused roles count.
6. Then the submission blockers: public repos, Sonar projects, the 6 h run (start by 23 Dec 12:29 UTC), video, feedback form.
