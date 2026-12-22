# Live crash-resume demonstration #2 (mid-workflow, from a real checkpoint)

- SIGKILL sent at **2026-12-22T19:32:13Z UTC**
- shift pids killed: `7408 `
- in-flight unit: `np-src-geometry-vector-L26-L29` (checkpoint superstep 4, phase after_superstep: after the adversary plan, before the probe)
- shift processes alive 3 s after the kill: **0**
- relaunch: same command on the same durable root (`runs-shift-1`), no state edits
- shift process after relaunch: `21940`

Resume evidence from the console log:
```
[nf] checkpoint np-src-geometry-vector-L26-L29: after_superstep @ superstep 4, next [adversary]
[nf] shift night-shift-1: unit np-src-geometry-vector-L26-L29 — resuming from checkpoint
[nf] u np-src-geometry-vector-L26-L29: resuming from after_superstep checkpoint at superstep 4 (workflow run workflow_run_4965606d-38cc-4eae-b298-4671dffbdbc1)
[nf] checkpoint np-src-geometry-vector-L26-L29: after_superstep @ superstep 5, next [probe]
[nf] checkpoint np-src-geometry-vector-L26-L29: after_superstep @ superstep 6, next [gatekeeper]
[nf] checkpoint np-src-geometry-vector-L26-L29: after_superstep @ superstep 7, next [gate_check]
```
