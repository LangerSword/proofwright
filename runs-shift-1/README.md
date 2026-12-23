# runs-shift-1 — the 6 h 40 m unattended night shift (night-shift-1)

Committed evidence for the Night Shift submission (large working dirs — `worktrees/`, `mutants/`,
`checkpoints/`, `subagent-sessions.json` — are gitignored; the log files are force-added).

| File | What it is |
|---|---|
| `2026-12-22.jsonl`, `2026-12-23.jsonl` | append-only event log: `shift.start`, `author.done`, `pr.opened`, `baseline`, `mutant`, `probe.done`, `gate`, `merge`, `report.line`, `shift.heartbeat`, `shift.complete` |
| `console.log` | human-readable console transcript (incl. the two live crash-resume demos at 18:45:01Z and 19:32:13Z) |
| `reports/night-shift-1.md` | morning report written at window close (07:42 IST = 02:12:19Z) |
| `shifts/night-shift-1.json` | machine summary: window 19:32:19Z → 02:12:19Z (6 h 40 m), 367 attempted, 102 merged, 265 needs-human, 0 rejected |
| `state.json`, `queue.json`, `report-lines.jsonl`, `effects.jsonl` | durable state + queue + chronicler lines + tool-side effects |

Timeline: epoch started 16:42 UTC (22:12 IST) on a previous launch, window restarted at 19:32:19Z
after the second live SIGKILL; the log spans 16:42→02:12 UTC continuously. 102 PRs merged in this
window (#1 … #111 range); 173 units parked when the model endpoint regressed at 22:03 UTC were re-run
in `../runs-shift-2/` after the loopback proxy fix.

Crash-resume evidence: `../evidence/crash-demo-live.md` (18:45:01Z) and
`../evidence/crash-demo-live-2.md` (19:32:13Z, resumes at superstep 4).
