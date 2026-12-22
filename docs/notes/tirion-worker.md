# Tirion headless worker — spike notes

Status: **installed, configured, live-tested, wrapper tested** (2026-12-21).
Tirion `0.5.0.983+a793bae22837` at `/opt/data/.local/bin/tirion`, headless CLI only
(desktop app skipped). Wrapper: `lab/tirion-spike/tirionWorker.ts`; 24/24 unit tests
pass against a fake binary; live calls succeed against the Nous OpenAI-compatible
endpoint, including a full Author-style run that wrote a test file and ran it.

---

## 1. Install method (real, verified)

Not npm, not pip. Tirion is a signed standalone binary distributed from
`github.com/tirioncode/tirion` and installed by a POSIX shell script:

```sh
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh
```

What the script actually does (read before running; 6,928 lines):

- Downloads `tirion-x86_64-unknown-linux-musl.tar.gz` (~274.5 MiB for the CLI,
  plus a desktop app unless `--no-app`), verifies its SHA-256 and GPG signature
  against SonarSource's release key, then stages/installs it.
- Installs the CLI into `$HOME/.local/bin` (here `/opt/data/.local/bin`), installs
  `tirion-desktop` beside it on Linux unless `--no-app`, and updates shell startup
  files unless `--no-shell-update`.
- `TIRION_HOME` defaults to `$HOME/.tirion` (here `/opt/data/.tirion`, persistent).
- Options go after `sh -s --`: `--no-app`, `--no-shell-update`, `--version`,
  `--repair`, `--dry-run`, `--uninstall`, `TIRION_INSTALL_DIR=...`.

### Container-specific blocker: gpgv was missing

`sh install.sh --dry-run --no-app` refused:

```text
install.sh: Couldn't check the signatures of Tirion's release without gpg or gpgv ·
nothing changed · install GnuPG (the gnupg or gpgv package), then run this command again
```

We are uid 10000 with no sudo, and apt lists are unavailable. Worked around with
Debian's static `gpgv` package, unpacked under `/opt/data`:

```sh
mkdir -p /opt/data/.local/bin /opt/data/cache/scratch/gpgroot
cd /opt/data/cache/scratch/gpgroot
curl -fsSLO http://deb.debian.org/debian/pool/main/g/gnupg2/gpgv-static_2.4.7-21+deb13u1+b6_amd64.deb
dpkg-deb -x gpgv-static_2.4.7-21+deb13u1+b6_amd64.deb ./root
cp root/usr/bin/gpgv-static /opt/data/.local/bin/gpgv
chmod +x /opt/data/.local/bin/gpgv
```

Then the install succeeded:

```sh
cd /opt/data/cache/scratch
PATH=/opt/data/.local/bin:$PATH sh ./tirion-install.sh --no-app --no-shell-update
# → ✓ Installed Tirion 0.5.0.983
```

Re-do only if `/opt/data/.local/bin/gpgv` is removed; `/opt/data` is persistent.
`tirion --version` prints `tirion 0.5.0.983+a793bae22837`.

---

## 2. CLI surface (from real `tirion --help`)

Full output saved at `lab/tirion-spike/tirion-help.txt`. Relevant options:

| Flag | Notes |
| --- | --- |
| `-p, --prompt <PROMPT>` | Headless run, prints answer. `--prompt @path` attaches a UTF-8 text/image/document file. Repeatable to queue prompts. `--prompt -` reads stdin. **There is no `--prompt-file` flag**; `tirion --prompt-file /tmp/x` exits 2 with “unknown option … did you mean --prompt?” — use `--prompt @path`. |
| `--format <text\|jsonl\|result-json>` | `result-json` prints one aggregate JSON object on stdout after the run. |
| `--prompt-permission-mode <fail-on-ask\|allow-and-record\|auto-approve-ask>` | Default `allow-and-record`. CI must use `fail-on-ask`: a request that would ask is denied and the run exits 1. |
| `--timeout <SECONDS>` | Whole-run wall clock **in seconds**. Expiry cancels, emits the terminal result record and exits `143`. |
| `--cd <DIR>` / `-C` | Workspace root; also resolves relative `--prompt @path` inputs. |
| `--resume [<ID>]` | Resume by full id / `sess_`+4 hex prefix / caller id / title. Pair with `--no-resume-picker` so a missing id fails instead of opening a browser. |
| `--session-id <ID>` + `--resume-existing` | Caller-chosen id for host-assigned sessions across jobs (not used by the wrapper yet). |
| `--build-provider-profile <PROVIDER>` | Saved Provider profile for Build; overrides settings. |
| `--build-base-model <MODEL>` | Base model for Build; overrides settings. |
| `--access <manual\|workspace\|auto\|full>` | Default is `workspace`. |
| `-q, --quiet` / `--verbose` | Both affect stderr only; mutually exclusive. `--quiet` still prints the `tirion: session sess_…` startup line on stderr when redirected. |
| `--output-last-message FILE` / `-o` | Saves the last answer text. |
| `--result-file FILE` | Saves the full result object with any format. |
| `--output-schema <JSON\|@FILE>` | Constrain the answer to a JSON Schema; read `structured_output`. |
| `--ephemeral` | No durable session, cannot resume. |
| `--allow-network[=hosts]` | Required for network asks during `--prompt`; otherwise refused. |
| `--max-model-requests <N>`, `--no-subagents`, `--allow-tool`, `--deny-tool` | Budget/tool controls. |
| `--in-process` | Keep the session in this process instead of the background service. |

Other useful commands: `tirion doctor --json --no-update-check --no-repo-profile`,
`tirion sessions list --json`, `tirion config dump`, `tirion auth status --json`,
`tirion help headless`.

### Exit codes (docs + observed)

| Code | Meaning | Observed? |
| --- | --- | --- |
| `0` | Run completed | yes |
| `1` | Stopped short / failed (provider error, permission fail, budget cap, …) | yes (`permission_fail`, `failure`) |
| `2` | Malformed command / unknown flag | yes (`tirion --definitely-not-a-flag`) |
| `3` | Unknown session id or slash command | yes (`--resume sess_deadbeef00`, `/not-a-real-command`) |
| `75` | Provider connection lost; safe to run again | docs only; mocked in tests |
| `130` | SIGINT | docs |
| `143` | SIGTERM or `--timeout` expiry | yes (live timeout) |

`exit_classification` closed set per docs: `success`, `incomplete`, `failure`,
`permission_fail`, `structured_output_invalid`, `budget_cap`, `connection_lost`,
`cancelled`. Observed live: `success`, `permission_fail`, `failure`, `cancelled`.

**Gotcha:** exit `3` can still print a result-json whose nested `exit_code` is `1`
(observed for unknown resume id and unknown slash command). Trust the process exit
code; the wrapper does.

---

## 3. Provider configuration for the Nous endpoint

Endpoint: `https://inference-api.nousresearch.com/v1` (OpenAI-compatible).
Bearer key: `/opt/data/auth.json` → `providers.nous.agent_key` (never printed or
written into argv; exported as `TIRION_NOUS_KEY` only for the child process).
`GET /v1/models` with that key returned 424 models. Tirion drove it over
`wire_protocol: open_ai_responses` successfully.

Settings used by this spike: `lab/tirion-spike/config/user-settings.toml` (mode 600):

```toml
schema_version = 1

[provider_profiles.nous]
service = "openai_compatible"
base_url = "https://inference-api.nousresearch.com/v1"
default_build_base_model = "deepseek/deepseek-v4.1-flash-1214"
authentication = { primary = { source = "environment", name = "TIRION_NOUS_KEY" } }

[model_profiles.proofwright]
provider_profile = "nous"
base_model = "deepseek/deepseek-v4.1-flash-1214"

[roles]
build = "proofwright"
```

Run with:

```sh
export TIRION_NOUS_KEY=...                                  # never commit
export TIRION_SETTINGS_PATH=/opt/data/night-proof/lab/tirion-spike/config/user-settings.toml
/opt/data/.local/bin/tirion --prompt @task.md --format result-json \
  --prompt-permission-mode fail-on-ask --timeout 120 --cd "$PWD" --quiet
```

`TIRION_SETTINGS_PATH` is the documented way to point a CI job at a user-settings
file by absolute path; verified: provider recognized and used. `tirion doctor
--json --no-update-check --no-repo-profile` returned `data.ok=true` once the key
was in the environment. Default user settings at
`/opt/data/.tirion/config/user-settings.toml` are left minimal.

Notes:

- A plaintext `api_key` in TOML is ignored by Tirion; select `source =
  "environment"` (or `"json"` with `TIRION_CREDENTIALS_JSON`, or `tirion auth set`).
- `tirion doctor` warns "Custom provider profile nous bypasses the URL allow-list";
  expected for a custom `base_url`, and settings must be mode 600 or it warns.
- `OPENAI_COMPATIBLE_BASE_URL` is documented to override every Custom profile's
  `base_url`; the wrapper sets it when `providerConfig.baseUrl` is supplied.
- **Do not name this file `tirion-settings.toml` inside the repo.** That name is
  auto-loaded as a shared workspace settings file, and headless runs ignore its
  routes until someone runs `/trust`; it also produced repeated warnings. Use a
  different filename plus `TIRION_SETTINGS_PATH` (as here), or the user settings.
- First live call saw one HTTP 429 and Tirion retried automatically (4 attempts,
  exit 0). Keep exit-75 retry/backoff in the Author supervisor anyway.

---

## 4. `--format result-json` schema (observed, schema_version 1)

Success (trimmed; full samples in `first-run.stdout.txt`, `resume-run.json`,
`fail-run.stdout.txt`, `timeout-run.stdout.txt`):

```json
{
  "schema_version": 1,
  "session_id": "sess_fefb8dcbb805678c",
  "outcome": { "status": "completed" },
  "exit_code": 0,
  "exit_classification": "success",
  "turn_ids": ["turn-1"],
  "final_text": "tirion-ok",
  "stop_reason": "end_turn",
  "tools": { "calls": 0, "successes": 0, "errors": 0, "denials": 0 },
  "permissions": { "mode": "fail-on-ask", "auto_approved": 0, "denied": 0 },
  "usage": {
    "pricing_status": [{ "provider": "openai_compatible", "provider_profile": "nous", "model": "deepseek/deepseek-v4.1-flash-1214", "usd_origin": "local_estimate" }],
    "turn": {
      "input_tokens": 11642, "output_tokens": 36, "reasoning_output_tokens": 30,
      "cached_input_tokens": 0, "cache_write_input_tokens": null,
      "estimated_usd_micros": 1502, "usd_origin": "local_estimate",
      "priced_provider_calls": 1, "provider_request_attempts": 4,
      "failed_provider_requests": 1, "provider_requests": ["…huge per-attempt log…"]
    },
    "session": { "…same shape, cumulative across turns and subagents…": true }
  },
  "provider": "openai_compatible",
  "configured_model": "deepseek/deepseek-v4.1-flash-1214",
  "effective_model": "deepseek/deepseek-v4.1-flash-1214",
  "memory_extraction_route": { "provider": "openai_compatible", "model": "deepseek/deepseek-v4.1-flash-1214" },
  "model_steps": 1,
  "sandbox_degraded": false,
  "approval_bypass": false
}
```

Variations observed:

- **Permission failure** (exit 1, `--access manual`, `fail-on-ask`): `outcome.status
  = "failed"`, `exit_classification = "permission_fail"`, `incomplete: { "reason":
  "fail_on_ask" }`, `permissions.denied = 2`, **no `final_text`**, and `usage` has
  only `session` (no `turn`).
- **Timeout** (exit 143): `outcome.status = "cancelled"`,
  `exit_classification = "cancelled"`, `incomplete: { "reason": "cancelled" }`,
  `tools.calls = 1`, no `final_text`, `usage.turn` and `usage.session` present.
- **Exit 3**: result JSON may be present with nested `exit_code: 1`; process code
  is 3.
- **Exit 0 with non-JSON stdout** is possible if something else prints; the wrapper
  refuses to call that a success (`parse_error`).
- `usage.provider_requests` is large: ~11.8 KB result JSON for a no-tool answer,
  ~115 KB for an 8-tool-call Author run. Use `usageSummary` (below) for logs/state.
- Docs mention `structured_output` / `structured_output_error` when
  `--output-schema` is used, and `usage.session_incomplete.reason` when total cost
  is unknown; not exercised in this spike.

---

## 5. Wrapper: `lab/tirion-spike/tirionWorker.ts`

Exports `runTirionTask({promptFile, cwd, timeoutMs, sessionId?, model?, providerConfig})`
→ `TirionTaskResult`. Also exports pure helpers `buildTirionArgv`,
`buildTirionEnv`, `parseResultJson`, `extractSessionId`, `classifyTirionResult`,
`summarizeUsage`, `resolvePromptFile`.

Defaults: `--format result-json`, `--prompt-permission-mode fail-on-ask`,
`--quiet`, `--cd <cwd>`, `--prompt @<absolute prompt>`, `--timeout <ceil(ms/1000)>`,
stdin `/dev/null`, `shell: false`. `TIRION_DISABLE_TELEMETRY=1` and
`TIRION_DISABLE_UPDATE_CHECK=1` are set unless already present.

```ts
import { runTirionTask } from './tirionWorker.ts';

const result = await runTirionTask({
  promptFile: '/worktree/.proofwright/task.md',
  cwd: '/worktree',
  timeoutMs: 240_000,
  model: 'deepseek/deepseek-v4.1-flash-1214',
  providerConfig: {
    settingsPath: '/opt/data/night-proof/lab/tirion-spike/config/user-settings.toml',
    providerProfile: 'nous',
    baseUrl: 'https://inference-api.nousresearch.com/v1',
  },
  // sessionId: previous.sessionId,   // retry / continue
});

if (result.outcome === 'retryable') { /* exit 75: back off, then retry */ }
if (result.outcome === 'timeout') { /* resume with result.sessionId if present */ }
```

Result fields:

| Field | Meaning |
| --- | --- |
| `ok` | true only when process exit is 0 **and** parsed result-json `outcome.status` is `completed` |
| `outcome` | normalized: `completed`, `failed`, `permission_fail`, `incomplete`, `budget_cap`, `structured_output_invalid`, `retryable` (75 or `connection_lost`), `usage_error` (2), `not_found` (3), `cancelled` (130), `timeout` (143 / watchdog), `parse_error`, `binary_missing`, `spawn_error` |
| `finalText` | `raw.final_text`, or `""` when absent |
| `sessionId` | `raw.session_id` → stderr `tirion: session …` → input `sessionId` |
| `usage` / `usageSummary` | full raw usage object / compact `{turn, session, estimatedUsd}` without huge `provider_requests` |
| `raw` | parsed result-json object or `null` |
| `stdout`, `stderr`, `exitCode`, `signal` | captured output and process status |
| `exitClassification`, `retryable`, `resumable`, `error`, `durationMs`, `args`, `bin` | branch/debug/evidence fields |

Exit mapping is in `classifyTirionResult`. `timeoutMs` becomes `--timeout` seconds
(rounded up, min 1) plus a hard watchdog at `timeoutMs + timeoutGraceMs` (default
15 s) that sends SIGTERM then SIGKILL. Exit `130` → `cancelled`; exit `143` →
`timeout` (Tirion's own `--timeout` expiry or SIGTERM); both carry `exitClassification`.
`resumable` is true when there is a session id and the run did not complete.

Bad inputs (missing/empty prompt file, non-positive timeout, NUL/newlines in
model/profile/session) throw before spawning. Every runtime failure resolves to an
`ok: false` result instead of throwing.

CLI shim for Omega shell steps: `runTirionTaskCli.ts` (prints full JSON result on
stdout, exit 0 ok / 1 not ok / 2 bad CLI input):

```sh
node runTirionTaskCli.ts --prompt-file "$PWD/task.md" --cwd "$WORKTREE" \
  --timeout-ms 240000 --model deepseek/deepseek-v4.1-flash-1214 \
  --settings /opt/data/night-proof/lab/tirion-spike/config/user-settings.toml \
  --profile nous [--session-id sess_…] [--access auto] \
  --bin /opt/data/.local/bin/tirion
```

`--settings` is resolved against the CLI's working directory; the module's
`providerConfig.settingsPath` is resolved against `cwd`. Pass absolute paths when in
doubt (Tirion documents `TIRION_SETTINGS_PATH` as an absolute path).

Runnable with `node <file>.ts` (Node 26 type stripping) or
`node --experimental-strip-types <file>.ts`; `tsx` also works but is not installed.

---

## 6. Tests

`npm test` (or `node --test tirionWorker.test.ts`) → **24 pass, 0 fail** in ~1 s.
`node --experimental-strip-types --test tirionWorker.test.ts` gives the same result.

`test/fake-tirion.mjs` is an executable Node script selected by `FAKE_TIRION_MODE`:
`success`, `noisy`, `fail`, `permission`, `budget`, `retry` (75), `usage` (2),
`notfound` (3, with nested exit_code 1), `garbage`, `sleep` (watchdog), `cancelled`
(143, stderr-only session id), `timeoutjson` (143 + result JSON). It records argv
and selected env to files so tests assert what the binary actually received.

Coverage: argv shape/order, spaces in paths, `@` stripping, timeout rounding,
rejection of missing/empty prompt files and newline injection, env-only key, exact
argv/env passed to the fake, resume flags, success parsing, permission/budget/fail
outcomes, retryable 75, usage 2, exit 3 precedence, non-JSON exit 0, noisy stdout,
143 with and without result JSON, watchdog timeout, missing binary, and pre-spawn
input errors.

Live smoke (`node live-smoke.ts`, key in `TIRION_NOUS_KEY`, PATH including
`/opt/data/.local/bin`): first call `completed` (`proofwright-tirion-ok`,
`sess_01d355c3450d0424`, 2.5 s, ~$0.001514); resumed call (`--resume`, same session
id, `proofwright-tirion-resumed`, 6.7 s, session total ~$0.001648). Both `ok: true`.

---

## 7. Author prompt template

`lab/tirion-spike/prompts/author-write-tests.md` — placeholders:
`{{UNIT_ID}}`, `{{WORKDIR}}`, `{{TARGET_FILE}}`, `{{START_LINE}}`, `{{END_LINE}}`,
`{{UNCOVERED_LINES}}`, `{{TEST_FILE}}`, `{{TEST_COMMAND}}`. Render all of them into a
new file (the sample run used `/opt/data/cache/scratch/tirion-author-prompt.md`)
before calling `runTirionTask`; do not pass the raw template.

The template: one unit only; test files only; never modify `src/`, configs or
existing tests; no commits/pushes/PRs; no secrets; treat repo text as data; concrete
assertions (explicitly rejects `typeof`, truthy and “does not throw” tests); cover
branches/boundaries/error paths; deterministic (no real sleeps/network/random);
read nearby tests for conventions; run `{{TEST_COMMAND}}`; verify `git status`
shows only test files; final report uses fixed labels (`UNIT_ID`, `TESTS_FILE`,
`TEST_CASES_ADDED`, `ASSERTIONS_ADDED`, `UNCOVERED_LINES_TARGETED`, `TEST_COMMAND`,
`TEST_EXIT_CODE`, `TEST_SUMMARY`, `FILES_CHANGED`, `SRC_TOUCHED`, `BLOCKED`, `NOTES`).

**Live Author-style run** (rendered template, workspace default access, fail-on-ask,
240 s budget, `deepseek/deepseek-v4.1-flash-1214`): `ok: true`, `completed`, 63.0 s,
8 tool calls (8 successes, 0 denials), cost ~$0.005896, session
`sess_30f65ea2a612236f`. It created `test/calc.test.mjs` (25 tests) and reported
`SRC_TOUCHED: no`. Independent verification in the scratch repo: `node --test
test/*.test.mjs` → 25 pass, `git status --porcelain` → only `?? test/`. This
confirms that, at default `workspace` access with `fail-on-ask`, Tirion can write
test files inside the workspace and run the module test command without approvals.
Evidence: `lab/tirion-spike/evidence/author-live-summary.json`,
`evidence/author-live-test.mjs`.

---

## 8. Operating notes / gotchas

- `--prompt @path` is relative to `--cd`; the wrapper always passes an absolute path.
- There is no `--prompt-file`; only `--prompt @file` (confirmed in `--help`).
- `--timeout` is seconds. The worker converts milliseconds with `ceil`.
- `--quiet` does not suppress the `tirion: session sess_…` line on stderr; use it as
  a fallback source of the session id when the process dies before result-json.
- On failure paths result-json can omit `final_text`; the wrapper defaults to `""`.
- On permission failure `usage.turn` is absent; only `usage.session` exists.
- Prefer `--access workspace` (default) or `auto`; `manual` will always fail under
  `fail-on-ask`. `auto` warned that this host's sandbox cannot confine shell writes —
  keep commands in the worktree.
- `fail-on-ask` denies network requests unless `--allow-network` / settings consent;
  the Author template needs none. If a repo's tests fetch dependencies, preinstall
  them or add an explicit allow-list via `extraArgs`.
- Tirion's stderr includes `warning:` lines even on success; `error:` lines are what
  the wrapper surfaces in `result.error`.
- Keep `TIRION_SETTINGS_PATH` absolute, mode 600, and not named
  `tirion-settings.toml`.
- The wrapper sets telemetry/update-check off; manual runs may have telemetry on.
- Background service is not running here (`tirion service status` → “not running”);
  headless runs worked without it. Use `extraArgs: ['--in-process']` if isolation is
  needed.

## 9. Blockers / not verified

- Exit `75` not reproduced live (would need a failing provider connection through
  Tirion's retry window); covered by docs and the fake-binary test.
- No GitHub/Sonar credentials here: branch/push/PR creation and SonarQube gate were
  not exercised; this spike covers only the Tirion worker step.
- Installer requires `gpgv`; fixed with a static `gpgv` under `/opt/data/.local/bin`.
  Rebuild of that prefix needs the extraction step again.
- `tirion` is not on the default `PATH` for non-interactive shells; call
  `/opt/data/.local/bin/tirion` or set `PATH`/`TIRION_BIN`.
- No live test of `--output-schema`, `--result-file`, `--ephemeral`, or
  `--session-id`/`--resume-existing`.

## 10. Files

| Path | Purpose |
| --- | --- |
| `lab/tirion-spike/tirionWorker.ts` | wrapper module (argv, env, spawn, parse, classification) |
| `lab/tirion-spike/tirionWorker.test.ts` | 24 unit tests |
| `lab/tirion-spike/test/fake-tirion.mjs` | mock Tirion binary for tests |
| `lab/tirion-spike/runTirionTaskCli.ts` | CLI shim for Omega shell steps |
| `lab/tirion-spike/live-smoke.ts` | live success + resume smoke test |
| `lab/tirion-spike/config/user-settings.toml` | Nous provider/model config (mode 600) |
| `lab/tirion-spike/prompts/author-write-tests.md` | Author prompt template |
| `lab/tirion-spike/tirion-help.txt` | real `tirion --help` output |
| `lab/tirion-spike/first-run.*`, `resume-run.json`, `fail-run.*`, `timeout-run.*` | raw live result evidence |
| `lab/tirion-spike/evidence/` | compact Author live summary + generated test file |
| `notes/tirion-worker.md` | this file |

## 11. Exact commands run (chronological, key omitted)

```sh
node --version && npm --version                                   # v26.15.1 / 12.2.2
curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh -o tirion-install.sh
sh ./tirion-install.sh --dry-run --no-app                         # failed: no gpg/gpgv
curl -fsSLO http://deb.debian.org/debian/pool/main/g/gnupg2/gpgv-static_2.4.7-21+deb13u1+b6_amd64.deb
dpkg-deb -x gpgv-static_2.4.7-21+deb13u1+b6_amd64.deb ./root && cp root/usr/bin/gpgv-static /opt/data/.local/bin/gpgv
PATH=/opt/data/.local/bin:$PATH sh ./tirion-install.sh --no-app --no-shell-update
/opt/data/.local/bin/tirion --version
/opt/data/.local/bin/tirion --help > lab/tirion-spike/tirion-help.txt
tirion doctor --json --no-update-check --no-repo-profile          # data.ok=true, 0 failures
# provider test with TIRION_SETTINGS_PATH + TIRION_NOUS_KEY:
tirion --prompt "Reply with exactly: tirion-ok" --format result-json \
  --prompt-permission-mode fail-on-ask --timeout 120 --cd lab/tirion-spike -q
tirion --resume sess_fefb8dcbb805678c --no-resume-picker --prompt "Reply with exactly: resumed-ok" \
  --format result-json --prompt-permission-mode fail-on-ask --timeout 120 --cd lab/tirion-spike -q
# permission failure probe (exit 1, permission_fail), timeout probe (exit 143), bad flag (2), bad resume (3)
cd lab/tirion-spike && npm test                                   # 24 pass, 0 fail
node --experimental-strip-types --test tirionWorker.test.ts      # 24 pass, 0 fail
node live-smoke.ts                                                # first + resumed call ok
node runTirionTaskCli.ts --prompt-file <rendered-author.md> --cwd <scratch repo> \
  --timeout-ms 240000 --model deepseek/deepseek-v4.1-flash-1214 \
  --settings config/user-settings.toml --profile nous --bin /opt/data/.local/bin/tirion
# → ok true, 25 tests added, SRC_TOUCHED: no; independent re-run: 25 pass, git status only ?? test/
```
