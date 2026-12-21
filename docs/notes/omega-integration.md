# Omega integration notes — Night Proof

Spike date: 2026-12-21 (UTC). Environment: Linux container, Node v26.15.1, npm 12.2.2.
Source studied: `git clone --depth 1 https://github.com/future-agi/omega` → `omega-spike/vendor/omega-src` (workspace 1.8.2;
cookbooks 39, 41, 45, 46, 52, 53 read in full). Installed and exercised: npm **1.9.0**.
Spike code: `/opt/data/night-proof/lab/omega-spike` (README there has the layout and command list).
Evidence files: `/opt/data/night-proof/lab/omega-spike/evidence/` (`live-run.txt`, `crash-test.txt`,
`schedule-live.txt`, `admit-worker.txt`, `verify-apis.txt`, `typecheck.txt`, `inspect-live-run.txt`)
and durable state under
`runs/`, `runs-crash-test/`, `runs-crash-author-test/`, `runs-schedule-live-evidence/`, `runs-admission/`.

**Bottom line:** all three requirements work against real Omega APIs — a 5-role unit state machine
with a real `workflowLoopEdge` bounce and crash-safe resume, an external coding CLI supervised via
`SubagentSupervisor` (+ cookbook 53 admission), and a nightly durable-task schedule whose drain runs
the fleet. Live model calls work through `chatCompletionsModel` against the Nous OpenAI-compatible
endpoint. What is **not** real here (no credentials): the coding CLI (fake), `gh` merge (local file),
and SonarQube (proof gate is real, Sonar PR gate is simulated).

---

## 1. Install (exact commands)

```bash
mkdir -p /opt/data/night-proof/lab/omega-spike && cd /opt/data/night-proof/lab/omega-spike
npm init -y
npm install @future-agi/omega-core@1.9.0 @future-agi/omega@1.9.0 @future-agi/omega-code-worker-adapter@1.9.0
npm install -D typescript @types/node tsx
```

- npm package names are `@future-agi/omega-core` / `@future-agi/omega` / `@future-agi/omega-code-worker-adapter`.
  The workspace names `@omega/core` are **not** on npm (`npm view @omega/core` returns an unrelated
  0.0.1-alpha.7). Docs say this explicitly: "`@omega/` names are workspace-only".
- The CLI's `bin` is `./omega-launch.cjs`; the shipped entry that worked here is
  `node node_modules/@future-agi/omega/omega.mjs <command>` (e.g. `--version` → `1.9.0`).
- `@future-agi/omega` is a prebuilt bundle with its own runtime; CLI commands (admission) do not use
  your `@future-agi/omega-core` install. Keep both at the same version.
- Node 26 ran TypeScript directly (`node src/cli.ts`), no tsx needed at runtime; `tsc -p tsconfig.json`
  typechecks clean (`evidence/typecheck.txt`).

## 2. Verified API surface (all checked by `node scripts/verify-apis.mjs`)

From `@future-agi/omega-core` (1.9.0):

| API | How Night Proof uses it |
| --- | --- |
| `createOmega({ providers, tools })` → `app.runtime` | app whose runtime is handed to the workflow runner and the durable-run controller |
| `agent({ id, name, instructions, model, tools })` → `{ spec, tools }` | each role; `spec` is what `agentStep` and `AgentWorkflowRunner.agents` take |
| `tool({ name, description, inputSchema, execute, mutating })` | every deterministic step; `inputSchema` accepts shorthand (`{ unitId: "string" }`) |
| `defineWorkflow({ id, name, steps, edges, outputNodeId })` → `{ workflow, agents, tools }` | the unit graph; validates cycles (every cycle needs a loop edge) |
| `inputStep()`, `outputStep(id, { input })` | entry/exit; `input` templates pick fields for the final result |
| `agentStep(id, spec, { input })` | Scout, Author, Adversary, Gatekeeper, Reporter |
| `toolStep(id, toolDefinition, { arguments })` | author_tests, plan_mutants, probe, gate_check, merge_pr, reject_unit, chronicle |
| `workflowEdge(src, dst, { kind: "branch" \| "fallback", condition })` | `condition: { path: "output.content.verdict", equals: "proven" }`, `any`/`all` combinators |
| `workflowLoopEdge(src, dst, { id, label, until, maxPasses })` | the Author ⇄ Adversary bounce; `until` tested on the edge source's output, forward edges suppressed while looping, `fallback` fires once the loop ends |
| `AgentWorkflowRunner({ runtime, agents, onEvent, journal, maxSupersteps })` | `.run(workflow, { input })` and `.resume(workflow, { input }, { checkpoint })` |
| `chatCompletionsModel({ id, baseUrl, model, apiKey, retry })` | live provider for any OpenAI-compatible `/chat/completions` server |

Event/record shapes observed: `onEvent` receives `workflow.checkpointed` with
`event.checkpoint.{ id, phase, superstep, completedNodeIds, nextNodeIds, state }` and
`event.workflowRunId`; `phase` values seen: `after_superstep`, `finished` (docs also list `waiting`,
`failed`). `run.steps[]` has `{ nodeId, kind, status, superstep, input, output }`. A tool step's
output is the tool result `{ id, name, ok, content }`, so templates and conditions read
`nodes.<id>.content.<field>` / `output.content.<field>`. An agent step's output is `{ content, ... }`.

From `@future-agi/omega-core/testing` (not the root export):

| API | Use |
| --- | --- |
| `functionModel({ id, respond })` | deterministic, unbounded scripted provider (dispatching on `request.agent.id`) |
| `scriptedModel({ id, turns })` | cookbook-style ordered turns (used in the cloned recipes; not needed here) |
| `lastToolOutputs(request)` | scripted cron agent reads the tool result it just got |

Subagents / delegated workers:

| API | Use |
| --- | --- |
| `SubagentSupervisor({ store, supervisorId })` | `.start({ task, profile, sandbox, metadata, parent })`, `.wait(id)`, `.list()`, `.sweepStaleSessions(reason)`, `.dispose()` |
| `FileSubagentSessionStore(path)` | durable session log; **encrypted at rest** (`omega-encrypted-store v2 aes-256-gcm`) — read it through the supervisor, not by hand |
| `createShellSubagentProfile({ id, name, command, args, env, timeoutMs })` | how to launch the coding CLI; task arrives on stdin |
| `LocalSandbox({ mode: "local", root, inheritEnv: false })` | worker cwd/confinement root; **not** shell-confined unless configured |
| `CommandSubagentRunner` | one-shot runner (exported; the supervisor uses it internally) |
| `createOmegaCodeWorkerAdapterManifest({ name, command, args, capabilityRefs })` (from `@future-agi/omega-code-worker-adapter`) | cookbook 53 manifest for admission |

Scheduling:

| API | Use |
| --- | --- |
| `runDueOmegaDurableTaskSchedules({ schedules, queue, now })` | plans due schedules; receipt is directly `{ counts, records, reasons }` (no `.receipt` wrapper) |
| `DurableRunDueTaskScheduler({ controller, resolveRun })` | `resolveRun(plan)` → `{ agent, input: { input: string }, metadata? }`; throws if nothing is resolved |
| `DurableRunController({ runtime, store })` | submit / claim / record |
| `DurableRunWorker({ controller, workerId })` | `.run()` drains the queue (`maxRuns`, `pollIntervalMs`, `recoverStaleAfterMs` options) |
| `FileDurableRunStore(path)` | file-backed durable run store (cross-process lock for `createIfAbsent`) |
| `OmegaDurableTaskSchedule` | `{ scheduleId, taskId, cadence: "daily", lastRunAt, epochPrefix, metadata }` |

CLI commands verified with the installed `omega.mjs`:
`delegated-work code-worker-admit <manifest> --task ... --cwd repo --out kit.json --json`,
`delegated-work run --command ... --arg ... --task ... --cwd repo --capture-patch --json`,
`delegated-work review|merge|rest|patch-release-gate`, and (help verified, not used)
`durable-task due-run` and `worker` (the CLI equivalents of the library schedule calls used here).

Cookbook 45/46 handoff APIs (`agent({ handoffs: [...] })`, `OMEGA_HANDOFF_TOOL_NAME`, `handoffPolicies`,
`defineTeam({ agents, handoff: "previous" })`, `maxHandoffs`) exist and are exported, but this spike does
not use model-routed handoffs: which role runs next must be a function of proof evidence, not of a
model's choice, so the routing is explicit graph edges (`workflowEdge` / `workflowLoopEdge`). Use
`defineTeam`/handoffs only for prose handoffs inside a role, not for the merge decision.

## 3. How the unit state machine is wired

`src/workflow.ts` builds the graph:

```
input → scout → author → author_tests → plan_mutants → adversary → probe
probe ──(loop: until proven|unverifiable, maxPasses 3)──▶ author      # bounce ≤ 2
probe ──(branch: verdict == proven)──▶ gatekeeper → gate_check ──(branch: gateStatus == OK)──▶ merge_pr → reporter
probe ──(fallback)──▶ reject_unit
gate_check ──(fallback)──▶ reject_unit
reporter → chronicle → final
```

- The five roles are `agentStep`s with no tools (they reason and write the brief/instruction/rationale/
  report line). All side effects are `toolStep`s, so each is re-entrant.
- Phase names in `runs/state.json` (`queued → authoring → mutating → gating → merged|rejected|needs-human`)
  are written by the tools (`setPhase`), while Omega's graph edges decide the route. `gate_check`
  branches on the proof; `reject_unit` maps `vacuous → rejected`, `unverifiable|gate failure → needs-human`.
- `workflowLoopEdge` semantics confirmed in practice: while the loop edge is taken, the forward
  `branch`/`fallback` edges do not fire; on the pass where `until` holds or `maxPasses` is spent, the
  loop ends and `branch` (proven) or `fallback` (not proven) runs. `until.any` lets `unverifiable`
  exit the loop immediately instead of burning bounces.
- The Adversary run is one tool step (`run_mutants`) that scans ≤3 ROR/LCR sites, copies the worktree
  per mutant, runs only the test file, and **writes each mutant result to `state.json` before the next**
  (the design's per-mutant checkpoint). Omega itself checkpoints per superstep (phase boundary).
- `MAX_AUTHOR_PASSES = 3` = first pass + 2 bounces. On a vacuous pass the loop re-enters `author`;
  `{{nodes.probe.content}}` gives the Author the previous pass's probe output as feedback.
- Test files are **attempt-scoped** (`tests/<unit>.pass<N>.test.mjs`). This was a real race we hit:
  an orphaned CLI from a killed pass rewrote the later pass's test file and made pass 2 look vacuous.
  Attempt-scoped names make the Author step re-entrant.

## 4. Resume: what we actually observed

Checkpoints are written by `onEvent` (`checkpointSaver`): atomic temp+rename to
`runs/checkpoints/<unitId>.json` (payload `{ workflowRunId, savedAt, checkpoint }`), a history line to
`<unitId>.jsonl`, and a JSONL event. The runner awaits `onEvent`, so the checkpoint is on disk before
the next superstep starts.

`runUnit()` reuses the same workflow graph and the same agent/tool registration in every process:
no checkpoint → `runner.run(workflow, { input: unit })`; checkpoint present →
`runner.resume(workflow, { input: checkpoint.state.input }, { checkpoint })`.

Observed on `node scripts/crash-test.mjs` (`evidence/crash-test.txt`, exit 0):

- **Scenario A — SIGKILL before mutant 2/3** (`--crash-at probe:2`, self-`SIGKILL`):
  - child died with signal `SIGKILL`; `u-02` had 1 mutant recorded; `u-01` was already merged.
  - resume: `resume u-01: merged — completed, skipped (checkpoint not read, no step re-run)`;
    `resume u-02: checkpoint found — resuming from it`;
    `probe u-02 pass 1: resuming — skipping 1/3 mutant(s) already recorded`;
    `carried over [input, scout, author, author_tests, plan_mutants, adversary]`,
    then `probe` re-ran and continued.
  - counters after resume: `u-02` CLI calls = 2 (pass 1 + bounce pass 2; pass 1 was **not** re-run),
    6 mutant runs with no `(pass, id)` repeated, final `phase=merged`, `probe.results.length=3`.
- **Scenario B — SIGKILL while the CLI session is in flight** (`--crash-at author`, external killer
  process, CLI delay 3 s): the in-flight Author step re-runs (pass 1 never finished); the orphaned
  CLI can only rewrite its own `pass1` file. Total CLI calls = 3 (1 orphan + pass 1 again + pass 2),
  final `phase=merged`.
- `sweepStaleSessions("…")` on the next start marks the dead process's `running` session `failed`
  before we look for a `succeeded` session for that pass. That is what makes the Author idempotent:
  a succeeded session for `(unitId, pass)` in `FileSubagentSessionStore` is reused, and the CLI is
  not re-run (this path was exercised when a crash landed after the CLI finished).
- We pass `journal: false` to `AgentWorkflowRunner`. Cookbook 39 leaves the journal off and warns
  `[OMEGA_WORKFLOW_TOOL_JOURNAL_ABSENT]`; with a journal, resume *refuses* a "started" non-idempotent
  tool instead of re-entering it. Night Proof's tool steps are re-entrant by construction, and the
  Adversary's re-entry (skip recorded mutants) is the intended behaviour, so the journal is off
  explicitly rather than left absent.
- Graph fingerprint: docs and source say a checkpoint carries a `graphFingerprint`; resuming under a
  changed graph throws `WorkflowGraphChangedError` unless `allowGraphChange: true`. We did not mutate
  the graph between crash and resume; for the hackathon, **freeze the workflow definition before the
  6 h run** (or pass `allowGraphChange: true` deliberately and re-verify).

## 5. Supervised CLI worker + delegated-worker admission

`author_tests` in `src/tools.ts`:

1. `SubagentSupervisor({ store: new FileSubagentSessionStore(runs/subagent-sessions.json), supervisorId: "night-proof-author" })`
   (fixed supervisor id, per the design).
2. `await supervisor.sweepStaleSessions(...)`, then look for a `succeeded` session with
   `metadata.unitId === unitId && metadata.pass === pass` → skip the CLI and reuse its JSON result.
3. Otherwise `createShellSubagentProfile({ id: "fake-tirion", command: process.execPath,
   args: [fake-tirion.mjs, worktree], env: { SPIKE_EFFECTS }, timeoutMs: 120_000 })`,
   `new LocalSandbox({ mode: "local", root: worktree, inheritEnv: false })`,
   `supervisor.start({ task: JSON.stringify({ unitId, pass, testFile, instruction }), profile, sandbox,
   metadata: { unitId, pass, role: "author" }, parent: { agentId: "author" } })`, then `supervisor.wait(id)`.
4. The worker's stdout JSON is parsed and stored as `author.cli` — treated as a self-report only; the
   Adversary's mutant run is the evidence.
5. Gotcha: with `inheritEnv: false` the worker gets only `PATH/HOME/TMPDIR` plus the profile's `env`.
   A test harness env var (`FAKE_TIRION_DELAY_MS`) silently vanished until added to the profile env.

Cookbook 53 flow (`node scripts/admit-worker.mjs`, `evidence/admit-worker.txt`):

```
admission: passed ready=true (exit 0)
  gate manifest: passed
  gate lane_policy: passed
  gate redaction: passed
  gate delegated_work_execution: passed
  gate worker_pool_receipt: passed
  gate worker_pool_eval: passed
  gate no_forbidden_substrings: passed
run: session succeeded; patch greet.sh +1 -1
check: sh greet.sh World -> "Hello, World" (passed)
review: approved (exit 0)
merge: merged (exit 0)
rest: ready (exit 0)
patch-release-gate: consolidated (exit 0)
DELEGATED-WORKER ADMISSION OK
```

The manifest uses `command: process.execPath`, `args: ["../fake-tirion.mjs"]` (relative args start from
`--cwd repo`), `capabilityRefs: ["code_edit","shell"]`, and `--cwd repo` on the CLI commands. Note
`--cwd` works even though the short `--help` for `code-worker-admit` does not list it.

Security note from the docs we rely on: the worker runs with your file access; `LocalSandbox` is not
shell-confining by default, and the worker starts from a minimal environment unless `--inherit-env`
or `--pass-env` is used. Keep secrets out of profiles; pass only what the CLI needs.

## 6. Nightly window

`src/schedule.ts` + `src/shift.ts`:

- Schedule: `{ scheduleId: "night-proof-shift", taskId: "shift", cadence: "daily",
  lastRunAt: "2026-12-20T19:00:00.000Z", epochPrefix: "shift",
  metadata: { windowStartIst: "00:30", windowEndIst: "07:00", windowMs: 23_400_000 } }`.
  19:00 UTC = 00:30 IST; `daily` is a 24 h interval anchored on `lastRunAt`, so the next due time is
  2026-12-21T19:00:00Z = 2026-12-22 00:30 IST.
- `tick({ now })` calls `runDueOmegaDurableTaskSchedules` **twice at the same `now`** (dedupe proof),
  then `new DurableRunWorker({ controller, workerId: "night-proof-cron" }).run()`, then advances
  `lastRunAt` to the newest succeeded run's `metadata.durableTaskScheduleDueState.nextRunAt`
  (read from the schedule file under the runs root).
- `resolveRun(plan)` returns the Reporter wearing the cron hat (`reporter-shift`, same role, one extra
  tool `open_shift_window` that the in-workflow Reporter never gets) with input
  `{ input: JSON.stringify({ epochId, window, instruction }) }`. `RunInput.input` must be a string, so
  the structured payload is serialized.
- `open_shift_window` → `runShift({ epochId, windowMs })`: reads the queue, skips units whose state is
  terminal, checks the window deadline and `runs/KILL_SWITCH`, runs each unit through `runUnit()`
  (resuming from checkpoints), writes `runs/shifts/<epoch>.json` and `runs/reports/<epoch>.md`.
  A cached `complete` summary is returned for a repeated epoch (idempotent).
- Observed (`evidence/schedule-live.txt`, live model, 62.4 s for the shift):
  `plan #1: queued=1 alreadyQueued=0 skipped=0` → `plan #2: queued=0 alreadyQueued=1 skipped=0`;
  `worker: run durable_run_… succeeded — Shift shift-20261221T190000Z is closed …`;
  `lastRunAt 2026-12-21T19:00:00.000Z; next due 2026-12-22T19:00:00.000Z`;
  `u-01 merged / u-02 merged / u-03 needs-human`; morning report written.
- Recipe 41's CLI equivalent (`omega durable-task due-run --spec omega.agent.json --schedule-file …`
  then `omega worker`) is present in the installed CLI; this spike used the library calls so the
  scheduled agent could run the fleet tool in-process. If the 6 h run is driven by a long-lived
  process, keep `DurableRunWorker` + `recoverStaleAfterMs` in that process (or `omega worker --watch`).

## 7. Re-run commands

```bash
cd /opt/data/night-proof/lab/omega-spike
node scripts/verify-apis.mjs
npx tsc -p tsconfig.json
node src/cli.ts run --mode live                       # full 3-unit live run (~58 s)
node scripts/crash-test.mjs                           # CRASH-RESUME OK
node scripts/admit-worker.mjs                         # DELEGATED-WORKER ADMISSION OK
rm -rf runs-schedule-live-evidence
node src/cli.ts schedule --now 2026-12-21T19:00:30Z --mode live --root runs-schedule-live-evidence
node src/cli.ts inspect
```

Add `--mode scripted` for keyless/deterministic runs. `--root DIR` isolates all durable state.
Live mode reads `/opt/data/auth.json` → `providers.nous.agent_key` / `inference_base_url` at process
start and never prints the key; `--mode live` fails fast with a clear message when the key is absent.
`--mode auto` (default) picks live when the file is present, else scripted with a printed reason.

## 8. Pitfalls found (the ones that cost time)

1. Package names/version skew: npm `@future-agi/omega-core` is 1.9.0 while the clone is 1.8.2. Pin
   1.9.0 and re-check API signatures against the installed `.d.ts`, not the cloned source.
2. `scriptedModel` / `functionModel` / `lastToolOutputs` live under `@future-agi/omega-core/testing`.
3. Agent steps receive a JSON message for object inputs; tool steps receive rendered templates. A
   missing `nodes.x` in a template is `null`, not an error (useful for `feedback` on pass 1).
4. Routing conditions on tool steps need `output.content.<field>`; conditions on agent steps use
   `output.content`. `AgentWorkflowCondition` supports `equals`, `exists`, `truthy`, `gt/gte/lt/lte`,
   `all`, `any`, `not`; it compares JSON strictly (`"2"` ≠ `2`) unless `coerce`/`ignoreCase`.
5. `defineWorkflow` rejects cycles not closed by a loop edge and rejects a decision node with outgoing
   edges but no branch/fallback. A tool step that is the loop source needs a `fallback` edge for
   "loop ended without `until`".
6. `AgentWorkflowRunner` needs the agents registered (`agents: [spec…]`) even when `defineWorkflow`
   already carries them; use the same list in every process or resume fails.
7. `ToolDefinition.execute` results must be JSON values. Typed interfaces without index signatures
   (`MutantSite[]`, your own `Record`-free interfaces) fail the `JsonValue` generic; return plain
   object literals or cast once.
8. `LocalSandbox` needs `mode: "local"`; `inheritEnv: false` strips everything not in `profile.env`.
9. `SubagentSupervisor.start` returns when the session is created; you must `await supervisor.wait(id)`
   and inspect `record.status` + `record.result.stdout` / `stderr` / `exitCode`. The session store is
   encrypted — use `list()/get()`.
10. Self-`SIGKILL` from a timer is unreliable if the awaited step blocks the event loop (our first
    "author crash" actually landed after the CLI finished). Use an external killer process for
    deterministic mid-step kills (the test does).
11. `FileDurableRunStore` receipts: `runDueOmegaDurableTaskSchedules` returns `{ counts, records, … }`
    directly. `resolveRun` input is `RunInput`, i.e. `{ input: string }`.
12. `omega` CLI entry: `omega.mjs`, not `bin`. `delegated-work --cwd` is real but hidden from short help.

## 9. What to port into the real Night Proof build

- Keep the graph and the re-entrant tool steps. Replace:
  - `author_tests` → `createShellSubagentProfile` pointing at Tirion headless
    (`--prompt @task.md --format result-json --timeout …`, `--resume` on retry). Write the task file
    into the worktree; keep the stdout JSON as self-report; keep the supervisor session id in state.
  - `plan_mutants` / `run_mutants` → ts-morph mutator restricted to ROR/LCR/boolean-literal on the
    covered lines; run only the new test file; keep per-mutant state + digest.
  - `gate_check` → `api/qualitygates/project_status?projectKey=…&pullRequest=…` + `api/issues/search`
    with backoff; `merge_pr` → `gh pr checks/merge`, re-reading PR state after merge; keep the
    idempotency checks (`rec.pr?.merged`, re-read before merge).
- Extend the unit record with `branch`, `pr`, `evidence[]`, per-mutant results (already there), and a
  `needs-human` reason; the morning report is generated from state (`writeMorningReport`) so it can be
  rebuilt after a restart.
- Replace the queue fixture with Scout's coverage + Sonar measures; keep `srcHash` per unit.
- For the 6 h run: one durable scheduled run per night that calls `open_shift_window`; size the queue
  ≥2× expected; enforce the 07:00 IST deadline and `KILL_SWITCH` inside `runShift`; heartbeat JSONL
  lines between units; `DurableRunWorker` with `recoverStaleAfterMs` if the worker can die.
- Keep attempt-scoped test artifacts and `sweepStaleSessions` on restart (both were needed here).
- Do not change the workflow graph during the run unless you pass `allowGraphChange: true`
  (checkpoint fingerprints). A pre-flight `omega workflow validate` style check is cheap insurance.

## 10. Blockers and limits in this environment

- No GitHub / SonarQube / Tirion credentials: the PR merge, Sonar PR gate and coding CLI are local
  stand-ins, clearly marked in `src/tools.ts`. The proof gate itself (baseline green, ≥1 mutant,
  all mutants killed) is real and enforced by `gate_check`; `SPIKE_GATE_FAIL=u-01` demonstrates the
  red-gate → `needs-human` path.
- Live model: `chatCompletionsModel` against `https://inference-api.nousresearch.com/v1`,
  model `deepseek/deepseek-v4.1-flash-1214`, key from `/opt/data/auth.json` at runtime. The key's
  `agent_key_expires_at` was `2026-12-21T11:58:13Z`; runs before that succeeded. After expiry, refresh
  `auth.json` (Hermes does this) or use `--mode scripted` — live mode fails fast if the file has no
  usable key. Cost/latency observed: 3-unit live run ~58 s, 5 agents/unit, 6–7 calls per unit.
- The scheduled agent must actually call `open_shift_window`; with the JSON input it did on the first
  try, but if a model only answers with text the durable run still succeeds and `tick` exits 1 with
  "scheduled run produced no shift summary". Treat that as a failed shift trigger (or add a
  deterministic check on the tool result before accepting the run).
- `fake-tirion.mjs` is a stand-in for Tirion, not a test of Tirion's flags (`--format result-json`,
  `--resume`, exit 75) — those still need a real Tirion run.
