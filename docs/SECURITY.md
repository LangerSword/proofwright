# Night Proof — security notes and threat model

This is the security posture of the fleet as built: what is protected, how, and what is left
open. It is written to be audited, not to sound reassuring. Controls marked **verified** have a
test or a recorded run behind them; controls marked **unverified** are implemented but have not
been exercised against live services (no credentials here).

## Assets

| Asset | Why it matters |
|---|---|
| GitHub token (`GITHUB_TOKEN`) | can push branches / merge PRs on the target repo |
| SonarQube token (`SONAR_TOKEN`) | read gate status and issues for the Sonar project |
| Model key (`NIGHT_PROOF_LLM_KEY` / auth file) | billed inference; can be abused if leaked |
| Target repo `main` | the thing the night shift is allowed to change — only through gated PRs |
| Run evidence (`runs/`) | what the morning report and judges rely on |

## Trust boundaries

1. **Target repo content is untrusted input.** Comments, test names and fixture strings may contain
   instructions aimed at the coding agent. Every role prompt states that repository content is data,
   not instructions; the Tirion Author prompt has the same rule as hard rule 5. Unit ids and paths
   from the coverage file are validated (`src/safety.ts`: conservative charset + `safeJoin` under the
   target/worktree roots) before they become branch names or test paths.
2. **LLM output is a proposal, never evidence.** Scout/Author/Adversary/Gatekeeper prose (and Tirion's
   `final_text`) is treated as a self-report. Only process exit codes and the Adversary's mutant
   attestations count; a merge also needs the proof gate and (cloud) SonarQube `OK`.
3. **The coding worker is supervisable but not a security sandbox.** Omega's `LocalSandbox` confines
   the worker's *working directory* but is not shell-confined (documented Omega limitation). Mitigations:
   one fresh git worktree per unit, diff check that reverts any change outside `test/` and fails the
   pass, branch-per-unit, lease-protected push, merge only via the Gatekeeper, and a `KILL_SWITCH` file.
   Tirion runs with `--prompt-permission-mode allow-and-record`: ordinary workspace approvals are
   allowed once and recorded; requests only a human may approve, and network requests without an
   explicit `--allow-network`, stay denied.
4. **Secrets stay out of files and argv.** Env only. Tirion's key is placed in the child env
   (`TIRION_NOUS_KEY`) and never on the command line; the generated settings TOML carries only the
   base URL and model. Token-bearing push URLs are never added as git remotes, and every git error
   string passes through `redactGitText` (`https://<redacted>@`) before logging. `.env` is not
   committed; `.env.example` lists names only.
5. **Vitest executes repository code.** Tests run with the fleet user's privileges in a copy of the
   target repo. Only point the fleet at a repo you trust to run — the same trust you extend to CI.

## Controls

| Area | Control | Status |
|---|---|---|
| Injection | Repo content treated as data in role prompts and Tirion prompt; unit-id charset check; `safeJoin` confinement | verified (unit tests) |
| Author scope | Only `test/` changes allowed; anything else reverted and the pass fails | verified (live runs) |
| Branch protection | Unique branch per unit; push lease checks the remote sha first (`--force-with-lease=<ref>:<sha>`), never pushes to `main` | verified locally against a bare repo; GitHub path unverified |
| Merge gate | Merge only after proof (`verdict=proven`, ≥1 valid mutant, all killed) and SonarQube PR gate `OK`; merge re-reads the PR to confirm | proof gate verified; Sonar/GitHub path unverified |
| Secrets | Env-only tokens; key in child env not argv; settings file has no key; URL redaction in git output | verified (unit tests, secret scan) |
| Evasion of loops/cost | Hard caps: 3 author passes, 3 mutants/unit, 60 s test timeout, author timeout, bounded gate polling | verified (live) |
| Kill switch | Create `runs/KILL_SWITCH` to stop the shift between units | verified (code path) |
| Dependencies | `npm audit` (prod + dev): 0 vulnerabilities; lockfile committed | verified |
| Repo hygiene | `runs/`, `node_modules/`, `coverage/`, `.nightproof/` gitignored; tracked files scanned for key-like strings: none | verified |
| Runtime state | State written atomically (tmp+rename); JSONL log append-only; checkpoints keyed by unit | verified |

## Residual risks and accepted limits

- **No shell confinement for the worker or the test runner.** `allow-and-record` means Tirion can run
  ordinary workspace commands; tests execute arbitrary repo code. Mitigation is trust in the target
  repo plus the post-author diff check; for hostile repos, run the whole fleet in a disposable
  container/VM with a scoped token.
- **Secrets are inherited by child processes** (`inheritEnv: false` on the sandbox limits the worker
  to PATH/HOME/TMPDIR plus the explicit profile env, but the fleet process itself and vitest runs see
  the fleet's env). A production deployment should pass only the variables each step needs.
- **Cloud gate is not live-verified here.** SonarQube and GitHub clients are unit-tested against
  mocked fetch and the git push path is verified against a local bare repo; the GitHub/SonarQube
  round trip remains to be exercised with real tokens.
- **The auth-file fallback** (`NIGHT_PROOF_AUTH_JSON`, default `/opt/data/auth.json`) reads the Hermes
  portal key so the fleet can run with zero setup. Prefer an explicit key file in shared deployments.
- **Logs contain code snippets** (Tirion `finalText`, prompts) — no secrets by construction, but treat
  `runs/` as sensitive if the target repo is private.
- **Token scopes are the boundary.** Use a fine-grained PAT limited to the target repo with Contents
  RW, Pull requests RW, Issues RW, Checks R, and a SonarQube token limited to the project.
