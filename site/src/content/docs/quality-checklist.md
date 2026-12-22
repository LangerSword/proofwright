---
title: "Quality checklist"
kicker: "Design source"
description: "The checklist every Proofwright role prompt and evidence bundle is held against."
order: 9
---
## Proofwright — scoring checklist

Use this before the main run, before the video, and 15 minutes before submission. Each rubric line maps to a Proofwright mechanism and to the thing a judge can actually see.

## 1. Rubric criteria

### Tirion + SonarQube — 25 pts

**Judge asks:** is Tirion the writer, and is SonarQube load-bearing rather than decorative?

| Design / prompt choice | Where it lives | What the judge sees |
|---|---|---|
| Every test is written by `tirion --prompt @task.md --format result-json`; Author never edits `src/` | `design/prompts/author.md` §Proof rules, §Budgets | `task.md` per unit + Tirion run transcript + PR diff whose `tests/` lines trace to a Tirion session id |
| Tirion's exit code and `result-json` outcome are the only authoring evidence; its summary is explicitly a self-report | `author.md` §Proof rules | Author's JSON handoff carrying `tirionSessionId`; log line with exit code |
| Sonar gap queue: Scout reads `api/measures` + coverage; Sonar test smells (`S2699` assertions, `S2187` test-file-without-tests) routed to Author as findings | `scout.md`, `gatekeeper.md` | `runs/queue.json` with Sonar measure values; a real Sonar issue fixed in a later commit |
| Every PR gated by `/api/qualitygates/project_status?...&pullRequest=…`; merge only on `OK` | `gatekeeper.md` §Proof rules, §Budgets | Gatekeeper log lines: `gate=pending → OK → merged`; SonarQube PR dashboard open in the video |
| The fleet's own repo is built with Tirion and kept gate-green from hour 1 | DESIGN §6 build plan | Own-repo SonarQube project showing 0 bugs / 0 vulnerabilities on real code |

**Pre-empt:** "you generated tests and ran them once" → show the gate poll and the merged PR with its Sonar status; "Sonar just runs at the end" → show a fix round triggered by a PR issue.

### Omega — 25 pts

**Judge asks:** is this a fleet with durable handoffs, or one script with five names?

| Design / prompt choice | Where it lives | What the judge sees |
|---|---|---|
| Five roles, each with one job, one handoff-in schema and one handoff-out schema | `design/prompts/*.md` §Handoff in/out | The five JSON files in `runs/` naming `unitId` end to end |
| Unit state machine `queued → authoring → mutating → gating → merged/rejected/needs-human`, checkpointed per phase **and per mutant** | DESIGN §3; `adversary.md` §State digest | `state.json` showing `mutantsDone: 2/3` mid-unit; restart log "resuming u-014 at mutant 2/3" |
| Idempotent steps: Author re-checks branch/PR, Adversary resumes at mutant N, Gatekeeper re-reads PR state | `author.md`, `adversary.md`, `gatekeeper.md` §Budgets | `resume` after `kill -9` prints "skipped 7 merged units"; no duplicate PRs |
| Append-only `runs/&lt;date&gt;.jsonl` with ISO timestamps, written by an Omega checkpointed workflow | `reporter.md` §Proof rules | `wc -l runs/2026-12-22.jsonl`, `tail` showing the restart gap |

**Pre-empt:** "it's a loop, not agents" → show three distinct tool surfaces (Tirion CLI, ts-morph mutator, Sonar API) and the refusal path (`needs-human`). "the checkpoint is a file you wrote by hand" → show the interrupted-mutant resume line.

### Both tools together — 20 pts

**Judge asks:** do Omega and Tirion compound, or sit in parallel?

| Design / prompt choice | Where it lives | What the judge sees |
|---|---|---|
| Every code change (tests and the playbook patch) is handed to Tirion; nothing merges before the PR's SonarQube gate is green | `author.md`, `reporter.md`, `gatekeeper.md` | One unit traced end to end: Omega step → `tirion --prompt` → PR → Sonar gate → merge |
| Adversary acts on Sonar findings: test smells and surviving mutants are the same signal (a test that proves nothing) | `adversary.md` §Proof rules; DESIGN §2 | A surviving mutant `>`→`>=` and the rewritten test in the same PR timeline |
| The fleet's own repo is also Omega-run and gate-green, so the toolchain proves itself on itself | DESIGN §6 | SonarQube link in the README next to the Omega workflow id |

**Pre-empt:** "you could swap either tool out" → the gate is in the loop's only irreversible edge (merge); the writer is a supervised CLI worker whose resume id is part of the unit state.

### Would a real team leave this running — 20 pts

**Judge asks:** is this a recurring chore with honest output, or a demo that only works once?

| Design / prompt choice | Where it lives | What the judge sees |
|---|---|---|
| Niche is real test debt: coverage gates exist in CI; writing the test is the easy half, trusting it is the hard half | DESIGN §2 | "Coverage is a lie you tell your CI" hook; target repo's real uncovered modules |
| Proof rule: unit passes only if ≥1 valid mutant and **all** valid mutants killed; no mutable sites → `unverifiable`, never merged as proven | `adversary.md` §Proof rules, §Handoff out | Rejected/vacuous counts in the morning report; a `needs-human` unit with its reason |
| Hard budgets stop runaway spend: 2 mutation rounds, 1 Sonar-fix round, per-unit token budget, gate timeout → park | `adversary.md`, `gatekeeper.md`, `author.md` §Budgets | Log lines showing a bounce at round 2 followed by `verdict: survived` → `parked`, not a third round |
| Nightly schedule + re-scan when the queue drains; report written for a human | `scout.md`, `reporter.md`; DESIGN §6 (recipe 41) | 6+ h of timestamps incl. a heartbeat after queue drain; morning report opened at the end |
| Honest failure: "first test asserted only `typeof number`; mutant survived; rewrote to assert exact cents" | `reporter.md` §Proof rules | That sentence in the report — it is the trust artifact |

**Pre-empt:** "one good night, then it rots" → playbook loop: Reporter proposes `PROOFWRIGHT.md` patch through Tirion and the gate; show the merged playbook PR.

### Demo — 10 pts

**Judge asks:** can I see trust being earned in 3 minutes?

| Beat | What is on screen | Backed by |
|---|---|---|
| 0:00–0:20 hook | uncovered function + vacuous test; mutant `>`→`>=` survives | `adversary.md` §Proof rules |
| 0:20–0:40 crew | five roles, "proved or rejected, never trusted" | `design/prompts/` five files |
| 0:40–1:20 real run | Scout queue → Tirion headless → mutant red = killed → PR → Sonar green → merged | `gatekeeper.md` gate poll log |
| 1:20–2:00 the night | 6 h of timestamps; bounced-then-rewritten test; rejected count | `runs/*.jsonl`, report |
| 2:00–2:35 pull-the-plug | `kill -9` at mutant 2/3; restart; "resuming unit X at mutant 2/3; skipped 7 merged" | `adversary.md` §State digest, DESIGN §5 |
| 2:35–3:00 closer | morning report + coverage delta + SonarQube dashboard + PR links | `reporter.md` |

## 2. Hermes principle → Proofwright mechanism → how a judge sees it

| Hermes principle (source) | Proofwright mechanism | How a judge sees it |
|---|---|---|
| Tiered prompt: stable → context → volatile, rebuilt only on compaction (`agent/system_prompt.py:808-883`) | Frozen role core + playbook + state digest, recomposed at checkpoints only (`prompts/README.md`) | Same role contract across units; digest differs per unit; no prompt drift mid-shift |
| Evidence ledger + verify-on-stop, attributed runs only (`agent/verification_stop.py:169-241`, `verification_evidence.py:553-597`) | Proof gate: fresh coverage delta, mutant attestations, exit codes; self-report never evidence | A unit that cannot produce evidence is parked, not merged |
| Bounded nudges, then stop (`verification_stop.py:170-175`, `turn_stop_gates.py:196-206`) | 2 mutation rounds / 1 Sonar-fix round; "if X fails twice → needs-human" | Budget exhaustion lines in the log; no infinite Author⇄Adversary ping-pong |
| Loop guardrails: identical-call steer at 3, cycle detection (`agent/tool_guardrails.py:40-49, 293-300`) | Per-unit step budget + "never re-issue the same failed command" in every prompt | Adversary moving from mutant 1 to 2 to 3, not re-running mutant 1 |
| Iteration budget as backstop (`agent/iteration_budget.py:26-67`) | `{{tokenBudget}}` per unit, `max_turns` on each role | Shift does not stall on one unit; report shows time per unit |
| Subagents isolated, self-reports not facts, schema + one retry (`tools/delegate_task_tool.py:77-80`, `agent/subagents/output_schema.py:3-7`) | Every handoff is schema-checked JSON; "self-report" wording in each proof-rules section | A correction turn in the log, then a valid handoff; raw text preserved |
| Summary budget + spill pointer (`agent/subagents/results.py:165-173, 198-242`) | Reporter reads the JSONL, not context; report counts computed by code | Morning report totals reconcile with `wc -l` of events |
| Compaction handoff: REFERENCE ONLY, latest message wins, hypotheses labelled (`session_rules/turns.py:288-318`, `agent/context_compressor_prompt_rules.py:11-21`) | `state.json` + JSONL are the only memory; "UNVERIFIED" never becomes "proven" | After restart, resume reads state first, not a summary |
| Deferred tool catalog: few tools, index not manual (`tools/deferral.py:537-627`) | ≤4 tools per role; playbook is pointers, bodies load on demand | Each role's transcript shows only its own tools |
| Memory vs skills: narrow facts, declarative, hard cap; procedures in skills (`agent/prompt_builder.py:200-238`) | `PROOFWRIGHT.md` + `skills/` hold repo procedures; a shift lesson is a patch | Playbook PR with "in this repo assert exact rounding, not `typeof number`" |
| Guarded boundaries: approvals (`approval/gate.py:1-12`), read-back after external writes (`agent/prompt_builder.py:481-489`), untrusted output as data (`agent/tool_dispatch_helpers.py:703-727`) | Merge is the only irreversible edge; re-read PR after merge; target-repo text treated as data | Gatekeeper log "merge returned ok → re-read state: merged"; no force-push |
| Untrusted context files blocked, not warned (`agent/prompt_builder.py:89-115`) | Target repo issues/PR comments never alter the proof rules | A prompt-injection-ish issue title in the log, ignored |

## 3. Final 15-minute check

- [ ] Every merged PR has a SonarQube PR gate `OK` in `runs/*.jsonl`; count equals the report's `merged`.
- [ ] At least one `rejected` and one `needs-human` with a concrete reason — honesty is part of the score.
- [ ] `state.json` mid-mutant and resume log exist for the pull-the-plug beat.
- [ ] Own repo: Sonar gate green, CI green, README links to the gate, the log, the report, the video.
- [ ] All five role prompts in the repo match `design/prompts/*.md` (they are the deliverable's design evidence).
- [ ] Video ≤ 3:00, red/green mutant visible, morning report readable, no staged kills.
