import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadCoverage, proveUnit, type RunResult, type RunnerOptions, type UncoveredUnit } from '../src/core/index.ts';
import { MINI_TSCONFIG, makeTempRepo, removeTempRepo } from './helpers';

const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, '..');
const testbedDir = path.resolve(here, '..', '..', 'target-testbed');
const fixtureJson = path.join(coreDir, 'fixtures', 'coverage-final.json');
const stageDir = path.join(testbedDir, '.nightproof-demo');

const survived = (): RunResult => ({
  status: 'survived',
  exitCode: 0,
  failedTests: [],
  passedTests: 1,
  totalTests: 1,
  durationMs: 1,
  timedOut: false,
});
const killed = (): RunResult => ({
  status: 'killed',
  exitCode: 1,
  failedTests: ['lt'],
  passedTests: 0,
  totalTests: 1,
  durationMs: 1,
  timedOut: false,
});

const MINI_UNIT: UncoveredUnit = {
  unitId: 'np-src-cmp-L1-L3',
  file: 'src/cmp.ts',
  startLine: 1,
  endLine: 3,
  uncoveredLines: [1, 2, 3],
};

function miniRepo(): string {
  return makeTempRepo({
    'package.json': '{"name":"mini","type":"module"}',
    'tsconfig.json': MINI_TSCONFIG,
    'src/cmp.ts': 'export function lt(a: number, b: number): boolean {\n  return a < b;\n}\n',
  });
}

describe('proveUnit logic (scripted runner)', () => {
  it('passes when the baseline passes and every valid mutant is killed', async () => {
    const repo = miniRepo();
    try {
      const result = await proveUnit({
        targetDir: repo,
        testFile: 'test/cmp.test.ts',
        unit: MINI_UNIT,
        maxMutants: 3,
        runner: async (options: RunnerOptions) => {
          if (options.targetDir === repo) return survived();
          const text = fs.readFileSync(path.join(options.targetDir, 'src/cmp.ts'), 'utf8');
          return text.includes('return a <= b;') ? killed() : survived();
        },
      });
      expect(result.verdict).toBe('pass');
      expect(result.reason).toBe('all 1 valid mutant killed');
      expect(result.baseline?.status).toBe('survived');
      expect(result.candidatesInRange).toBe(1);
      expect(result.validMutants).toBe(1);
      expect(result.killed).toBe(1);
      expect(result.survived).toBe(0);
      expect(result.tested).toHaveLength(1);
      expect(result.tested[0].mutant.operator).toBe('ROR');
      expect(result.tested[0].mutant.from).toBe('<');
      expect(result.tested[0].mutant.to).toBe('<=');
      expect(result.tested[0].killed).toBe(true);
      expect(result.tested[0].digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    } finally {
      removeTempRepo(repo);
    }
  });

  it('fails when a mutant survives', async () => {
    const repo = miniRepo();
    try {
      const result = await proveUnit({
        targetDir: repo,
        testFile: 'test/cmp.test.ts',
        unit: MINI_UNIT,
        maxMutants: 3,
        runner: async () => survived(),
      });
      expect(result.verdict).toBe('fail');
      expect(result.validMutants).toBe(1);
      expect(result.survived).toBe(1);
      expect(result.tested[0].killed).toBe(false);
      expect(result.reason).toBe('1 of 1 valid mutant survived');
    } finally {
      removeTempRepo(repo);
    }
  });

  it('treats error/timeout runs as invalid and skips them', async () => {
    const repo = miniRepo();
    try {
      const result = await proveUnit({
        targetDir: repo,
        testFile: 'test/cmp.test.ts',
        unit: MINI_UNIT,
        maxMutants: 3,
        runner: async (options: RunnerOptions) => {
          if (options.targetDir === repo) return survived();
          return { ...survived(), status: 'timeout', timedOut: true, exitCode: null };
        },
      });
      expect(result.verdict).toBe('unverifiable');
      expect(result.validMutants).toBe(0);
      expect(result.invalid).toBe(1);
      expect(result.tested[0].killed).toBeNull();
      expect(result.tested[0].status).toBe('timeout');
    } finally {
      removeTempRepo(repo);
    }
  });

  it('refuses to proceed when the baseline test fails', async () => {
    const repo = miniRepo();
    try {
      const result = await proveUnit({
        targetDir: repo,
        testFile: 'test/cmp.test.ts',
        unit: MINI_UNIT,
        maxMutants: 3,
        runner: async () => killed(),
      });
      expect(result.verdict).toBe('fail');
      expect(result.tested).toHaveLength(0);
      expect(result.baseline?.status).toBe('killed');
      expect(result.reason).toContain('baseline test did not pass');
    } finally {
      removeTempRepo(repo);
    }
  });

  it('marks a unit with no mutable sites unverifiable without running tests', async () => {
    const repo = makeTempRepo({
      'package.json': '{"name":"mini","type":"module"}',
      'tsconfig.json': MINI_TSCONFIG,
      'src/const.ts': 'export const answer = 42;\n',
    });
    try {
      let calls = 0;
      const result = await proveUnit({
        targetDir: repo,
        testFile: 'test/const.test.ts',
        unit: {
          unitId: 'np-src-const-L1-L1',
          file: 'src/const.ts',
          startLine: 1,
          endLine: 1,
          uncoveredLines: [1],
        },
        runner: async () => {
          calls += 1;
          return survived();
        },
      });
      expect(result.verdict).toBe('unverifiable');
      expect(result.candidatesInRange).toBe(0);
      expect(result.tested).toEqual([]);
      expect(result.baseline).toBeUndefined();
      expect(calls).toBe(0);
    } finally {
      removeTempRepo(repo);
    }
  });
});

// Needs the sibling target-testbed checkout; skipped in a standalone fleet clone.
describe.skipIf(!fs.existsSync(testbedDir))('proveUnit against the real testbed', () => {
  it('proves the shippingCents unit with a strong candidate test', async () => {
    const units = loadCoverage(fixtureJson, { repoRoot: testbedDir });
    const unit = units.find((candidate) => candidate.file === 'src/pricing/shipping.ts' && candidate.startLine === 6);
    expect(unit).toBeDefined();

    fs.mkdirSync(stageDir, { recursive: true });
    const staged = path.join(stageDir, '__proof-strong.test.ts');
    fs.copyFileSync(path.join(coreDir, 'demo', 'candidates', 'shipping-strong.test.ts'), staged);
    try {
      const result = await proveUnit({
        targetDir: testbedDir,
        testFile: '.nightproof-demo/__proof-strong.test.ts',
        unit: unit as UncoveredUnit,
        maxMutants: 2,
        timeoutMs: 60_000,
      });
      expect(result.baseline?.status).toBe('survived');
      expect(result.verdict).toBe('pass');
      expect(result.validMutants).toBe(2);
      expect(result.killed).toBe(2);
      expect(result.survived).toBe(0);
      expect(result.tested.every((outcome) => outcome.killed === true)).toBe(true);
      expect(result.tested.every((outcome) => outcome.digest.startsWith('sha256:'))).toBe(true);
    } finally {
      fs.rmSync(staged, { force: true });
    }
  });

  it('marks formatPhoneUS as unverifiable from real coverage', async () => {
    const units = loadCoverage(fixtureJson, { repoRoot: testbedDir });
    const unit = units.find((candidate) => candidate.file === 'src/formatters/phone.ts' && candidate.startLine === 8);
    expect(unit).toBeDefined();
    const result = await proveUnit({
      targetDir: testbedDir,
      testFile: '.nightproof-demo/does-not-exist.test.ts',
      unit: unit as UncoveredUnit,
    });
    expect(result.verdict).toBe('unverifiable');
    expect(result.candidatesInRange).toBe(0);
    expect(result.reason).toBe('no mutable sites in the unit lines');
  });
});
