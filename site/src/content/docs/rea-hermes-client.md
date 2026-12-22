---
title: "REA on the Hermes clients"
kicker: "Research"
description: "Static reverse-engineering of Hermes' shipped web dashboard and desktop web bundle, with evidence ids and limitations."
order: 7
---
## REA notes — static analysis of the shipped Hermes clients

Tool: REA (`npx -y rea-agents@7.1.0`, skill `reverse-engineer-anything`, CLI path — no MCP registration
needed for JavaScript applications). The Hermes server is readable Python source, so REA is not the
right tool for the agent core (see `docs/REA-notes.md`); it *is* the right tool for what Hermes ships
to users: the compiled dashboard bundle and the desktop web bundle. Evidence is static
(ast-static-analysis + relationship inference), not runtime observation.

## Target 1 — Hermes web dashboard (`/opt/hermes/hermes_cli/web_dist`)

Command (run from `/opt/data/night-proof/rea`):

```bash
npx -y rea-agents@7.1.0 analyze-javascript-application /opt/hermes/hermes_cli/web_dist \
  --detail summary --evidence_output /opt/data/night-proof/rea/web-dist-evidence.json --json
```

| Fact | Value |
|---|---|
| Artifact sha256 (directory) | `7123f698f6be3f29e0b352f1dd13525ae64cc5a40329fa753ce2e8ddcfc67577` |
| Summary evidence id | `ev_30d02cb3f3ee2bd8ba1b2fb4a3cc61a845ecdbf91578e3db319d28d7e877a96f` |
| Parent analysis evidence id | `ev_e5042ec294613c9b329a3f08c57a97b84b0c2fdc5d0b8bda11b4e46d787284c7` |
| Files / JS parsed | 41 relevant, 39 parsed (0 parse failures, 0 invalid UTF-8) |
| Source size | 2,345,325 text bytes; **481,810 AST nodes**; 1,009 findings |
| Application graph | 161 nodes (61 modules, 39 assets, 8 endpoints, 3 storage, 3 artifacts, 1 renderer, 46 unknown), 854 edges (702 imports, 107 contains, 29 exposes, 9 calls, 5 persists_to) |
| Semantic graph | 49,566 nodes (36,667 expressions, 3,778 call-sites, 2,614 property slots, 2,374 bindings, 1,392 literals, 933 functions, 59 boundaries), 914 evidence contexts, 930 fingerprints |
| Routes | 1 route pattern: `/config` (navigation target, 2 occurrences) |
| Persistence | `localStorage` getItem / setItem / removeItem only (3 storage nodes, 5 persists_to edges); no cookie, no IndexedDB observed |
| Network | route node `/api/ws` (WebSocket) + candidate RPC endpoints: `session.create`, `resume`, `file` (get), `config.set`, `model.options` — mechanism `call:t.request` / `call:u.request` / `call:WebSocket` |
| Renderer | single entry `index.html`; web build has **no** Electron IPC (all IPC counts 0) |
| Sink scan (text) | `eval(` 0, `new Function` 0, `innerHTML` 0, `dangerouslySetInnerHTML` 0, `document.cookie` 0, `postMessage` 0 — `WebSocket` 29, `/api/` 8, `localStorage` 25, `sessionStorage` 6 |

**Observations (static, from REA evidence):** the shipped dashboard is a thin client — one WebSocket
route (`/api/ws`) plus a small set of RPC-style calls; persistence is browser `localStorage` only;
there is no HTML-injection sink in the bundle strings; the web build carries no Electron IPC surface.

**Inferences (not proof):** the client delegates all authority to the gateway over `/api/ws`, and the
browser keeps only client-side state — which matches the server-side design rule we ported: *an agent's
output is a proposal; the boundary verifies it*. REA static analysis cannot show what the server does
with a request, and string scans are not a taint analysis.

**Limitations carried from REA:** semantic coverage is `partial`/`truncated` (coverage
`complete-within-view` for the summary view: 72/72 records examined); 46 application unknowns and
43,268 semantic unknowns remain; alias selection expansion was bounded (max 512 extra selector states);
boundary extraction covers unshadowed JSON/global coercions and parse/validation candidates only.
Endpoint values marked `candidate` are name-based inference (`call:t.request` with a string argument),
not confirmed wire paths.

**Raw artefacts (not committed):** `rea/web-dist-evidence.json` (111 MB), `rea/web-dist-summary.json`
(22 KB, copied to `evidence/rea/`), progress log `rea/web-dist-err.txt`.

## Target 2 — Hermes desktop web bundle (`/opt/hermes/apps/desktop/dist-webapp`)

Same command against the 34 MB desktop web bundle (renderer assets; the Electron main/preload code is
not in this artifact):

| Fact | Value |
|---|---|
| Artifact sha256 | `e79f2e1df515a77e41afd8161716d5230bedd3ffbf805b26a9b448ddb1035961` |
| Summary evidence id | `ev_28468a37be36e63d733e25ddfb898f3953f2215240144093d57157c9d2d40b9c` |
| Parent analysis evidence id | `ev_1e12dea9b008b0f37aef4242cd02028e9a89439de15945a645b3b465c84ae1f2` |
| Files / JS parsed | 460 relevant, 454 parsed (0 parse failures, 0 invalid UTF-8) |
| Size | 19,849,474 text bytes; **2,611,057 AST nodes**; 5,662 findings |
| Application graph | 1,526 nodes (454 assets, 217 modules, 7 endpoint candidates, 1 storage, 7 artifacts, 1 renderer, 839 unknown), 2,418 edges (1,347 contains, 891 imports, 170 exposes, 7 calls) |
| Semantic graph | 56,545 nodes |
| Electron extraction | all Electron counters 0 for this artifact (browser windows / preload / context bridge / IPC / utility processes) — this is the renderer web bundle, **not** the Electron main process |
| Persistence | one `indexedDB` storage node (`self.indexedDB.open`) |
| Endpoint candidates | 7 `network` candidates whose values are canvas/style property strings (`stroke`, `edge`, `class`, `font-size`, …) — name-based candidates, not URLs; no routes in the route inventory |
| Source coverage | syntax complete 454/454; semantics complete 400, limited 45, not examined 9; 140 sources with unknowns; parent application coverage `partial` |

**Observation:** the desktop client bundle is a large renderer app (UI kit, emoji assets, canvas/frame
code) with browser-local persistence (`indexedDB`) and no server route literals of its own; Electron
boundary facts are not observable from this artifact (they live in the desktop's Electron main/preload
code, which REA reports as not present here).

**Limitations:** 857 limitation entries and a `partial` application graph in the parent Evidence;
candidate endpoints are inferred from call/property names, not confirmed network destinations.

**Raw artefacts (not committed):** `rea/desktop-webapp-evidence.json` (127 MB),
`rea/desktop-webapp-summary.json` (26 KB, copied to `evidence/rea/`), progress log
`rea/desktop-webapp-err.txt`.

## What we changed in Proofwright because of the REA look

- Kept the trust boundary explicit: every model/CLI output is a self-report; only the Adversary's
  mutant attestations and process exit codes count (`src/tools.ts`, `docs/hermes-deep-teardown.md`).
- Kept the client/prompt surface free of HTML/JS sink assumptions: our own report is Markdown; no
  `eval`, no dynamic `new Function`, no `innerHTML` anywhere in the fleet (`src/**`).
- Validated ids before they reach branch names, test paths and templates (`src/safety.ts`) — the
  boundary-verification rule applied to our own inputs.
- Recorded evidence ids for every REA fact cited in the PRD, with limitations preserved.
