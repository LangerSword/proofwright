// Shared types for Night Proof.

export type Phase = "queued" | "authoring" | "mutating" | "gating" | "merged" | "rejected" | "needs-human";

export const TERMINAL_PHASES: readonly Phase[] = ["merged", "rejected", "needs-human"];

export interface Unit {
  unitId: string;
  file: string;
  symbol: string;
  startLine: number;
  endLine: number;
  uncoveredLines: number[];
  srcHash?: string;
}

/** A mutation site as planned by the Adversary (from the ts-morph mutator). */
export interface MutantSite {
  id: string;
  siteId?: string;
  operator?: string;
  file?: string;
  line: number;
  col: number;
  from: string;
  to: string;
  start?: number;
  end?: number;
  inRange?: boolean;
}

export interface MutantResult {
  id: string;
  pass: number;
  line: number;
  from: string;
  to: string;
  killed: boolean;
  exitCode: number;
  digest: string;
  testFile: string;
  operator?: string;
  /** Runner classification: killed | survived | error | timeout. */
  status?: string;
  /** True when the run was invalid (error/timeout) and must not count toward the verdict. */
  invalid?: boolean;
}

export interface BaselineRun {
  exitCode: number;
  durationMs: number;
  output: string;
  /** True when the unmutated test run passed (runner status "survived"). */
  passed?: boolean;
  status?: string;
}

export interface ProbeState {
  pass: number;
  baseline?: BaselineRun;
  sites: MutantSite[];
  results: MutantResult[];
  verdict?: "proven" | "vacuous" | "unverifiable" | "broken";
  reason?: string;
  killRate?: number;
  /** The Adversary agent's mutation plan note for this pass (advisory, recorded). */
  planNote?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface AuthorState {
  passes: number;
  testFile?: string;
  sessionId?: string;
  instruction?: string;
  cli?: Record<string, unknown>;
}

export interface GateState {
  status: "OK" | "FAILED";
  issues: string[];
  checkedAt: string;
  projectKey: string;
  mode?: "local" | "cloud";
  sonarStatus?: string;
  /** The Gatekeeper agent's decision note (advisory, recorded). */
  note?: string;
}

export interface PullRequestState {
  number: number;
  branch: string;
  merged: boolean;
  mergedAt?: string;
}

export interface UnitRecord {
  phase: Phase;
  author: AuthorState;
  probe?: ProbeState;
  gate?: GateState;
  pr?: PullRequestState;
  history: { phase: Phase; at: string; note?: string }[];
  updatedAt: string;
}

export interface StateFile {
  version: 1;
  prCounter: number;
  updatedAt: string;
  units: Record<string, UnitRecord>;
}
