# Proofwright role-prompt pack — how to assemble

Five role prompts, one per fleet member. Each is self-contained and built the way Hermes builds its system prompt: a frozen core, then load-on-demand playbook, then a volatile state digest last.

| File | Role | Handoff out |
|---|---|---|
| `scout.md` | coverage + Sonar measures → ranked queue | `{unitId, file, startLine, endLine, uncoveredLines, srcHash, rank}` |
| `author.md` | Tirion writes tests in a worktree → branch + PR | `{unitId, branch, pr, commit, tirionSessionId, cost}` |
| `adversary.md` | inject mutants → kill attestation | `{unitId, mutants[], killRate, verdict}` |
| `gatekeeper.md` | SonarQube PR gate → merge or park | `{unitId, gateStatus, sonarFindings, outcome ∈ {merged, parked}}` |
| `reporter.md` | JSONL → morning report + playbook patch | `{report, events, merged, needsHuman, rejected, playbookPatch}` |

## Composition rules (do not break these)

1. **Frozen core is frozen.** Everything above `## State digest` (and the playbook section) is composed once per session/checkpoint and never re-rendered mid-unit. Only the digest changes.
2. **State digest is volatile and last.** Fill `{{...}}` from `state.json` at the phase boundary. Never paste the digest into the frozen core.
3. **Playbook is an index, not a manual.** Keep the bullets as pointers (`skill_view(name=…)`, `PROOFWRIGHT.md`, `runs/queue.json`). Bodies load on demand.
4. **One retry on the schema.** The composer validates the final response against the Handoff-out schema once; on failure it appends the validation errors verbatim and re-asks (Hermes: `agent/subagents/output_schema.py:3-7`). The raw text is never discarded — it is the "self-report" that still needs checking.
5. **`{{...}}` slots**: `phase`, `attempt`, `shiftWindow`, `scanCount`, `queueRemaining`, `coveragePct`, `sonarProjectKey`, `unitId`, `branch`, `pr`, `tokenBudget`, `tirionOutcome`, `tirionSessionId`, `round`, `mutantsDone`, `mutantsPlanned`, `lastVerdict`, `pollCount`, `gateStatus`, `fixRound`, `merged`, `date`, `shiftEnd`, `eventCount`, `lastEventAt`, `webhookStatus`.
