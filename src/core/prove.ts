import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { applyMutant, mutate, sortMutantsForProof } from './mutator.ts';
import { runTestFile, type RunnerOptions } from './runner.ts';
import type { Mutant, ProveVerdict, RunResult, RunStatus, UncoveredUnit } from './types.ts';

export interface ProveOptions {
  /** Target repo root. */
  targetDir: string;
  /** Test file to run, relative to targetDir. */
  testFile: string;
  /** Unit whose lines should be mutated. */
  unit: UncoveredUnit;
  /** Maximum number of valid mutants to inject (default 3). */
  maxMutants?: number;
  /** Timeout for each Vitest run, ms (default 60s). */
  timeoutMs?: number;
  /** Run the test once on unmutated code first (default true). */
  checkBaseline?: boolean;
  /** Override the test runner (tests use this). */
  runner?: (options: RunnerOptions) => Promise<RunResult>;
  /** Optional progress callback. */
  log?: (line: string) => void;
}

export interface MutantOutcome {
  mutant: Mutant;
  digest: string;
  status: RunStatus;
  killed: boolean | null;
  exitCode: number | null;
  failedTests: string[];
  durationMs: number;
  errorMessage?: string;
}

export interface BaselineEvidence {
  status: RunStatus;
  exitCode: number | null;
  failedTests: string[];
  durationMs: number;
  errorMessage?: string;
}

export interface ProveResult {
  unit: UncoveredUnit;
  testFile: string;
  targetDir: string;
  verdict: ProveVerdict;
  reason: string;
  maxMutants: number;
  candidatesInRange: number;
  candidateSummary: Array<Pick<Mutant, 'siteId' | 'operator' | 'line' | 'from' | 'to'>>;
  baseline?: BaselineEvidence;
  tested: MutantOutcome[];
  validMutants: number;
  killed: number;
  survived: number;
  invalid: number;
}

export function mutantDigest(mutant: Mutant): string {
  const canonical = `${mutant.file}:${mutant.start ?? mutant.line}:${mutant.end ?? mutant.line}:${mutant.from}->${mutant.to}`;
  return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
}

function reasonFor(verdict: ProveVerdict, valid: number, killed: number, survived: number, invalid: number): string {
  if (verdict === 'unverifiable') {
    return invalid > 0
      ? `no valid mutant could be evaluated (${invalid} invalid run${invalid === 1 ? '' : 's'})`
      : 'no mutable sites in the unit lines';
  }
  if (verdict === 'pass') return `all ${valid} valid mutant${valid === 1 ? '' : 's'} killed`;
  return `${survived} of ${valid} valid mutant${valid === 1 ? '' : 's'} survived`;
}

/**
 * Mutation-proof one unit:
 *  1. enumerate mutable sites inside the unit's uncovered lines,
 *  2. inject them one at a time into a temp copy of the repo,
 *  3. run only `testFile` and classify killed / survived / invalid,
 *  4. pass only when at least one valid mutant ran and every valid mutant was killed.
 */
export async function proveUnit(opts: ProveOptions): Promise<ProveResult> {
  const targetDir = path.resolve(opts.targetDir);
  const maxMutants = Math.max(1, opts.maxMutants ?? 3);
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const run = opts.runner ?? runTestFile;
  const log = opts.log ?? (() => undefined);
  const sourcePath = path.join(targetDir, opts.unit.file);
  const sourceText = fs.readFileSync(sourcePath, 'utf8');

  const candidates = sortMutantsForProof(
    mutate(sourceText, opts.unit.file, [opts.unit.startLine, opts.unit.endLine], {
      repoRoot: targetDir,
      projectDir: targetDir,
    }).filter(
      (mutant) =>
        mutant.inRange !== false && mutant.line >= opts.unit.startLine && mutant.line <= opts.unit.endLine,
    ),
  );

  const baseResult: ProveResult = {
    unit: opts.unit,
    testFile: opts.testFile,
    targetDir,
    verdict: 'unverifiable',
    reason: '',
    maxMutants,
    candidatesInRange: candidates.length,
    candidateSummary: candidates.slice(0, maxMutants).map(({ siteId, operator, line, from, to }) => ({
      siteId,
      operator,
      line,
      from,
      to,
    })),
    tested: [],
    validMutants: 0,
    killed: 0,
    survived: 0,
    invalid: 0,
  };

  if (candidates.length === 0) {
    baseResult.verdict = 'unverifiable';
    baseResult.reason = reasonFor('unverifiable', 0, 0, 0, 0);
    log(`unverifiable: ${opts.unit.file}:${opts.unit.startLine}-${opts.unit.endLine} (no mutable sites)`);
    return baseResult;
  }

  if (opts.checkBaseline !== false) {
    const baselineRun = await run({ targetDir, testFile: opts.testFile, timeoutMs });
    baseResult.baseline = {
      status: baselineRun.status,
      exitCode: baselineRun.exitCode,
      failedTests: baselineRun.failedTests,
      durationMs: baselineRun.durationMs,
      errorMessage: baselineRun.errorMessage,
    };
    if (baselineRun.status !== 'survived') {
      baseResult.verdict = 'fail';
      baseResult.reason = `baseline test did not pass (${baselineRun.status}); mutation results are not trustworthy`;
      log(`baseline failed: ${opts.testFile} -> ${baselineRun.status}`);
      return baseResult;
    }
  }

  const tested: MutantOutcome[] = [];
  let valid = 0;
  let killed = 0;
  let survived = 0;
  let invalid = 0;

  for (const mutant of candidates) {
    if (valid >= maxMutants) break;
    const digest = mutantDigest(mutant);
    let applied;
    try {
      applied = applyMutant(sourcePath, mutant, { repoRoot: targetDir });
    } catch (error) {
      invalid += 1;
      const outcome: MutantOutcome = {
        mutant,
        digest,
        status: 'error',
        killed: null,
        exitCode: null,
        failedTests: [],
        durationMs: 0,
        errorMessage: error instanceof Error ? error.message : String(error),
      };
      tested.push(outcome);
      log(`mutant ${mutant.siteId} could not be applied: ${outcome.errorMessage}`);
      continue;
    }

    let result: RunResult;
    try {
      result = await run({ targetDir: applied.workDir, testFile: opts.testFile, timeoutMs });
    } finally {
      applied.restore();
    }

    const outcome: MutantOutcome = {
      mutant,
      digest,
      status: result.status,
      killed: result.status === 'killed' ? true : result.status === 'survived' ? false : null,
      exitCode: result.exitCode,
      failedTests: result.failedTests,
      durationMs: result.durationMs,
      errorMessage: result.errorMessage,
    };
    tested.push(outcome);

    if (result.status === 'killed') {
      valid += 1;
      killed += 1;
      log(`mutant ${mutant.siteId} (${mutant.operator} ${mutant.from} -> ${mutant.to} @ ${mutant.file}:${mutant.line}) killed by ${result.failedTests.length} failing test(s)`);
    } else if (result.status === 'survived') {
      valid += 1;
      survived += 1;
      log(`mutant ${mutant.siteId} (${mutant.operator} ${mutant.from} -> ${mutant.to} @ ${mutant.file}:${mutant.line}) SURVIVED`);
    } else {
      invalid += 1;
      log(`mutant ${mutant.siteId} invalid (${result.status}): ${result.errorMessage ?? 'no detail'}`);
    }
  }

  const verdict: ProveVerdict = valid === 0 ? 'unverifiable' : survived === 0 ? 'pass' : 'fail';
  return {
    ...baseResult,
    verdict,
    reason: reasonFor(verdict, valid, killed, survived, invalid),
    tested,
    validMutants: valid,
    killed,
    survived,
    invalid,
  };
}
