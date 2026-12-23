# Proofwright — design & idea for Night Shift 2026

Working name: **Proofwright** — "Coverage you can trust by morning."
Event: WeMakeDevs Night Shift (Sonar × Future AGI), Dec 17–23 2026, deadline Wed Dec 23, 23:59 IST (18:29 UTC).
Hard clock: the ≥6 h unattended run must start by Dec 23, 17:59 IST / 12:29 UTC.

---

## 1. The Hermes teardown (design spec)

Read directly from the Hermes source at `/opt/hermes` (MIT, Python). REA (`reverse-engineer-anything`) is a catalog skill for shipped binaries/Electron/APK/firmware and is not installed; for readable source, the teardown below is the real reverse engineering.

| # | Principle | What Hermes actually does (source) | What Proofwright does with it |
|---|---|---|---|
| 1 | **Tiered, cache-aware prompt assembly** | System prompt is assembled as ordered tiers — `stable` (identity, guidance, coding brief), `context` (project files, workspace), `volatile` (skills index, memory, timestamp, env hints) — built once, "never re-rendered mid-session", rebuilt only after compression (`agent/system_prompt.py:808-899`). | Every role prompt = frozen core (role, contract, proof rules) + repo playbook + volatile state digest (queue, current unit, attempt). Recomposed only at checkpoint boundaries. |
| 2 | **Skills as an index, not a manual; memory stays narrow** | Prompt lists only name + one-line description for ~40 skills; bodies load on demand. Memory is only "facts that apply to EVERY session", declarative, hard char budget, consolidate when full (`agent/prompt_builder.py:200-238`, `:1437-1532`). | Per-repo playbook (`PROOFWRIGHT.md` + `skills/`): test conventions, fixtures, known traps — indexed, loaded only by roles that need it. Lessons from each shift get patched back into it. |
| 3 | **Deferred tool catalog** | ~12 core tools in prompt; 17 more discovered via `tool_search → tool_describe → tool_call`. Guardrails treat those lookups as deterministic catalog queries (`agent/tool_guardrails.py:29-35`). | No role gets more than 4 tools. Scout: coverage JSON + Sonar measures. Author: Tirion + git + PR. Adversary: mutate + run test file. Gatekeeper: Sonar gate + `gh`. Reporter: runs/ + webhook. |
| 4 | **Verification ledger + verify-on-stop gate** | Evidence DB records fresh, *attributed* check runs. When the model tries to finish right after editing code without fresh evidence, a bounded nudge is injected; piped/unattributed runs don't count (`agent/verification_stop.py`, `agent/verification_evidence.py`). | **Proof gate.** A unit leaves verification only with fresh evidence artifacts: coverage delta for the new lines, mutant kill attestations, test exit codes. Tirion's self-report is never evidence. |
| 5 | **Bounded loops and budgets** | 3rd identical (tool, args, result) call becomes an in-result steer; A-B-A-B call cycles detected; per-agent iteration budget is the backstop (`agent/tool_guardrails.py`, `agent/iteration_budget.py`). | Hard caps per unit: 3 author passes (2 bounces), 3 mutation sites, time budget; a gate failure parks the unit (the Sonar fix round is not wired yet); on exhaustion → `needs-human` with reason and move on. No infinite Author⇄Adversary ping-pong. |
| 6 | **Isolated, resumable delegation** | Subagents get their own conversation/worktree, live log, summary budget, structured output with one validation retry, `action='continue'` on a finished child, recovery hints for abandoned units. Parent treats child summaries as self-reports (`agent/subagents/*`). | Author runs Tirion as a supervised CLI worker in a per-unit git worktree; `--resume` its session on retry; outcome validated from `--format result-json` (exit code, outcome), never trusted as proof. |
| 7 | **Checkpointed state and handoff summaries** | Compaction writes a "CONTEXT COMPACTION — REFERENCE ONLY" summary preserving planning state; sessions persisted and searchable; background results delivered between turns (`agent/context_compressor.py`, `agent/subagents/background.py`). | Per-unit state machine checkpointed at every phase boundary; append-only `runs/<date>.jsonl`; `resume` reads state first; the morning report is the handoff summary written for humans. |
| 8 | **Guarded boundaries** | Approvals for side-effecting calls, secret vault, untrusted tool output treated as data, redaction. | The only irreversible step is merge — Gatekeeper requires green SonarQube + passing tests; no force-push; kill-switch file; target-repo content treated as data (prompt-injection defense). |
| 9 | **Self-improvement loop** | `skill_manage` records and patches skills; a skill that failed is fixed before finishing; memory consolidated. | Reporter patches the playbook (through Tirion, gated by SonarQube) with the shift's lessons: "in this repo assert exact rounding, not `typeof number`". |

---

## 2. The idea: Proofwright — mutation-verified test crew

**Niche.** Everyone can generate tests; nobody trusts them. AI-written tests pass on the current code by construction — coverage goes up, confidence doesn't. Proofwright is the night shift that writes tests for uncovered code and *only keeps the ones proven to bite*: an Adversary agent injects a real bug (mutant) into the newly covered lines; if the new test still passes, the test is vacuous and gets sent back or thrown away.

One line: **"We don't count coverage. We prove it."**

Why this niche fits Night Shift:
- **It attacks the hackathon's stated hard problem** — "the hard part is trusting what they did while nobody was watching." The adversary is the trust mechanism.
- **SonarQube is load-bearing, not decorative** — gap queue comes from coverage + Sonar measures; Sonar test smells (`S2699` tests should include assertions, `S2187` test files without tests) are the exact pathology we're proving against; every PR is SonarQube-gated; the fleet's own repo is built with Tirion and kept gate-green.
- **A fleet is required, not bolted on** — writer and adversary must be different agents, with a gatekeeper between the work and main.
- **A real team would leave it running** — test debt is universal, coverage gates are already in CI, and the output is a PR with evidence attached.
- **Demoable in 3 minutes** — red/green mutant is visual and immediate.

---

## 3. Fleet blueprint

| Agent | Job | Tools | Output / handoff |
|---|---|---|---|
| **Scout** | Run coverage on the target repo, read SonarQube measures, build the ranked queue of uncovered regions ("units"); re-scan when the queue drains. | coverage JSON, Sonar API, fs | `runs/queue.json`: `{unitId, file, startLine, endLine, uncoveredLines, srcHash}` |
| **Author** | For one unit: in a fresh worktree, call Tirion headless to write tests only (never src), run them, commit, push branch `proofwright/<unitId>`, open PR. | `tirion --prompt @task.md --format result-json`, git, `gh pr create` | `{branch, pr, commit, tirionSessionId, cost}` |
| **Adversary** | Pick ≤3 mutable sites inside the newly covered lines; apply one mutant at a time in a temp copy (ROR `<`↔`<=`, LCR `&&`↔`||`, boolean literal flip); run only the new test file. Test fails = mutant killed. Test passes = survived → bounce with mutant diff. | ts-morph mutator, test runner, git restore | `{mutants:[{site, from, to, killed, digest}], killRate, verdict}` |
| **Gatekeeper** | Poll SonarQube PR gate (`/api/qualitygates/project_status?projectKey=…&pullRequest=…`); on failure fetch the PR's issues and park the unit as `needs-human` with them (the one fix round is not wired yet); merge only on OK. Re-read PR state after merge. | Sonar API, GitHub REST | `{gateStatus, sonarFindings, merged\|parked}` |
| **Reporter / Chronicler** | Append JSONL events; write the morning report; patch the playbook with lessons; post to Slack/Discord. | runs/, fs, webhook | `reports/<date>.md`, `runs/<date>.jsonl`, playbook diff |

**Per-unit loop (state machine):**
`queued → authoring → mutating → (bounce ≤2) → gating → (bounce ≤1) → merged | rejected | needs-human`

**Proof rule:** unit passes only if ≥1 valid mutant was injected and **all** valid mutants were killed; if a unit has no mutable sites, it is marked `unverifiable` and skipped (never merged as "proven").

**Omega implementation:** recipe 39 checkpointed workflow for the unit state machine; recipe 46 planner/solver/verifier pattern (Scout → Author → Adversary); recipe 52/53 to run and supervise Tirion as a CLI worker (`SubagentSupervisor`, `FileSubagentSessionStore`, fixed `supervisorId`); recipe 41 for the nightly schedule.
**Checkpoint per phase and per mutant** (so a kill mid-mutant resumes at mutant 2/3); idempotent steps (Author re-checks branch/PR first; Gate re-reads PR state; merge is idempotent).

**Crash-safety / pull-the-plug:** `state.json` map `unitId → {phase, attempt, branch, pr, mutants[], evidence[]}`; append-only `runs/YYYY-MM-DD.jsonl` with ISO timestamps; `resume` reads state, skips `merged`, resumes in-flight step. Omega re-runs the interrupted step, so every step must be re-entrant.

**6-hour run:** window 00:30–07:00 IST. Target queue sized 60+ units (sample lib ~30 modules at ~50% coverage, or a real fork with a rich gap list) so real work fills the shift; if the queue drains, Scout re-scans and the fleet continues to window end with heartbeat log lines. Expected 8–12 min/unit (Tirion 1–3 min, mutation runs ~1 min, PR gate 1–3 min).

**Morning report (also the Best Morning Report entry):**
```
PROOFWRIGHT — Morning Report, Dec 22
Shift 00:30–07:02 IST · 7 h 02 m unattended · 22 units attempted · 14 PRs merged · 3 needs-human · 5 rejected
Tests written 48 · proven by mutant kill 31 · rewritten after bounce 9 · parked unresolved 8
Mutants injected 71 · killed 58 · survived 13 (→ 2 rewritten, 1 discarded)
Coverage 54.8% → 62.3% (+7.5)
Merged: #12 roundHalfUp, #13 parseISOWeek, #14 prorateInvoice …
Needs you: async retry timer (needs fake timers) — PR #27 parked · locale collation depends on ICU build
What went wrong: first test for parseAmount asserted only `typeof number`; mutant `>`→`>=` survived; rewrote to assert exact cents.
```

---

## 4. Scoring alignment

| Criterion | Pts | How Proofwright earns it |
|---|---|---|
| Tirion + SonarQube | 25 | Every test and the fleet itself written through Tirion; SonarQube issues surfaced and fixed visibly; own repo gate green on real code; Sonar test smells routed to Tirion |
| Omega | 25 | 5 roles with handoffs; checkpointed per-phase/per-mutant state; no repeated work after restart; long unattended run with readable JSONL log |
| Both tools together | 20 | **Best tier literally:** Omega agents hand every code change to Tirion; nothing merges until the PR's SonarQube gate passes; Adversary acts on Sonar findings |
| Would a real team leave this running | 20 | Universal recurring chore; output is tests with proof attached; honest rejects; nightly schedule |
| Demo video | 10 | Mutant red/green is visual; pull-the-plug is one command; report is the closer |

Bonuses: Best Morning Report (AirPods 5 per member), best social post (Keychron), star Omega (HomeView draw).

---

## 5. Demo storyboard (≤3:00)

- 0:00–0:20 Hook: "Coverage is a lie you tell your CI. AI-written tests make it worse." Show an uncovered function + a vacuous test that survives `>` → `>=`.
- 0:20–0:40 The crew: Scout → Author → Adversary → Gatekeeper → Reporter; "proved or rejected, never trusted".
- 0:40–1:20 Real run: Scout's queue → Tirion headless writing a test → mutant injected → test goes red = killed → PR → SonarQube gate green → merged.
- 1:20–2:00 The night: 6+ h log timestamps; the test that survived and got bounced, then rewritten; rejected count.
- 2:00–2:35 Pull-the-plug: `kill -9` while mutant 2/3 runs; restart; log "resuming unit X at mutant 2/3; skipped 7 merged units"; finishes.
- 2:35–3:00 Morning report, coverage delta, SonarQube dashboard, repo links.

---

## 6. 48-hour build plan (from Dec 20 ~21:00 UTC = Dec 21 ~02:30 IST)

- **+0–4 h** — `proofwright` + `proofwright-target` repos; Omega + Tirion install; SonarQube projects; target GH Actions (tests + lcov + sonar scan); one Tirion headless test; one PR gate poll. **Gate check: our own repo scans clean.**
- **+4–14 h** — Scout + queue + state store + JSONL; Author; Adversary mutator + runners + bounce; Gatekeeper; dry-run 2 units end-to-end.
- **+14–22 h** — Omega checkpoints + `resume`; Reporter + morning report; pull-the-plug rehearsal; README; fix own SonarQube issues via Tirion.
- **+22–26 h** — Launch main run ~01:00 IST Dec 22 with a planned real kill at ~h2 and restart; run to ≥07:00 IST.
- **+26–34 h** — Morning report artifact; 3-min video; submit repo + SonarQube link + log + video + feedback form; X + LinkedIn posts. Land ~Dec 22 afternoon IST, >24 h buffer.

**Scope cuts if behind:** drop the sample-lib generation (use the smaller target), drop webhook delivery (report file only), keep Scout/Author/Adversary/Gate, keep 5 roles as workflow steps if Omega limits bite.

## 7. Risks & mitigations

- **Tirion cost/limits overnight** → cheap model, per-unit budget, `--timeout`, exit 75 retry, local Ollama fallback.
- **SonarQube PR analysis lag/NONE** → poll with backoff; timeout → re-trigger via empty commit; still NONE → `needs-human`, never merge blind.
- **Our own gate red** → scan from hour 1; zero-issue target; fix through Tirion (doubles as Tirion story).
- **Equivalent mutants (unfair survive)** → restrict operators to ROR/LCR/boolean-literal on newly covered lines; exclude tests from mutation; if mutants still survive after the final pass, park the unit as `needs-human` with the surviving mutant's diff (weak test *or* equivalent mutant) and report it honestly — never merge, never accuse the test blindly.
- **Flaky/slow target tests** → allowlist modules; per-run timeout; pin target repo.
- **Log shorter than 6 h** → queue 2× expected; window enforced to 07:00 IST; re-scan on empty queue.
- **Rules** → everything created inside the hackathon window (we are in it); no reused code; no staged demo — real kills, real restart.

## 8. Alternatives shelf

- **CVE Nightwatch** — reachability-aware vulnerability-patch crew (OSV/GHSA → Intel → Tirion upgrade → tests + SonarQube gate → morning brief). Strong "real team" fit; weaker SonarQube surface; Dependabot comparisons.
- **Contract Keeper** — OpenAPI/schema drift crew that updates consumers, SDKs and docs via Tirion, schema tests + SonarQube gate. Classy niche; heavier target setup; less natural overnight backlog.
- **A11y Night Shift** — axe-driven accessibility remediation crew. Great human-impact story; riskier build (browser + Playwright) and thinner SonarQube hooks.

## 9. References

- Hermes source: `/opt/hermes/agent/system_prompt.py`, `prompt_builder.py`, `verification_stop.py`, `verification_evidence.py`, `tool_guardrails.py`, `iteration_budget.py`, `subagents/`, `context_compressor.py`.
- Night Shift rules/scorecard: https://www.wemakedevs.org/hackathons/nightshift (and `/rules`, `/schedule`, `/resources`).
- Omega recipes 39 (crash-safe), 41 (nightly schedule), 45/46 (handoffs; planner/solver/verifier), 52 (supervise CLI workers), 53 (delegated worker admission).
- Tirion automation: https://www.tirioncode.com/docs/automation ( `--prompt`, `--format result-json`, `--timeout`, `--resume`, exit 75).
- SonarQube APIs: `api/qualitygates/project_status?projectKey=…&pullRequest=…`, `api/issues/search?componentKeys=…&pullRequest=…`.

## 10. Build update (what actually shipped)

- Implemented in `/opt/data/night-proof/fleet` (see its README): five Omega agent roles in a `defineWorkflow` graph with a real loop edge for the bounce; re-entrant tool steps; per-superstep checkpoints + per-mutant state; Tirion headless through Omega `SubagentSupervisor`; ts-morph mutator + Vitest runner; SonarQube/GitHub clients (cloud mode) and local gate stand-ins (local mode); morning report; Omega durable nightly schedule; crash-test script.
- Queue: built from the sample testbed's `coverage-final.json` (64 units at first; expanding to ≥350 so a real shift fills the 6-hour window).
- Live proof: one unit ran end-to-end with live Omega agents + real Tirion (33.6 s, 9 tests) → baseline green → 3/3 mutants killed → merged (first local run; the cloud runs later merged 264 PRs — see `VERIFICATION.md`).
- Discovery: the single-mutant unit `titleCase` (`<=`→`<` on a length-1 word) is an **equivalent mutant** — both branches return the same string, so no test can kill it. Fleet behaviour changed: mutants still surviving after the final pass now park the unit as `needs-human` (weak test *or* equivalent mutant) instead of calling the test vacuous. `rejected` is reserved for a test that fails on unmutated source.
- Everything runs with `PROOFWRIGHT_GATE=local` (proof gate real, Sonar/GitHub stand-ins) until credentials are wired; `PROOFWRIGHT_GATE=cloud` exercises real PR creation, SonarQube PR gate polling and GitHub merge.
