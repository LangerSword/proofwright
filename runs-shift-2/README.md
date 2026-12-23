# runs-shift-2 — the 4 h `--parallel 4` epoch (night-shift-2)

Committed evidence for the second epoch (23 Dec 2026, 00:01:00Z → 04:01:00Z = 05:31 → 09:31 IST).
Large working dirs (`worktrees/`, `mutants/`, `checkpoints/`, `subagent-sessions.json`) are
gitignored; the log files are force-added.

| File | What it is |
|---|---|
| `2026-12-23.jsonl` | event log for 181 re-tried units (229 `author.done`, 469 `mutant`, 179 `pr.opened`, 162 `gate`, 161 `merge`) |
| `console.log` | console transcript, including `fan-out enabled — 4 units in parallel` and the final per-unit list |
| `reports/night-shift-2.md` | morning report written at window close (09:31 IST) |
| `shifts/night-shift-2.json` | summary: 4 h window, 181 attempted, 161 merged, 20 needs-human, 0 rejected |
| `state.json`, `queue.json`, `report-lines.jsonl`, `effects.jsonl` | durable state + queue + chronicler lines + tool-side effects |

Context: units re-tried here are the 181 that `night-shift-1` parked (172 author sessions killed by
the endpoint's parallel-tool-call HTTP 400, 3 gate timeouts, 6 weak tests). The loopback proxy fix
(`src/workers/llm-proxy.ts`) unblocked them; 161 merged after the SonarQube Cloud PR gate reported OK
(e.g. PR #283 for `np-src-validators-port-L21-L21`). Unique merges across both epochs: 264.
