---
title: "Product requirements"
kicker: "Product"
description: "The problem, the landscape, fourteen functional requirements, architecture, data model and the scoring map."
order: 2
---
## Proofwright — Product Requirements Document

| | |
|---|---|
| **Product** | Proofwright — a mutation-verified test crew that works the night shift |
| **Event** | WeMakeDevs Night Shift (Sonar × Future AGI), Dec 17–23 2026 [1] |
| **Version** | 1.0 — 21 Dec 2026 (requirements as written before the runs; post-run results: `VERIFICATION.md`, `GRADING.md`, `docs/real-data.json`) |
| **Status** | Shipped and run: 264 units proven & merged through the real SonarQube PR gate; 103 parked needs-human; see `VERIFICATION.md` |
| **Owners** | Proofwright team |
| **Companion docs** | `DESIGN.md` (design + storyboard), `docs/SECURITY.md`, `docs/verification-report.md`, `docs/hermes-deep-teardown.md`, `docs/rea-hermes-client.md` |

---

## 1. Summary

Proofwright is a five-agent fleet that runs overnight, writes tests for genuinely uncovered code,
and **proves each test bites** by injecting a real bug (a mutant) into the lines it covers. A test
that still passes while the code is broken is rejected. Nothing merges without the proof and a
green SonarQube PR gate. In the morning a human reads one honest report: what merged, what was
parked, and why.

One line: **"We don't count coverage. We prove it."**

## 2. Problem

Coverage is an easy metric to game, and AI test generation makes that worse: a generated test passes
on the current code by construction. It can assert `typeof x === 'number'`, touch every line, and
still fail to notice if a boundary flips. SonarQube's own test-smell rules catch the crudest form of
this — `S2699` ("Tests should include assertions") and `S2187` ("Test files should contain at least
one test") [18] — but a test with an assertion can still be vacuous.

Mutation testing is the established answer to "do the tests actually detect faults?" [16]. Tools such
as Stryker run a developer-initiated mutation campaign and report a mutation score after the fact;
Stryker supports JS/TS, C# and Scala with more than 30 mutators [14][15]. What none of them do is
**close the loop unattended**: find the gaps, write the tests, prove each one against mutants, bounce
the weak ones, and merge only what is proven and gate-green — by morning, without a human in the
middle. That is the gap Proofwright fills, and it is what Night Shift asks for: "pick a boring chore
developers hate … a small team of AI agents that does it overnight … the hard part is trusting what
they did while nobody was watching" [1].

The equivalent-mutant problem is real and unavoidable: a mutant can be syntactically different yet
behaviourally identical, and detecting equivalence is undecidable in general [17]. Proofwright does
not pretend otherwise — it parks a unit whose mutants still survive after the last pass as
`needs-human`, labelled *weak test or equivalent mutant*.

## 3. Research and landscape

| Area | What exists | What is missing → what we do |
|---|---|---|
| Hackathon brief | Night Shift: build with Tirion, run agents on Omega, SonarQube gate on main, ≥6 h unattended log, ≤3 min demo with pull-the-plug test [1][2] | Scoring explicitly rewards "agents hand every code change to Tirion and nothing merges until SonarQube passes it" [1] — we make that the product rule |
| Mutation testing tools | Stryker: 30+ mutators, JS/TS, C#, Scala; full-repo campaigns, mutation score report [14][15] | They measure your tests; they do not write them or triage them into PRs. Proofwright writes, proves, bounces and gates |
| SonarQube test smells | `S2699` tests should include assertions; `S2187` test files should contain a test [18] | Static smell ≠ behaviour. Proofwright's Adversary is the behavioural complement: assertions must **kill** a mutant |
| Research | Mutation testing surveyed for three decades [16]; equivalent mutants undecidable [17] | Tooling accepts the equivalent-mutant limitation; our fleet handles it with an explicit parked state rather than blaming the test |
| Agent runtime | Omega: durable workflows, checkpoints, CLI-worker supervision, schedules [9][10][7][8]; Tirion headless automation [6] | Nothing off-the-shelf is a proof-gated test crew; we assemble one from these primitives |

## 4. Users and jobs to be done

| User | Job | Success looks like |
|---|---|---|
| **Maintainer / tech lead** of a small TS team with a coverage gate | "Get real tests on the uncovered code without babysitting an agent" | By morning: merged PRs whose tests all kill their mutants; a short list of units that need a human |
| **Reviewer** | "Trust what happened overnight without re-running it myself" | Every merged PR carries the proof: baseline green, N killed mutants, SonarQube gate OK |
| **Judge / evaluator** | "See that the agents are genuinely autonomous and safe to leave running" | 6+ h log, crash-resume on camera, readable morning report, honest rejections |

## 5. Goals and non-goals

**Goals**

- G1 — A test is merged only if it is **proven**: green baseline, ≥1 valid mutant injected, all valid
  mutants killed.
- G2 — The shift runs **unattended**: 367-unit queue, per-unit budgets, crash-safe checkpoints,
  no repeated work after a restart.
- G3 — **Every code change goes through Tirion**, and **nothing merges until SonarQube passes**.
- G4 — The morning report is **honest**: merged, parked, rewritten, and what went wrong.
- G5 — Score well on the Night Shift rubric [1] and be demoable in three minutes.

**Non-goals (v1)**

- Fixing bugs in production code (the Author writes tests only; src changes fail the pass).
- Replacing Stryker-style whole-repo mutation campaigns or a CI dashboard.
- A hosted multi-tenant service or web UI (CLI + repo artifacts + morning report only).
- Multi-language support beyond the target repo's runner (Vitest today).

## 6. User stories and acceptance criteria

1. **Queue from coverage.** *As a maintainer*, I point Proofwright at my repo and its coverage file,
   and it produces a ranked list of uncovered units.
   **Given** a `coverage-final.json`, **when** Scout runs, **then** the queue has one entry per
   contiguous uncovered range, each with a stable id and a source hash.
2. **Proven tests only.** *As a reviewer*, I want a test that fails when the code is wrong.
   **Given** an authored test, **when** the Adversary injects a mutant in the newly covered lines,
   **then** the unit is `proven` only if the test fails (mutant killed) for every valid mutant; a
   surviving mutant bounces the unit back to the Author, up to 3 passes, then parks it as
   `needs-human` — never merges.
3. **Tirion writes every test.** *As the hackathon judge*, I want to see Tirion doing the code work.
   **Given** an Author pass, **when** the CLI runs, **then** the test file is written by Tirion
   headless (`--prompt @file --format result-json`) under the supervisor, and any change outside
   `test/` is reverted and fails the pass.
4. **SonarQube gates the merge.** *As a reviewer*, I want the merge to wait for quality.
   **Given** a proven unit in cloud mode, **when** the Gatekeeper runs, **then** it polls the
   SonarQube PR gate until `OK`; a failure parks the unit with the failing conditions/issues; only
   `OK` reaches merge.
5. **Pull the plug.** *As a judge*, I want to kill it mid-job and see it resume.
   **Given** a SIGKILL before mutant 2 of 3, **when** the process restarts, **then** the completed
   units are skipped and the in-flight unit resumes at mutant 2 with no mutation re-run.
6. **Morning report.** *As a maintainer*, I want the truth in 10 seconds.
   **Then** the report states shift duration, units attempted/merged/needs-human/rejected, tests
   written/proven/rewritten/parked, mutants injected/killed/survived, merged PRs, needs-you list
   with reasons, and what went wrong.
7. **Keyless demo.** *As a judge without credentials*, I can run a fixture-mode shift and the crash
   rehearsal locally in under a minute.
8. **Nightly schedule.** *As a maintainer*, I want one shift per night, deduped if cron fires twice.

## 7. Functional requirements

| ID | Requirement | Acceptance |
|---|---|---|
| FR-1 | Build a unit queue from Istanbul/v8 `coverage-final.json` (LCov fallback), ignoring tests/config | 367 units from the testbed; unit ids validated (`src/safety.ts`) |
| FR-2 | Run a five-role Omega workflow per unit (Scout → Author → Adversary → Gatekeeper → Reporter) with branch/loop/fallback edges | graph in `src/workflow.ts`; loop edge caps at 3 passes |
| FR-3 | Author: Tirion headless in a per-unit worktree via `SubagentSupervisor`; attempt-scoped test files; succeeded-session reuse | live run wrote 9 tests in 33.6 s; succeeded-session reuse is covered by the spike's admission tests (not yet re-exercised in a live shift) |
| FR-4 | Adversary: ts-morph mutator (ROR/LCR/BOL) restricted to unit lines, ≤3 sites; mutant applied to a copy; Vitest run per mutant; invalid runs excluded | demo: 6 injected / 3 killed / 3 survived; live: 3/3 killed |
| FR-5 | Proof gate: baseline green; ≥1 valid mutant; all valid killed; no mutable sites → `unverifiable` | enforced in `run_mutants` + `gate_check` |
| FR-6 | Bounce: surviving mutant → new pass with feedback; after 3 passes → `needs-human` ("weak test or equivalent mutant") | live `titleCase` run: 3 passes → parked |
| FR-7 | Gate: local stand-in or cloud SonarQube PR gate poll + PR issue fetch; failure → `needs-human` | local simulated-fail test passes; cloud client mocked tests now live in `tests/gates/` (68 tests) |
| FR-8 | Merge: idempotent; cloud GitHub squash merge + re-read; local artifact | live local merge #101; merge idempotency covered by code path + gates tests |
| FR-9 | Durable state: `runs/state.json` atomic, per-superstep checkpoints, per-mutant results, append-only JSONL | crash rehearsal `CRASH-RESUME OK` |
| FR-10 | Shift runner: window loop, terminal-unit skip, kill switch, optional hold, morning report | 4-unit live shift; schedule tick in fixture mode |
| FR-11 | Nightly schedule via Omega durable-task (daily, dedupe, worker drain) | schedule test: plan #1 queued=1, plan #2 alreadyQueued=1 |
| FR-12 | Cloud branch/PR: per-unit branch, lease-protected push, one PR per unit | push path verified against a local bare repo; GitHub live unverified |
| FR-13 | CLI: `run`, `resume`, `shift`, `schedule`, `inspect`, crash-test script | README quickstart runs keyless |
| FR-14 | Fixture author mode for keyless rehearsal and crash tests | `PROOFWRIGHT_AUTHOR_MODE=fixture` |

## 8. Non-functional requirements

- **Security** — env-only secrets; key never in argv or settings files; token URLs redacted from
  logs; unit ids and paths confined (`safeJoin`, charset check); lease-protected pushes; merge is the
  only irreversible step and requires proof + gate; kill switch; MIT dependencies; `npm audit` clean.
  Full threat model: `docs/SECURITY.md`.
- **Reliability** — every tool step re-entrant; interrupted steps are safe to re-run; checkpoints are
  written before the next superstep; state writes atomic; a queue snapshot lets a transiently
  missing coverage file not kill a unit (learned from a live run).
- **Performance** — target ≥350 units; observed 33–80 s per unit live (plus bounces), which makes a
  6.5 h window real work, not a heartbeat.
- **Cost** — observed Tirion usage ≈ $0.005 per unit plus small Omega model calls; per-unit timeouts
  and pass caps bound spend.
- **Portability** — Node ≥22.18 runs the TS directly; everything is env-configured; default target is
  the bundled testbed; Linux/macOS (git + node only).
- **Observability** — JSONL event log per day, per-unit checkpoints log, state file, morning report.
- **Accessibility / i18n** — N/A for v1 (CLI + Markdown).

## 9. Architecture

```
                    ┌─────────────────────── Omega durable nightly schedule ───────────────────────┐
                    │  one shift per night (dedupe by epoch) → Reporter-shift → open_shift_window   │
                    └──────────────────────────────────────────────────────────────────────────────┘
   coverage-final.json ──▶ SCOUT (queue.json snapshot) ──▶ per-unit Omega workflow (defineWorkflow)
                                                               │
   ┌── AUTHOR (agent) ──▶ author_tests (tool) ──▶ SubagentSupervisor ──▶ Tirion headless ──▶ worktree test file
   │        ▲                                                        │  (--prompt @file --format result-json)
   │        │ feedback = probe output                                 ├─ commit (test/ only) ─▶ push (lease) ─▶ PR (cloud)
   │        │                                                         ▼
   ├── ADVERSARY (agent) ──▶ plan_mutants / run_mutants (tools) ──▶ ts-morph mutator + Vitest runner ──▶ kill/survive
   │        ▲  loop edge until proven|unverifiable, max 3 passes
   └── GATEKEEPER (agent) ──▶ gate_check (proof + SonarQube PR gate) ──▶ merge_pr (GitHub API) | reject_unit
                                                                          │
                                              REPORTER (agent) ──▶ chronicle ──▶ runs/reports/&lt;epoch&gt;.md + JSONL
```

Components: `src/core` (coverage, mutator, runner, prove), `src/gates` (sonar, github, git),
`src/workers` (Tirion wrapper + entry), `src/{workflow,tools,roles,shift,schedule,store,config,safety}.ts`.
Runtime: TypeScript on Node 26; Omega 1.9.0; Tirion 0.5.x; ts-morph 28; Vitest 4; SonarQube Cloud REST;
GitHub REST. Design lineage: Hermes teardown (`docs/hermes-deep-teardown.md`) and REA analysis of the
shipped Hermes clients (`docs/rea-hermes-client.md`).

## 10. Data model

- **Unit** — `{unitId, file, startLine, endLine, uncoveredLines[], srcHash}` (from coverage).
- **Per-unit record** — `{phase, author{passes, testFile, sessionId, instruction, cli}, probe{pass,
  baseline, sites[], results[], verdict, killRate, reason}, gate{status, issues, projectKey, mode,
  sonarStatus}, pr{number, branch, merged}, history[]}`.
- **Phases** — `queued → authoring → mutating → gating → merged | rejected | needs-human`.
- **Events** — append-only JSONL: `queue.refreshed, phase, author.done, author.skipped, baseline,
  mutant, probe.done, gate, merge, merge.skipped, report.line, pr.opened, shift.start, shift.heartbeat,
  shift.unit_failed, shift.complete`.
- **Morning report** — one Markdown file per epoch in `runs/reports/`.

## 11. Success metrics — Night Shift scorecard mapping

| Criterion | Pts | How Proofwright earns it | Evidence |
|---|---|---|---|
| Tirion + SonarQube | 25 | Every test and the fleet itself written through Tirion; Sonar issues surfaced and routed; own repo gate clean | live run: Tirion 33.6 s → 9 tests; `npm test` 38 pass; mock-tested Sonar client |
| Omega | 25 | 5 agent roles in an Omega workflow; checkpoints per superstep + per mutant; no repeated work; long-run readable log | crash rehearsal; 4-unit live shift (316 s); schedule tick |
| Both tools together | 20 | **Best tier**: every change via Tirion, nothing merges until SonarQube `OK`; proof gate enforced before gate_check | workflow + tools; `PROOFWRIGHT_GATE=cloud` path |
| Would a real team leave it running | 20 | Universal chore; proof attached; honest parks; nightly schedule | morning report sample; `titleCase` equivalent-mutant park |
| Demo video | 10 | mutant red/green, kill -9 / resume, report | storyboard in `DESIGN.md` §5 |
| Bonus | — | Best Morning Report; social post; star Omega | report generator; checklist |

## 12. Release plan

1. **Now (local mode, done)** — fleet integrated, 38 tests, live single-unit + 4-unit shift, crash
   rehearsal, 367-unit testbed, security hardening.
2. **Credentials (pending)** — GitHub PAT + target repo, SonarQube token + project key, LLM key;
   flip `PROOFWRIGHT_GATE=cloud`; smoke a single unit; verify PR creation, SonarQube PR gate poll,
   squash merge.
3. **The 6-hour run** — start by Dec 23 12:29 UTC at the latest; window 00:30–07:00 IST; planned
   real `kill -9` at ~hour 2 with resume; capture `runs/` log and morning report.
4. **Demo + submission** — 3-minute video, README, repo links, feedback form, social posts.
5. **After the hackathon** — CI smoke for cloud gate; optional page the Sonar issues into a fix
   round; lessons-patch PR to the playbook.

## 13. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Cloud path untested live | PR/gate call could fail on first real run | Clients unit-tested on mocked fetch; smoke one unit before the night; gate timeout parks unit, never merges blind |
| Equivalent mutants | Good tests look vacuous | Park after 3 passes with explicit reason; never merge, never accuse |
| Tirion permission asks / timeouts | Pass fails mid-shift | `allow-and-record`; timeouts; session reuse; unit → needs-human after failure |
| Worker not shell-confined | Host risk | Worktree + diff check; scoped tokens; run in disposable container for hostile repos |
| 6 h log too short | Disqualification | 367 units × ~60–80 s; window 6.5 h; `--hold` heartbeat after queue drains |
| Crash mid-run | Lost work / repeat | Per-superstep + per-mutant checkpoints; re-entrant steps; crash rehearsal |
| Prompt injection via repo | Agent hijack | Treat repo as data in role + Tirion prompts; diff check; no shell egress needed |

## 14. Open questions

- Which real OSS fork (if any) replaces the sample testbed for the submission run? (The testbed is
  allowed by the FAQ [1]; a fork adds credibility.)
- Should the Sonar fix round (1 allowed by design) be wired into the workflow loop, or left as a
  `needs-human` park for v1?
- Coverage delta in the morning report only makes sense in cloud mode (local merges do not change
  the target); do we compute it from `api/measures` in cloud mode?

## 15. Appendix — Hermes design lineage (reverse-engineered)

The fleet's operating rules come from Hermes, analysed two ways: source-level teardown of
`/opt/hermes/agent/*` (`docs/hermes-deep-teardown.md`) and **REA** static analysis of the shipped
Hermes clients — the web dashboard `/opt/hermes/hermes_cli/web_dist` and the desktop web bundle
`/opt/hermes/apps/desktop/dist-webapp` (`docs/rea-hermes-client.md`). Across both REA targets:
39 + 454 JS files, 481,810 + 2,611,057 AST nodes, 1,009 + 5,662 findings. The dashboard graph shows a
WebSocket route `/api/ws`, candidate RPC calls (`session.create`, `resume`, `file` get, `config.set`,
`model.options`) and `localStorage` persistence; the desktop bundle is a large renderer app whose only
observed persistence is `indexedDB` (Electron main/preload is outside this artifact). No `eval`,
`innerHTML` or `document.cookie` sinks were observed in the dashboard bundle. Together they support the
server-side design rule we ported: *treat every agent output as a proposal and verify at a boundary*.

Ported rules: tiered prompts (frozen core + playbook + state digest); verification ledger with
fresh, attributed evidence; verify-on-stop; bounded loops and budgets; isolated resumable workers;
checkpointed handoffs; narrow memory + indexed skills; self-improvement via skill patches; read back
after external writes; honest blockers over invented results.

## Sources

[1] https://www.wemakedevs.org/hackathons/nightshift
[2] https://www.wemakedevs.org/hackathons/nightshift/rules
[6] https://www.tirioncode.com/docs/automation
[7] https://github.com/future-agi/omega/blob/main/examples/cookbook/52-supervise-cli-subagents
[8] https://github.com/future-agi/omega/blob/main/examples/cookbook/53-delegated-worker-admission/README.md
[9] https://github.com/future-agi/omega/blob/main/examples/cookbook/39-crash-safe-workflow/README.md
[10] https://github.com/future-agi/omega/blob/main/examples/cookbook/41-nightly-scheduled-agent/README.md
[14] https://stryker-mutator.io
[15] https://stryker-mutator.io/docs/mutation-testing-elements/supported-mutators
[16] https://ieeexplore.ieee.org/document/5487526
[17] https://mutationtesting.uni.lu/theory.php
[18] https://community.sonarsource.com/t/s2699-and-s2187-ava-tests-are-not-recognized-false-positives-on-every-ava-test/192134
