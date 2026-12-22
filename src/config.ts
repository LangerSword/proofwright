// Environment-driven configuration for Proofwright.
//
// Local mode (default when no credentials are present): the target repo is a local directory,
// the coding agent is Tirion, mutation proof is real, and SonarQube/GitHub are stand-ins.
// Cloud mode (PROOFWRIGHT_GATE=cloud): SonarQube PR gate + GitHub PR/merge are real, driven by
// GITHUB_TOKEN, GITHUB_REPO, SONAR_TOKEN, SONAR_PROJECT_KEY and SONAR_HOST_URL.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** The package root (src/..): works from any cwd. */
export const FLEET_ROOT = resolve(import.meta.dirname, "..");

export function envStr(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

export type GateMode = "local" | "cloud";
export type AuthorMode = "tirion" | "fixture";

export interface FleetConfig {
  /** Target repo root (a fork or the sample testbed). */
  targetDir: string;
  /** Istanbul/v8 coverage-final.json used by Scout to build the unit queue. */
  coveragePath: string;
  /** Base branch of the target repo PRs are opened against. */
  baseBranch: string;
  gateMode: GateMode;
  authorMode: AuthorMode;
  sonarToken?: string;
  sonarHostUrl: string;
  sonarProjectKey?: string;
  githubToken?: string;
  githubRepo?: string;
  gatePollTimeoutMs: number;
  gatePollIntervalMs: number;
  authorTimeoutMs: number;
}

function positiveNumberEnv(name: string, fallback: number): number {
  const raw = envStr(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function loadConfig(): FleetConfig {
  const targetDir = resolve(envStr("PROOFWRIGHT_TARGET") ?? join(FLEET_ROOT, "..", "target-testbed"));
  const coveragePath = resolve(envStr("PROOFWRIGHT_COVERAGE") ?? join(targetDir, "coverage", "coverage-final.json"));
  const sonarToken = envStr("SONAR_TOKEN");
  const githubToken = envStr("GITHUB_TOKEN");
  const githubRepo = envStr("GITHUB_REPO");
  const requested = envStr("PROOFWRIGHT_GATE");
  const gateMode: GateMode =
    requested === "cloud" || requested === "local"
      ? requested
      : sonarToken !== undefined && githubToken !== undefined && githubRepo !== undefined
        ? "cloud"
        : "local";
  return {
    targetDir,
    coveragePath,
    baseBranch: envStr("PROOFWRIGHT_BASE_BRANCH") ?? "main",
    gateMode,
    authorMode: envStr("PROOFWRIGHT_AUTHOR_MODE") === "fixture" ? "fixture" : "tirion",
    sonarToken,
    sonarHostUrl: envStr("SONAR_HOST_URL") ?? "https://sonarcloud.io",
    sonarProjectKey: envStr("SONAR_PROJECT_KEY"),
    githubToken,
    githubRepo,
    gatePollTimeoutMs: positiveNumberEnv("PROOFWRIGHT_GATE_TIMEOUT_MS", 300_000),
    gatePollIntervalMs: positiveNumberEnv("PROOFWRIGHT_GATE_POLL_MS", 10_000),
    authorTimeoutMs: positiveNumberEnv("PROOFWRIGHT_AUTHOR_TIMEOUT_MS", 420_000)
  };
}

export function coverageExists(): boolean {
  return existsSync(loadConfig().coveragePath);
}
