/** Core shared types for Night Proof. */

/** A contiguous run of uncovered lines in one source file — the unit of work. */
export interface UncoveredUnit {
  /** Stable id derived from file + line range (safe for branch names). */
  unitId: string;
  /** Path relative to the target repo root, POSIX separators. */
  file: string;
  startLine: number;
  endLine: number;
  /** Every uncovered line in [startLine, endLine], ascending. */
  uncoveredLines: number[];
}

export type Operator = 'ROR' | 'LCR' | 'BOL';

/** A single candidate mutation site. `start`/`end` are character offsets in the source text. */
export interface Mutant {
  siteId: string;
  file: string;
  line: number;
  operator: Operator;
  from: string;
  to: string;
  column?: number;
  start?: number;
  end?: number;
  /** True when the mutated token lies inside the requested line range. */
  inRange?: boolean;
}

export type RunStatus = 'killed' | 'survived' | 'error' | 'timeout';

export interface RunResult {
  status: RunStatus;
  exitCode: number | null;
  failedTests: string[];
  passedTests: number;
  totalTests: number;
  durationMs: number;
  timedOut: boolean;
  errorMessage?: string;
  jsonPath?: string;
}

export type ProveVerdict = 'pass' | 'fail' | 'unverifiable';
