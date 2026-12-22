# Gates + Reporter — handoff notes

Package: `/opt/data/night-proof/lab/gates` (`@proofwright/gates`, TypeScript, vitest).
Scope built: SonarQube Cloud client, GitHub REST client (no `gh`), crash-safe per-unit state store, append-only JSONL log, morning report, lessons stub, demo.

**Verification status:** `npx tsc --noEmit` clean; `npx vitest run` → 4 files, **108 tests passed**; `npm run demo` regenerated the sample report. All API tests use mocked global `fetch`. **No live SonarCloud/GitHub call has been made** (no credentials here). Do not claim live verification in the submission until the checklist below is done.

## Files

| Path | What |
|---|---|
| `src/sonar.ts` | `createSonarClient` — PR gate, main gate, issues (one page + all pages), measures; typed errors; retry/backoff/timeout |
| `src/github.ts` | `createGitHubClient`, `parseRepo`, `findSonarQubeCheck`, `findSonarQubeStatus` — PR/checks/merge/labels/comments/refs/file/createPR |
| `src/state.ts` | `PerUnitState`, `StateFile`, `applyUnitEvent`, `StateStore`, `saveState`/`loadState` (atomic), `appendEvent`/`readEvents`, `shiftDateString` |
| `src/report.ts` | `generateMorningReport`, `extractLessons`, `formatLessonsForPlaybook` |
| `src/http.ts` | shared retry/timeout/Retry-After plumbing (injectable `fetch` + `sleep`) |
| `tests/*.test.ts` | 108 tests (sonar 29, github 39, state 23, report 17) + `tests/__snapshots__/report.test.ts.snap` |
| `demo/synthetic-run.ts`, `demo/generate-sample-report.ts` | builds a synthetic night through the real state machine; writes `demo/run/*`, `demo/sample-morning-report.md`, `demo/sample-lessons.md` |
| `README.md` | usage, exact endpoints/params, live-verification checklist |

Env names (never values): `SONAR_TOKEN`, `SONAR_HOST_URL` (default `https://sonarcloud.io`), `GITHUB_TOKEN`, `GITHUB_REPO` (`owner/name`). `projectKey` is always a call parameter; nothing hardcoded.

## Exact API params coded

Sonar (`Authorization: Basic base64("<SONAR_TOKEN>:")`):

- `getPRGateStatus({projectKey, pullRequest})` → `GET /api/qualitygates/project_status?projectKey=…&pullRequest=…`
- `getMainGateStatus({projectKey})` → `GET /api/qualitygates/project_status?projectKey=…` (no `pullRequest`)
- `getPRIssues({projectKey, pullRequest, page=1, pageSize=100})` → `GET /api/issues/search?componentKeys=…&pullRequest=…&resolved=false&p=…&ps=…` — **Sonar uses `p`/`ps`, not `page`/`pageSize`**; `ps` capped at 500.
- `getAllPRIssues({projectKey, pullRequest, pageSize=100, maxPages=40})` → loops `p=1..n` until `paging.total` covered; dedupes by `key`; returns `{issues, total, pages, truncated}`.
- `getMeasures({projectKey, metricKeys?, pullRequest?, branch?})` → `GET /api/measures/component?component=…&metricKeys=coverage,uncovered_lines,new_coverage,new_uncovered_lines[&pullRequest=…|&branch=…]` (both → `SonarConfigError`). Missing metric → `null`.

Gate statuses parsed strictly as `OK | ERROR | WARN | NONE` (case-insensitive); unknown/missing → `SonarParseError`. Retries: 408/429/5xx/network/timeout, default 3 retries, 500 ms base, 8 s cap, `Retry-After` honoured and capped; timeout 30 s/attempt. Errors: `SonarError`, `SonarConfigError`, `SonarTimeoutError`, `SonarNetworkError`, `SonarHttpError`, `SonarParseError`.

GitHub (`Authorization: Bearer <GITHUB_TOKEN>`, `X-GitHub-Api-Version: 2022-11-28`, `Accept: application/vnd.github+json`):

- `getPR` → `GET /repos/{o}/{r}/pulls/{n}`
- `listPRChecks({ref})` → `GET /repos/{o}/{r}/commits/{ref}/check-runs?per_page=100&page=n` (walks `total_count`; ref may be SHA or branch; `/` preserved)
- `getCombinedStatus({ref})` → `GET /repos/{o}/{r}/commits/{ref}/status`; `findSonarQubeStatus` matches `context`
- `findSonarQubeCheck` → pure; regex `/sonar(cloud|qube)?/i` on check name, app slug, app name; picks highest id
- `mergePR` → `PUT /repos/{o}/{r}/pulls/{n}/merge` body `{merge_method:'squash', sha, commit_title?, commit_message?}`; polls `GET /pulls/{n}` while `mergeable===null` (2 s × 10); `sha` defaults to polled `head.sha`; **pin it** from the gated head if the gate ran on a specific commit.
- `addLabels` → `POST /repos/{o}/{r}/issues/{n}/labels` `{labels:[…]}`
- `createPRComment` → `POST /repos/{o}/{r}/issues/{n}/comments` `{body}` — **not retried** (no duplicate comments)
- `createBranchRef` → `POST /repos/{o}/{r}/git/refs` `{ref:'refs/heads/<branch>', sha}`; 422 "already exists" → `GET /repos/{o}/{r}/git/ref/heads/<branch>` → `{created:false, sha: existing}`
- `getFile` → `GET /repos/{o}/{r}/contents/{path}?ref=…` (base64 decode; >1 MB/dir → `GitHubParseError`; 404 → `GitHubNotFoundError`)
- `createPR` (convenience, beyond the brief) → `POST /repos/{o}/{r}/pulls`; 422 "already exists" → `GET /pulls?state=open&head=owner:branch` → `{created:false}`

`mergePR` idempotency, in order: already `merged` → success, zero PUT; `2xx` → re-read PR and require `merged===true`; `405/409/422` → re-read first, if `merged===true` return success (`alreadyMerged`), else classify (`409` HEAD_CHANGED, `422` VALIDATION, `405` + `mergeable=false` CONFLICT, `405` retried up to `mergeAttempts`=3 then NOT_MERGEABLE). Retries for GET/PUT/label/ref POSTs; not for comments/PR creation. `403` rate-limit or `429` → `GitHubRateLimitError` with `resetAt`.

Git push/commit is deliberately out: Author uses the `git` CLI, then `createPR` (or `gh pr create`). Nothing shells out.

## State machine (as coded)

Phases: `queued → authoring → mutating → (bounce ≤2) → gating → (bounce ≤1) → merged | rejected | needs-human`, plus terminal `unverifiable`.

Events: `AUTHOR_STARTED`, `AUTHORED`, `MUTANT_RECORDED`, `MUTATION_PROVEN`, `MUTATION_BOUNCE`, `UNVERIFIABLE`, `GATE_PENDING`, `GATE_OK`, `GATE_FAILED`, `MERGED`, `ESCALATE`, `REJECTED`, `RESUMED`.

Counters: `attempt` (author passes), `proofRound` (current proof round; +1 on each re-authoring), `mutationRound` (bounces used, cap 2), `gateRound` (fix rounds used, cap 1).

Invariants enforced in `applyUnitEvent` (throw `InvalidTransitionError` with a code, persisted state untouched):

- `MUTATION_PROVEN` requires ≥1 mutant in the current `proofRound` and **all** killed (`PROOF_NOT_SATISFIED`).
- `MUTATION_BOUNCE` requires ≥1 surviving mutant in the current round; third failed round (mutationRound already 2) → `rejected`, no bounce.
- `MERGED` requires `gate.status === 'OK'` **for the current head** (`GATE_NOT_GREEN`); `AUTHORED` clears the gate snapshot, so a gate OK cannot leak across a rewrite. Also requires `pr`.
- `GATE_FAILED`: first → `authoring` (gateRound 1), second → `needs-human` + `parkedPr`.
- `MUTANT_RECORDED` only in `mutating`; `round` must equal `proofRound`; dedupe key `(round, digest∨site|from|to)`.
- Terminal phases reject further events (except idempotent replays / `RESUMED`).
- `data.reason` is only written to `unit.reason` when the transition is terminal (`MUTATION_BOUNCE` rejected / `GATE_FAILED` parked / `ESCALATE` / `REJECTED`), so a bounce does not leave a stale reason on an active unit.

Idempotent for resume: `AUTHOR_STARTED` from `authoring`, `AUTHORED` from `mutating`, `MUTANT_RECORDED` duplicate, `MUTATION_PROVEN` from `gating`, `GATE_OK`/`GATE_PENDING` same status, `MERGED` from `merged`, `REJECTED` from `rejected`, `UNVERIFIABLE` from `unverifiable`, `ESCALATE` from `needs-human`, and replays of `MUTATION_BOUNCE`/`GATE_FAILED` from `authoring` for the same round. The state test simulates a crash mid-mutation: save, drop store, reopen, `RESUMED`, duplicate mutant is a no-op, finish to `merged`.

`StateStore.open({runDir})` loads `state.json` if present (runId/date in the file win), else writes a fresh one. Atomic save: `<runDir>/.state.json.<pid>.<rand>.tmp` → `fsync` → `rename` → best-effort dir fsync. `loadState` returns `null` for ENOENT; corrupt JSON, unknown version, unknown phase → `StateParseError` (never silently resets).

JSONL: `<runDir>/runs/<YYYY-MM-DD>.jsonl`, one `{ts, unitId, role, event, data}` per line; `role ∈ scout|author|adversary|gatekeeper|reporter`; append = open `a` → write line → `fsync` → close, per-path in-process queue; `readEvents` missing → `[]`, torn last line skipped by default (`{onCorrupt:'throw'}` strict), invalid date/role/event rejected. `shiftDateString(date)` gives the IST YYYY-MM-DD to use for the run dir/file.

## Report contract

`generateMorningReport({state, events?, queue?, coverageBefore?, coverageAfter?, shiftStart?, shiftEnd?, timeZone?, dateLabel?, maxMerged?, maxNeedsYou?, maxWhatWentWrong?})` → markdown, exactly 8 lines, trailing newline:

1. `PROOFWRIGHT — Morning Report, Dec 22` (date from `shiftEnd` in the zone, `en-US`; omitted if no date)
2. `Shift 00:30–07:02 IST · 6 h 32 m unattended · N units attempted · N PRs merged · N needs-human · N rejected`
3. `Tests written N · proven by mutant kill N · rewritten after bounce N · rejected as vacuous N`
4. `Mutants injected N · killed N · survived N (→ N rewritten, N discarded)`
5. `Coverage 54.8% → 62.3% (+7.5)` (or `… n/a`)
6. `Merged: #12 roundHalfUp, #13 parseISOWeek, …` / `none`
7. `Needs you: label (reason) — PR #27 parked · …` / `none`
8. `What went wrong: <curated notes joined by " · ">` / `none`

Counts: attempted = phase ≠ `queued`; rejected = `rejected` + `unverifiable` (so attempted = merged + needs-human + rejected); merged = `merged`. Tests/mutants from per-unit counters/mutants. Sorts: merged by PR then unitId; needs-you by parked PR then unitId; notes by event `ts` then input order. Caps default 40 / 20 / 8 with `…`.

Survivor breakdown: `rewritten` = survivor in a round followed by another proof round; `discarded` = survivor in the final round of a rejected unit; explicit `mutant.resolution` wins. Demo therefore prints `13 (→ 10 rewritten, 3 discarded)`.

What-went-wrong source: `data.note` on `MUTATION_BOUNCE` / `GATE_FAILED` / `REJECTED` / `ESCALATE` / `UNVERIFIABLE` events, chronological, deduped. If no notes exist at all, derived from state bounces/terminal reasons so a state-only report is never blank. **Put a `note` on the events you want to see in line 8.**

Lessons: `extractLessons({state, events})` → one lesson per `(unitId, kind, round)` where kind is `mutation-bounce | gate-bounce | rejected | needs-human | unverifiable`; events give notes/reasons, state fills gaps and adds bounce records (so 3-round rejected units yield 3 bounce lessons + 1 rejected). `formatLessonsForPlaybook` → deterministic bullet stub for the Reporter→Tirion patch.

## Wiring notes for Gatekeeper / Reporter

Gatekeeper loop (per unit at `gating`):

1. Poll `getPRGateStatus({projectKey, pullRequest: pr})` with your own backoff until `OK`/`ERROR` or timeout.
2. If `NONE` past timeout → `store.transition(id, 'ESCALATE', {reason:'Sonar analysis NONE after N min'})`, comment + label `needs-human`; never merge. `GATE_PENDING {gate:{status:'NONE'}}` optional for the log.
3. If `ERROR`: `getAllPRIssues` → `GATE_FAILED {gate:{status:'ERROR', conditions, issueCount}, reason, note: <one-line summary for what-went-wrong>}`; first failure auto-bounces to `authoring` (Author gets the issues); second auto-parks with `parkedPr`.
4. If `OK`: `GATE_OK {gate}`; `mergePR({pullNumber, sha: pr.headSha})`; then `MERGED {pr, commit: result.sha, testsWritten/Proven/Rewritten/Rejected, costUsd}` (tests counts can be set on `MERGED`; they are stored).
5. `addLabels` / `createPRComment` with `{repo}` or `GITHUB_REPO`; the Sonar check name on a real PR still needs confirmation (see README checklist).
6. `WARN` is not mergeable: either fix-round like `ERROR` or `ESCALATE` — the client only reports it; policy is the Gatekeeper's. Default recommendation: treat as non-OK, `ESCALATE` (not a code failure).

Reporter loop: `appendEvent` for every step; `extractLessons` before/after report; `generateMorningReport` from `state` + `readEvents(runDir, date)` + `queue`; patch playbook with `formatLessonsForPlaybook` via Tirion; archive `state.json` + JSONL.

Event `data` conventions used by report/lessons: `MUTATION_BOUNCE {round, reason, note?, survived?}`, `GATE_FAILED {round, gate:{status, conditions, issueCount}, reason, note?}`, `REJECTED {reason, note?}`, `ESCALATE {reason, note?}`, `UNVERIFIABLE {reason}`, `MERGED {pr, commit}`, `GATE_OK {gate}`, `AUTHORED {branch, pr, commit}`. `note` is the only field that surfaces in line 8.

## Decisions / known deviations from DESIGN.md

- **Duration is computed, not copied.** 00:30–07:02 IST is 6 h 32 m; DESIGN's sample line says "7 h 02 m". The demo reports 6 h 32 m. If you want the literal DESIGN string, change the shift start to 00:00 or pass a different window — do not hardcode the text.
- **Survived breakdown.** DESIGN's `(→ 2 rewritten, 1 discarded)` does not add up to 13; our definition is explicit (see above) and the demo produces 10/3. Shape and totals match DESIGN; the parenthetical is data-derived.
- **Mutation bounce cap** = 2 rewrites, the third failed round is `rejected` (state sets `reason` default `tests remained vacuous after 2 rewrite rounds`).
- **Gate bounce cap** = 1 fix round, the second failure parks the unit as `needs-human` (not `rejected`), matching "PR parked" in the Needs-you example.
- **`MERGED` requires `GATE_OK` first** — if the Gatekeeper merges without calling `GATE_OK`, the transition throws `GATE_NOT_GREEN`. This is intentional proof-gate enforcement.
- **`unverifiable` counts under "rejected"** in the report line so the three buckets sum to attempted.
- **`mergePR` default SHA pin** is the polled PR head; pass `sha` explicitly if the gate was evaluated against a specific head.
- **`createPR`** is included as a convenience (beyond the requested list) so the Author need not use `gh`; `git` still handles commit/push.
- **Demo overrun guard:** `synthetic-run.ts` throws if unit work passes 07:02 IST or totals drift from the DESIGN sample; adjust `tick(...)` values if you edit specs.

## Live verification still needed (blocking submission claims)

1. Sonar token scope; real `projectStatus.status` values, `NONE`-before-scan timing.
2. `pullRequest` value is the PR number on SonarCloud; verify gate flips `OK` after scan (poll, never merge on `NONE`).
3. Issues `paging` shape and `ps=500` acceptance; `resolved=false` behaviour on the PR.
4. GitHub fine-grained PAT permissions: Pull requests RW, Contents R, Issues RW, Checks R, Commit statuses R.
5. Actual Sonar check-run name / app slug on the target repo (expected `SonarCloud Code Analysis` / `sonarcloud`), or legacy status context; wire `getCombinedStatus` if needed.
6. Throwaway-PR run of `mergePR`: mergeable polling, squash, 405-already-merged re-read, branch protection behaviour (`blocked` → 405 with mergeable true → `NOT_MERGEABLE`).
7. GitHub secondary rate limits during a long run (`resetAt` surfaced).
8. Sonar project key for our own repo (`getMainGateStatus`) and whether `SONAR_HOST_URL` must point at SonarQube Server instead of SonarCloud.
9. `GITHUB_REPO` target fork confirmation; `createPR`/`getFile` against it.

Nothing above has been executed against live APIs in this workspace.
