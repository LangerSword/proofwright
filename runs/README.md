# runs/ — the unattended night-shift logs (Night Shift submission)

Two epochs, both on the **22–23 Dec 2026** hackathon window. Everything here was produced by the
fleet itself on the committed state roots (`runs-shift-1/` and `runs-shift-2/` at repo root hold the
full working directories: checkpoints, worktrees, queue, state; these copies are the logs and reports).

## shift-1 — `night-shift-1` (6 h 40 m window, 9 h 32 m continuous event span)

| File | What |
|---|---|
| `shift-1/console.log` | human-readable transcript, incl. both live SIGKILL crash-resume demos |
| `shift-1/events.jsonl` | append-only event log (5,490 events, `shift.start`, `author.done`, `pr.opened`, `baseline`, `mutant`, `probe.done`, `gate`, `merge`, `report.line`, `shift.heartbeat`, `shift.complete`) |
| `shift-1/report.md` | the morning report written at window close (07:42 IST) |
| `shift-1/summary.json` | machine summary: window 19:32:19Z → 02:12:19Z (400 min), 367 attempted, 102 merged, 265 needs-human, 0 rejected |

**How the ≥6 h unattended requirement is visible in the log:** first event
`2026-12-22T16:39:40.926Z`, last event `2026-12-23T02:12:20.366Z` → **9 h 32 m continuous**
unattended (`shift.start` at 16:42:03Z, relaunched twice by us after two deliberate SIGKILLs,
final window 19:32:19Z → 02:12:19Z = **6 h 40 m**). The two pull-the-plug tests are real:
`[crash-demo-2] 2026-12-22T19:32:13Z SIGKILL -> pids: 7408 (unit np-src-geometry-vector-L26-L29 at
superstep 4)` followed by `resuming from after_superstep checkpoint at superstep 4` and PR #56
merged. Events: `grep crash-demo-2 shift-1/console.log`.

```bash
head -1 shift-1/events.jsonl | grep -o '"ts":"[^"]*'
tail -1 shift-1/events.jsonl | grep -o '"ts":"[^"]*'
grep -E "crash-demo-2|resuming from" shift-1/console.log
```

## shift-2 — `night-shift-2` (4 h, `--parallel 4`)

| File | What |
|---|---|
| `shift-2/console.log` | transcript, incl. `fan-out enabled — 4 units in parallel (own worktree, branch and PR each)` |
| `shift-2/events.jsonl` | 5,376 events, 00:01:00Z → 04:01:00Z |
| `shift-2/report.md` | morning report written at 09:31 IST |
| `shift-2/summary.json` | window 00:01:00Z → 04:01:00Z (240 min), 181 re-tried, 161 merged, 20 needs-human |

`night-shift-2` re-ran the 181 units left over from shift 1 (after the endpoint regression at 22:03
UTC and the loopback-proxy fix) — 161 merged.

## Totals across both epochs

**264 units proven & merged** (PR #1 … #283, one `test/proofwright/*.test.ts` per PR after mutation
proof + SonarQube Cloud PR gate OK) · **1,757 tests** by Tirion · **754 mutants injected, 646
killed, 0 invalid** · **103 parked needs-human, 0 rejected** · target `main` now passes 1,920 tests
in 281 files with a clean `tsc` and SonarQube main gate **Passed** (A/A/A, 93.3 % coverage).
