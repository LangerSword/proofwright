import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { RunResult, RunStatus } from './types.ts';

export interface RunnerOptions {
  /** Repo directory to run in (the real tree or an applyMutant workDir). */
  targetDir: string;
  /** Test file path relative to targetDir. */
  testFile: string;
  timeoutMs?: number;
  /** Where the JSON reporter writes. Defaults to a unique temp file. */
  jsonOutputPath?: string;
  vitestBin?: string;
  extraArgs?: string[];
}

const TEST_ENV_ALLOWLIST = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'SHELL', 'USER', 'TZ'];

/**
 * Environment for a target-repo test process. Target tests (and any code they import) may be
 * LLM-written, so they get an allowlist of harmless OS variables plus deterministic CI flags —
 * never the fleet's tokens, keys or PROOFWRIGHT_* configuration.
 */
export function testProcessEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CI: '1', NO_COLOR: '1', FORCE_COLOR: '0', NODE_NO_WARNINGS: '1' };
  for (const key of TEST_ENV_ALLOWLIST) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export interface VitestAssertionResult {
  fullName?: string;
  title?: string;
  status?: string;
  failureMessages?: string[];
}

export interface VitestTestResult {
  name?: string;
  status?: string;
  message?: string;
  assertionResults?: VitestAssertionResult[];
}

export interface VitestJsonReport {
  success?: boolean;
  numTotalTests?: number;
  numPassedTests?: number;
  numFailedTests?: number;
  testResults?: VitestTestResult[];
}

export interface ParsedReport {
  failedTests: string[];
  totalTests: number;
  passedTests: number;
  suiteErrors: string[];
}

export function parseVitestJson(report: VitestJsonReport): ParsedReport {
  const failedTests: string[] = [];
  const suiteErrors: string[] = [];
  let totalTests = 0;
  let passedTests = 0;
  for (const suite of report.testResults ?? []) {
    const assertions = suite.assertionResults ?? [];
    for (const assertion of assertions) {
      totalTests += 1;
      if (assertion.status === 'passed') passedTests += 1;
      if (assertion.status === 'failed') {
        failedTests.push(assertion.fullName || assertion.title || 'unnamed test');
      }
    }
    if (suite.status === 'failed' && assertions.length === 0 && suite.message) {
      suiteErrors.push(suite.message.split('\n')[0]);
    }
  }
  return {
    failedTests,
    totalTests: typeof report.numTotalTests === 'number' ? Math.max(report.numTotalTests, totalTests) : totalTests,
    passedTests: typeof report.numPassedTests === 'number' ? Math.max(report.numPassedTests, passedTests) : passedTests,
    suiteErrors,
  };
}

export interface ClassifyInput {
  exitCode: number | null;
  timedOut: boolean;
  report: VitestJsonReport | null;
}

/** Pure decision table used by the runner (and unit tests). */
export function classifyRun({ exitCode, timedOut, report }: ClassifyInput): {
  status: RunStatus;
  failedTests: string[];
  passedTests: number;
  totalTests: number;
  errorMessage?: string;
} {
  if (timedOut) {
    return { status: 'timeout', failedTests: [], passedTests: 0, totalTests: 0, errorMessage: 'test run timed out' };
  }
  if (report) {
    const parsed = parseVitestJson(report);
    if (parsed.failedTests.length > 0) {
      return { status: 'killed', failedTests: parsed.failedTests, passedTests: parsed.passedTests, totalTests: parsed.totalTests };
    }
    if (exitCode === 0) {
      if (parsed.totalTests === 0) {
        return {
          status: 'error',
          failedTests: [],
          passedTests: 0,
          totalTests: 0,
          errorMessage: parsed.suiteErrors[0] ?? 'no tests ran',
        };
      }
      return { status: 'survived', failedTests: [], passedTests: parsed.passedTests, totalTests: parsed.totalTests };
    }
    return {
      status: 'error',
      failedTests: [],
      passedTests: parsed.passedTests,
      totalTests: parsed.totalTests,
      errorMessage: parsed.suiteErrors[0] ?? `vitest exited with code ${exitCode} without a test failure`,
    };
  }
  if (exitCode === 0) {
    return {
      status: 'survived',
      failedTests: [],
      passedTests: 0,
      totalTests: 0,
      errorMessage: 'exit 0 but JSON report was missing',
    };
  }
  return {
    status: 'error',
    failedTests: [],
    passedTests: 0,
    totalTests: 0,
    errorMessage: `vitest exited with code ${exitCode} and no JSON report`,
  };
}

function readReport(jsonPath: string): VitestJsonReport | null {
  try {
    if (!fs.existsSync(jsonPath)) return null;
    const text = fs.readFileSync(jsonPath, 'utf8');
    if (!text.trim()) return null;
    return JSON.parse(text) as VitestJsonReport;
  } catch {
    return null;
  }
}

/**
 * Run one Vitest test file in `targetDir` with a hard timeout.
 * Killed = test failure(s); survived = exit 0; error/timeout = invalid mutant.
 */
export function runTestFile(opts: RunnerOptions): Promise<RunResult> {
  const targetDir = path.resolve(opts.targetDir);
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const bin = opts.vitestBin ?? path.join(targetDir, 'node_modules', '.bin', 'vitest');
  const jsonPath = opts.jsonOutputPath ?? path.join(os.tmpdir(), `proofwright-vitest-${randomUUID()}.json`);
  const ownsJson = !opts.jsonOutputPath;

  const finish = (
    base: Omit<RunResult, 'durationMs' | 'jsonPath'>,
    startedAt: number,
  ): RunResult => {
    if (ownsJson) {
      try {
        fs.rmSync(jsonPath, { force: true });
      } catch {
        // ignore cleanup failures
      }
    }
    return { ...base, durationMs: Date.now() - startedAt, jsonPath };
  };

  const startedAt = Date.now();
  if (!fs.existsSync(bin)) {
    return Promise.resolve(
      finish(
        {
          status: 'error',
          exitCode: null,
          failedTests: [],
          passedTests: 0,
          totalTests: 0,
          timedOut: false,
          errorMessage: `vitest binary not found at ${bin} (run npm install in the target repo)`,
        },
        startedAt,
      ),
    );
  }

  const args = ['run', opts.testFile, '--reporter=json', `--outputFile=${jsonPath}`, ...(opts.extraArgs ?? [])];

  return new Promise<RunResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let exitCode: number | null = null;

    const child = spawn(bin, args, {
      cwd: targetDir,
      env: testProcessEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, timeoutMs);

    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const report = readReport(jsonPath);
      const classified = classifyRun({ exitCode, timedOut, report });
      const stderrTail = stderr.trim().split('\n').slice(-3).join(' | ');
      const baseMessage = classified.errorMessage ?? (classified.status === 'error' && stderrTail ? stderrTail : undefined);
      // Keep room for the vitest stderr tail: a bare "exited with code 1" message is not actionable.
      const errorMessage =
        classified.status === 'error' && stderrTail && baseMessage !== undefined && !baseMessage.includes(stderrTail)
          ? `${baseMessage.slice(0, 220)} — stderr: ${stderrTail.slice(0, 260)}`
          : baseMessage;
      resolve(
        finish(
          {
            status: classified.status,
            exitCode,
            failedTests: classified.failedTests,
            passedTests: classified.passedTests,
            totalTests: classified.totalTests,
            timedOut,
            errorMessage,
          },
          startedAt,
        ),
      );
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 20_000) stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 20_000) stderr += chunk.toString();
    });
    child.on('error', (error) => {
      stderr += `\n${error.message}`;
      exitCode = null;
      settle();
    });
    child.on('close', (code) => {
      exitCode = code;
      settle();
    });
  });
}
