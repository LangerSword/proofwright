import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classifyRun, parseVitestJson, runTestFile, type VitestJsonReport } from '../src/core/index.ts';
import { makeTempRepo, removeTempRepo } from './helpers';

const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, '..');
const testbedDir = path.resolve(here, '..', '..', 'target-testbed');
const stageDir = path.join(testbedDir, '.nightproof-demo');

const failingReport: VitestJsonReport = {
  success: false,
  numTotalTests: 2,
  numPassedTests: 1,
  numFailedTests: 1,
  testResults: [
    {
      name: '/repo/test/a.test.ts',
      status: 'failed',
      assertionResults: [
        { fullName: 'math adds', title: 'adds', status: 'passed' },
        { fullName: 'math subtracts', title: 'subtracts', status: 'failed', failureMessages: ['expected 2 to be 3'] },
      ],
    },
  ],
};

describe('runner classification', () => {
  it('parses failing test names from the JSON reporter', () => {
    const parsed = parseVitestJson(failingReport);
    expect(parsed.failedTests).toEqual(['math subtracts']);
    expect(parsed.totalTests).toBe(2);
    expect(parsed.passedTests).toBe(1);
  });

  it('classifies killed, survived, error and timeout', () => {
    expect(classifyRun({ exitCode: 1, timedOut: false, report: failingReport }).status).toBe('killed');
    expect(classifyRun({ exitCode: 1, timedOut: false, report: failingReport }).failedTests).toEqual(['math subtracts']);

    const okReport: VitestJsonReport = {
      success: true,
      numTotalTests: 1,
      numPassedTests: 1,
      numFailedTests: 0,
      testResults: [{ status: 'passed', assertionResults: [{ fullName: 'ok', status: 'passed' }] }],
    };
    expect(classifyRun({ exitCode: 0, timedOut: false, report: okReport }).status).toBe('survived');

    const suiteError: VitestJsonReport = {
      success: false,
      numTotalTests: 0,
      numPassedTests: 0,
      numFailedTests: 0,
      testResults: [{ name: '/repo/test/a.test.ts', status: 'failed', message: 'Failed to resolve import "x"', assertionResults: [] }],
    };
    const errored = classifyRun({ exitCode: 1, timedOut: false, report: suiteError });
    expect(errored.status).toBe('error');
    expect(errored.errorMessage).toContain('Failed to resolve import');

    expect(classifyRun({ exitCode: null, timedOut: true, report: null }).status).toBe('timeout');
    expect(classifyRun({ exitCode: 1, timedOut: false, report: null }).status).toBe('error');
    expect(classifyRun({ exitCode: 0, timedOut: false, report: null }).status).toBe('survived');
    expect(classifyRun({ exitCode: 0, timedOut: false, report: { numTotalTests: 0, testResults: [] } }).status).toBe('error');
  });
});

// Needs the sibling target-testbed checkout (its node_modules + validators test); skipped in a standalone fleet clone.
describe.skipIf(!fs.existsSync(testbedDir))('runner against the testbed', () => {
  it('reports a passing test file as survived', async () => {
    const result = await runTestFile({ targetDir: testbedDir, testFile: 'test/validators.test.ts', timeoutMs: 60_000 });
    expect(result.status).toBe('survived');
    expect(result.exitCode).toBe(0);
    expect(result.failedTests).toEqual([]);
    expect(result.totalTests).toBeGreaterThanOrEqual(5);
    expect(result.passedTests).toBe(result.totalTests);
  });

  it('reports a failing test file as killed with failing test names', async () => {
    fs.mkdirSync(stageDir, { recursive: true });
    const staged = path.join(stageDir, '__runner-fail.test.ts');
    fs.writeFileSync(
      staged,
      `import { describe, expect, it } from 'vitest';\n\ndescribe('runner probe', () => {\n  it('fails on purpose', () => {\n    expect(1).toBe(2);\n  });\n});\n`,
      'utf8',
    );
    try {
      const result = await runTestFile({
        targetDir: testbedDir,
        testFile: '.nightproof-demo/__runner-fail.test.ts',
        timeoutMs: 60_000,
      });
      expect(result.status).toBe('killed');
      expect(result.exitCode).not.toBe(0);
      expect(result.failedTests).toEqual(['runner probe fails on purpose']);
      expect(result.totalTests).toBe(1);
    } finally {
      fs.rmSync(staged, { force: true });
    }
  });

  it('times out a slow run', async () => {
    const result = await runTestFile({
      targetDir: testbedDir,
      testFile: 'test/dates.test.ts',
      timeoutMs: 1,
    });
    expect(result.status).toBe('timeout');
    expect(result.timedOut).toBe(true);
  });

  it('returns error when the target has no vitest binary', async () => {
    const repo = makeTempRepo({ 'package.json': '{"name":"empty"}' });
    try {
      const result = await runTestFile({ targetDir: repo, testFile: 'test/x.test.ts', timeoutMs: 5_000 });
      expect(result.status).toBe('error');
      expect(result.errorMessage).toMatch(/vitest binary not found/);
    } finally {
      removeTempRepo(repo);
    }
  });
});
