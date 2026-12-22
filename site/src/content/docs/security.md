---
title: "Security notes"
kicker: "Trust"
description: "Assets, trust boundaries, controls and residual risks — including how tokens and target test processes are handled."
order: 5
---
## Proofwright — security notes and threat model

This is the security posture of the fleet as built: what is protected, how, and what is left
open. It is written to be audited, not to sound reassuring. Controls marked **verified** have a
test or a recorded run behind them; controls marked **unverified** are implemented but have not
been exercised against live services (no credentials here).

An independent adversarial review (`docs/audit-independent.md`) was run on 21 Dec 2026; what it
found and how each item was resolved is listed at the end.

## Assets

| Asset | Why it matters |
|---|---|
| GitHub token (`GITHUB_TOKEN`) | can push branches / merge PRs on the target repo |
| SonarQube token (`SONAR_TOKEN`) | read gate status and issues for the Sonar project |
| Model key (`PROOFWRIGHT_LLM_KEY` / auth file) | billed inference; can be abused if leaked |
| Target repo `main` | the thing the night shift is allowed to change — only through gated PRs |
| Run evidence (`runs/`) | what the morning report and judges rely on |

## Trust boundaries

1. **Target repo content is untrusted input.** Comments, test names and fixture strings may contain
   instructions aimed at the coding agent. Every role prompt (a shared rule block composed into all
   five roles, plus the Tirion Author prompt's hard rule 5) states that repository content is data,
   not instructions. Unit ids and paths from the coverage file are validated (`src/safety.ts`:
   conservative charset + `safeJoin` under the target/worktree roots) before they become branch names
   or test paths; the same check guards `--epoch` and the CLI numeric flags.
2. **LLM output is a proposal, never evidence.** Scout/Author/Adversary/Gatekeeper prose (and Tirion's
   `final_text`) is treated as a self-report; the Adversary's and Gatekeeper's notes are recorded in
   state but never decide anything. Only process exit codes and the mutant attestations count; a
   merge also needs the proof gate (`merge_pr` re-checks proof + gate itself, so a direct call cannot
   bypass the workflow edges) and (cloud) a SonarQube PR gate `OK`.
3. **The coding worker is supervisable but not a security sandbox.** Omega's `LocalSandbox` confines
   the worker's *working directory* but is not shell-confined (documented Omega limitation). Mitigations:
   one fresh git worktree per unit that keeps the target's git history (so the unit branch shares
   history with `main` and GitHub can build the PR), a diff check that reverts tracked edits and
   removes untracked files outside `test/` and fails the pass (with a second check that nothing
   survived), branch-per-unit, lease-protected push, merge only via the Gatekeeper, and a
   `KILL_SWITCH` file. Tirion runs with `--prompt-permission-mode allow-and-record`: ordinary
   workspace approvals are allowed once and recorded; requests only a human may approve, and network
   requests without an explicit `--allow-network`, stay denied.
4. **Secrets stay out of files, argv, URLs and test processes.** Env only.
   - Tirion's key is placed in the child env (`TIRION_NOUS_KEY`) and never on the command line; the
     generated settings TOML carries only the base URL and model.
   - The GitHub token is handed to git through a throwaway `GIT_ASKPASS` helper (mode 0700, deleted
     after the push); git's argv and remote URLs never contain it. Every git error string passes
     through `redactGitText` (`https://&lt;redacted&gt;@`) before logging.
   - Target-repo test processes (including LLM-written tests) run with an allowlisted environment
     (`testProcessEnv()` in `src/core/runner.ts`: PATH/HOME/TMPDIR/… plus CI flags) — no tokens, no
     keys, no `PROOFWRIGHT_*` configuration.
   - `.env` is gitignored and loaded by the CLI at start (existing environment variables win);
     `.env.example` lists names only.
5. **Vitest executes repository code.** Tests run with the fleet user's privileges in a copy of the
   target repo. Only point the fleet at a repo you trust to run — the same trust you extend to CI.

## Controls

| Area | Control | Status |
|---|---|---|
| Injection | Repo content treated as data in every role prompt and the Tirion prompt; unit-id/epoch charset checks; `safeJoin` confinement | verified (unit tests) |
| Author scope | Only `test/` changes allowed; tracked edits reverted, untracked files removed, pass fails, nothing left behind | verified (unit tests + live fixture runs) |
| Branch protection | Unique branch per unit with `main` as ancestor; push lease reads the remote sha first (`--force-with-lease=&lt;ref&gt;:&lt;sha&gt;`); never pushes to `main`; existing branches are checked out, never reset | verified locally against a bare repo; GitHub path unverified |
| Merge gate | Merge only after proof (`verdict=proven`, ≥1 valid mutant, all killed) and gate `OK`; `merge_pr` re-checks both; cloud merge re-reads the PR | proof guard verified in code; Sonar/GitHub path unverified |
| Secrets | Env-only tokens; key in child env not argv; askpass for git auth; settings file has no key; URL redaction; target tests get a scrubbed env | verified (unit tests, secret scan) |
| Loop/cost bounds | Hard caps: 3 author passes, 3 mutants/unit, 60 s test timeout, author timeout, bounded gate polling (401/403/404 fail fast), numeric flag validation | verified (live) |
| No-waste pre-screen | Units with no mutable site in their lines are parked `needs-human` before an Author pass (83 of 367 in the testbed) | verified (run + report) |
| Kill switch | Create `runs/KILL_SWITCH` to stop the shift between units | verified (code path) |
| Dependencies | `npm audit` (prod + dev): 0 vulnerabilities; lockfile committed | verified |
| Repo hygiene | `runs/`, `node_modules/`, `coverage/`, `.proofwright/`, `.env` gitignored; tracked files scanned for key-like strings: none | verified |
| Runtime state | State written atomically (tmp+rename); JSONL log append-only; checkpoints keyed by unit; headline counts recomputed from state so resumed shifts report the whole queue | verified |
| Path safety | `--epoch` is charset-checked before any path is built; numeric flags reject NaN/negative; report/shift/pr paths go through `safeJoin` | verified |

## Residual risks and accepted limits

- **No shell confinement for the worker or the test runner.** `allow-and-record` means Tirion can run
  ordinary workspace commands; tests execute arbitrary repo code. Mitigation is trust in the target
  repo plus the post-author diff check; for hostile repos, run the whole fleet in a disposable
  container/VM with a scoped token.
- **The fleet process itself inherits the operator's environment** (that is how tokens get in). Child
  test processes are scrubbed; the Tirion child receives only what the wrapper builds. A production
  deployment should still start the fleet with a minimal env or a secret manager.
- **Cloud gate is not live-verified here.** SonarQube and GitHub clients are unit-tested against
  mocked fetch (68 ported tests) and the git push/lease path is verified against a local bare repo;
  the GitHub/SonarQube round trip remains to be exercised with real tokens.
- **Auto mode falls back to local silently** when `SONAR_TOKEN`, `GITHUB_TOKEN` or `GITHUB_REPO` is
  missing; set `PROOFWRIGHT_GATE=cloud` explicitly for the real run so a missing variable fails loudly.
- **The auth-file fallback** (`PROOFWRIGHT_AUTH_JSON`, default `/opt/data/auth.json`) reads the Hermes
  portal key so the fleet can run with zero setup. Prefer an explicit key file in shared deployments.
- **Logs and state contain code snippets** (Tirion `finalText`, prompts, test files) — no secrets by
  construction, but treat `runs/` as sensitive if the target repo is private.
- **Token scopes are the boundary.** Use a fine-grained PAT limited to the target repo with Contents
  RW, Pull requests RW, Issues RW, Checks R, and a SonarQube token limited to the project.
- **The kill switch is checked between units**, not mid-unit; a unit in flight finishes its pass first.

## Independent audit — findings and resolution

Report: `docs/audit-independent.md` (21 Dec 2026 12:45 UTC, separate reviewer agent).

| Finding | Severity | Resolution |
|---|---|---|
| Cloud-mode worktree was a fresh `git init` → unit branch was an orphan history and GitHub could not build a PR from `main` | S0 blocker | Worktree copies the target **with** its `.git`; `ensureGitWorktree` starts a new branch at the base branch and only checks out existing branches (never resets them). Verified by `tests/worktree.test.ts` (merge-base = main, diff only the test file) |
| Untracked files were not reverted by the diff guard | S1 | `revertIllegalPaths`: tracked → `git checkout --`, untracked → confined delete; second `changedPaths` check fails the pass if anything remains. Verified by test |
| `.env` neither ignored nor loaded | S1 | `.env` added to `.gitignore`; CLI loads it with `process.loadEnvFile` (env wins) |
| GitHub PAT appeared in git argv (push URL) | S1 | Token now passed via `GIT_ASKPASS` helper from an env var; URL is plain `https://github.com/...`; verified by test of the helper's prompt answers |
| `--epoch` path traversal; `--window-minutes abc` → NaN window | S1 | `assertSafeUnitId(epochId)` + `positiveNumber` / `nonNegativeInt` validation; report/shift paths through `safeJoin` |
| Vitest executed LLM tests with the fleet's token-bearing env | S1 | `testProcessEnv()` allowlist; unit test asserts tokens/fleet vars are absent |
| SECURITY.md claimed the repo-as-data rule in every role prompt (only Tirion had it) | S1 (claim) | Shared rule block now composed into all five roles (+ reporter-shift) |
| 83/367 units have zero mutable sites → guaranteed unverifiable | S2 | Shift pre-screens and parks them as `needs-human` before an Author pass; covered-count wording fixed in docs (284 provable) |
| `merge_pr` relied only on workflow edges | S2 | `merge_pr` re-checks baseline green + `verdict=proven` + ≥1 valid all-killed + gate `OK` |
| Headline counts dropped after a kill/resume | S2 | Counts recomputed from durable state for the whole queue at shift end |
| Sonar auth errors retried for the whole gate timeout | S2 | 401/403/404 fail fast with the error surfaced |
| Fleet tests failed in a standalone clone (needed sibling testbed) | S2 | Testbed-dependent `describe` blocks skip when the sibling is absent (verified in an isolated copy) |
| Gate client tests lived only in `lab/gates` | S2 | 68 sonar/github client tests ported to `tests/gates/` |
| Unused Adversary/Gatekeeper outputs; scheduler ignored `hold`; stale doc claims (fix round, "rejected as vacuous", sample report, PRD FR-3 session reuse) | S2–S3 | Their notes are now recorded in state; scheduled shifts default to `hold: true`; README/playbook/DESIGN/PRD claims corrected |
| `--crash-at` ignored by `shift` | S3 | Passed through to `runUnit` |
| Report "proven" counted merges instead of proofs; "What went wrong" missed parked unresolved units | S3 | Fixed in `writeMorningReport`; sample report regenerated |
