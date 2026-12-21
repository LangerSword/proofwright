# Night Proof core engine

Self-contained core for the Night Proof fleet, built in this container (Node v26.15.1, npm 12.2.2). No network, timers or randomness are needed at runtime — only local `vitest` binaries in the target repo.

## Layout

```
lab/nightproof-core/
  src/coverage.ts   coverage-final.json (Istanbul/v8-to-istanbul) + LCOV fallback → ranked units
  src/mutator.ts    ts-morph ROR/LCR/BOL candidate generation + temp-copy applyMutant/restore
  src/runner.ts     single-file vitest run with timeout and JSON reporter classification
  src/prove.ts      proveUnit orchestration + evidence
  src/index.ts      public exports
  fixtures/         frozen coverage-final.json + lcov.info from the testbed
  demo/             prove-demo.ts, candidates/, demo-output.txt, evidence.json
  tests/            31 Vitest tests (unit + integration against the testbed)
target-testbed/     separate git repo (branch main, 1 commit): 25 modules, 5 test files, 41 tests
notes/core-engine.md this file
```

## API in one screen

```ts
import { loadCoverage, queueStats, mutate, applyMutant, runTestFile, proveUnit } from './src';

const units = loadCoverage('target-testbed/coverage/coverage-final.json', { repoRoot: 'target-testbed' });
// units: [{ unitId, file, startLine, endLine, uncoveredLines }] ranked by uncovered line count

const candidates = mutate(fileText, 'src/pricing/shipping.ts', [6, 11], { repoRoot, projectDir });
// [{ siteId, file, line, operator: 'ROR'|'LCR'|'BOL', from, to, column, start, end, inRange }]

const applied = applyMutant(absSrcPath, candidate, { repoRoot });
// copy of repo in a temp dir, patched file; real tree untouched
applied.restore();

const run = await runTestFile({ targetDir, testFile: 'test/foo.test.ts', timeoutMs: 60_000 });
// { status: 'killed'|'survived'|'error'|'timeout', exitCode, failedTests, ... }

const proof = await proveUnit({ targetDir, testFile, unit, maxMutants: 3 });
// { verdict: 'pass'|'fail'|'unverifiable', tested: [{ mutant, digest, status, killed, ... }], baseline, ... }
```

## Testbed numbers (frozen fixture)

| Metric | Value |
|---|---|
| Modules | 25 (validators, formatters, pricing, dates, parsers, strings) |
| Functions | 117 |
| Test files / tests | 5 / 41, all passing |
| Coverage (v8) | **Lines 52.47%** (191/364), Stmts 48.83%, Branches 46.62%, Funcs 40.17% |
| Queue | **64 units**, **25 files with gaps**, 186 uncovered lines |
| Top unit | `np-src-validators-ipv4-L26-L34` (9 lines) |

`coverage/` is gitignored in the testbed; `lab/nightproof-core/fixtures/coverage-final.json` is the frozen copy the core tests assert against.

## Demo results (real run, see `demo/demo-output.txt` and `demo/evidence.json`)

| Case | Unit | Test | Candidates | Injected | Killed | Survived | Verdict |
|---|---|---|---|---|---|---|---|
| strong | `src/pricing/shipping.ts:6-11` (`shippingCents`) | `shipping-strong.test.ts` | 3 ROR | 3 | 3 | 0 | **pass** |
| vacuous | `src/pricing/discount.ts:19-22` (`bulkDiscountPercent`) | `discount-vacuous.test.ts` (`typeof === 'number'`) | 3 ROR | 3 | 0 | 3 | **fail** (bounced) |
| unverifiable | `src/formatters/phone.ts:8-12` (`formatPhoneUS`) | — | 0 | 0 | 0 | 0 | **unverifiable** |

Totals: 6 mutants injected, 3 killed, 3 survived, 0 invalid. Both runnable cases passed the baseline first. Strong candidates: `<`→`<=` at line 6, `>=`→`>` at lines 8 and 9. Vacuous survivors: `>=`→`>` at lines 19, 20, 21.

## Commands

```bash
# testbed suite + coverage report
cd /opt/data/night-proof/target-testbed && npm test && npm run coverage

# refresh the frozen fixture after regenerating coverage
cp /opt/data/night-proof/target-testbed/coverage/coverage-final.json \
   /opt/data/night-proof/lab/nightproof-core/fixtures/coverage-final.json
cp /opt/data/night-proof/target-testbed/coverage/lcov.info \
   /opt/data/night-proof/lab/nightproof-core/fixtures/lcov.info

# core tests + typecheck
cd /opt/data/night-proof/lab/nightproof-core && npm test && npx tsc --noEmit

# live demo
cd /opt/data/night-proof/lab/nightproof-core && npx tsx demo/prove-demo.ts | tee demo/demo-output.txt
```

## How the pieces behave

**Coverage queue.** Reads Istanbul `statementMap`/`s` (the format `@vitest/coverage-v8` writes as `coverage-final.json`): any statement with count 0 contributes every line it spans; contiguous lines merge per file into units; units rank by uncovered-line count (ties: file, start line). Test paths (`test/`, `tests/`, `__tests__/`, `*.test.*`, `*.spec.*`, `*.d.ts`), `node_modules/`, `coverage/`, `dist/`, `build/` are ignored by default; `allow` replaces the source allowlist and `ignore` adds patterns. `unitId` is `np-<slug>-L<start>-L<end>` (filesystem/branch safe). LCOV (`DA:<line>,0`) is the fallback for `.info`/non-JSON input; auto-detection is by content.

**Mutator.** ts-morph (TypeScript compiler API) loads the repo tsconfig when `projectDir` is given so ordering comparisons are only mutated when both operands are number-like; otherwise a syntax-only single-file project is used with a conservative string/boolean-literal guard. Sites: ROR `<`↔`<=`, `>`↔`>=`, `===`↔`!==`; LCR `&&`↔`||`; BOL `true`↔`false` in if/while/do/for conditions, ternaries, `!`, logical expressions, variable/property/parameter/property-assignment initializers, `return` and arrow-function bodies. Boolean literals used as call arguments are skipped. Sites whose enclosing statement mentions `Math.random`, `Date.now`, `performance.now`, `process.hrtime`, `crypto.randomUUID`, `setTimeout`/`setInterval`, or `new Date()` are skipped; files with syntax errors and test files yield no candidates. Candidate sites inside the requested range come first; outside-range sites are only included with `includeOutsideRange: true` and flagged `inRange: false`. `applyMutant` copies the repo (excluding `node_modules`, `.git`, `coverage`, `dist`), symlinks `node_modules`, patches exactly one file by character offsets (line fallback), and `restore()` deletes the copy. The real tree is never written.

**Runner.** Spawns `<targetDir>/node_modules/.bin/vitest run <testFile> --reporter=json --outputFile=<tmp>` with a killable process group and hard timeout. Classification: JSON has failed assertions → `killed`; exit 0 with ≥1 test → `survived`; timings/no tests/suite load errors/missing report + non-zero exit → `error`; timeout → `timeout`. Failing test names come from `testResults[].assertionResults[].fullName`.

**Proof.** `proveUnit` enumerates sites inside the unit range, sorts ROR → LCR → BOL, optionally runs the unmutated baseline (default on; a failing baseline fails the unit immediately), then injects candidates one at a time into temp copies, runs only `testFile`, and records `{mutant, digest (sha256), status, killed, exitCode, failedTests, durationMs}`. Error/timeout runs are invalid and do not count toward `maxMutants` (more candidates are tried). Verdict: `unverifiable` when 0 valid mutants, `pass` only when ≥1 valid mutant and 0 survived, otherwise `fail`.

## Limitations / notes

- Only Istanbul-format `coverage-final.json` and LCOV are supported; raw V8 coverage JSON is rejected with a clear error. LCOV line hits are line-level, so queue boundaries can differ slightly from the statement-based JSON (testbed: 66 units / 173 lines from LCOV vs 64 / 186 from JSON).
- Units are contiguous uncovered *statement* lines. A function signature line is not a statement, so e.g. `express = false` on `shippingCents`'s header (line 5) is not in unit 6–11 and its BOL default-param site is not offered for that unit. This follows the "mutate newly covered lines" rule.
- Operator choice is syntactic; equivalent mutants are possible (e.g. `prorateCents`'s `usedDays <= 0` guard: flipping to `<` still returns 0 for 0). The strong demo function was chosen so every in-range site is killable at a tested boundary; the fleet should still expect an occasional honest `fail`.
- `applyMutant` copies the repo per mutant (fast for the testbed; ~0.7s per vitest run). For large repos switch to `git worktree` or hardlink copies.
- The runner assumes a local Vitest binary at `node_modules/.bin/vitest`; other runners would need a new adapter. A mutant that fails to compile/import is `error` (invalid, skipped), not `killed`.
- Baseline check costs one extra test run per unit; disable with `checkBaseline: false` only when the caller has already verified the test passes.
- `demo/candidates/*.test.ts` are templates excluded from the core tsconfig; the demo stages them into `target-testbed/.nightproof-demo/` (gitignored) and removes them afterwards.
- Testbed fixture assertions are exact (64 units / 25 files / 186 lines); regenerate the fixture if the testbed suite changes, or the coverage tests will fail loudly.
