import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  findRepoRoot,
  globToRegExp,
  isIncludedFile,
  loadCoverage,
  parseIstanbulCoverage,
  parseLcov,
  queueStats,
  rankUnits,
  unitsFromUncoveredLines,
} from '../src/core/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(here, '..');
const testbedDir = path.resolve(here, '..', '..', 'target-testbed');
const fixtureJson = path.join(coreDir, 'fixtures', 'coverage-final.json');
const fixtureLcov = path.join(coreDir, 'fixtures', 'lcov.info');

// Needs the sibling target-testbed checkout (its sources + coverage report); skipped in a standalone fleet clone.
describe.skipIf(!fs.existsSync(testbedDir))('coverage queue reader', () => {
  it('turns the testbed coverage report into ranked units', () => {
    const units = loadCoverage(fixtureJson, { repoRoot: testbedDir });
    const stats = queueStats(units);
    expect(stats.unitCount).toBe(64);
    expect(stats.filesWithGaps).toBe(25);
    expect(stats.uncoveredLineCount).toBe(186);
    expect(units[0].unitId).toBe('np-src-validators-ipv4-L26-L34');
    expect(units[0].file).toBe('src/validators/ipv4.ts');
    expect(units[0].uncoveredLines).toEqual([26, 27, 28, 29, 30, 31, 32, 33, 34]);

    // Ranked by uncovered line count, descending.
    for (let i = 1; i < units.length; i += 1) {
      expect(units[i - 1].uncoveredLines.length).toBeGreaterThanOrEqual(units[i].uncoveredLines.length);
    }
    expect(units.some((unit) => unit.file === 'src/formatters/phone.ts' && unit.startLine === 8)).toBe(true);
  });

  it('produces contiguous ranges only, with queue-safe ids and no test files', () => {
    const units = loadCoverage(fixtureJson, { repoRoot: testbedDir });
    for (const unit of units) {
      expect(unit.uncoveredLines.length).toBe(unit.endLine - unit.startLine + 1);
      expect(unit.uncoveredLines[0]).toBe(unit.startLine);
      expect(unit.uncoveredLines[unit.uncoveredLines.length - 1]).toBe(unit.endLine);
      expect(unit.unitId).toMatch(/^np-[a-z0-9-]+-L\d+-L\d+$/);
      expect(unit.file).not.toMatch(/\.test\.ts$|^test\//);
    }
    /*
     * "newly covered lines" is a set: unit 8-12 of phone.ts spans the body of
     * formatPhoneUS, whose declaration line 7 is not a statement line.
     */
    expect(units.every((unit) => unit.uncoveredLines.length >= 1)).toBe(true);
  });

  it('falls back to LCOV when the report is not JSON', () => {
    const units = loadCoverage(fixtureLcov, { repoRoot: testbedDir });
    const stats = queueStats(units);
    expect(stats.filesWithGaps).toBe(25);
    expect(stats.unitCount).toBeGreaterThanOrEqual(60);
    expect(stats.uncoveredLineCount).toBeGreaterThanOrEqual(150);
    expect(units.every((unit) => unit.file.startsWith('src/'))).toBe(true);
  });

  it('merges contiguous uncovered lines and splits on gaps', () => {
    const units = unitsFromUncoveredLines('src/example.ts', [12, 3, 4, 5, 8, 9, 3]);
    expect(units.map((unit) => [unit.startLine, unit.endLine])).toEqual([
      [3, 5],
      [8, 9],
      [12, 12],
    ]);
    expect(units[0].uncoveredLines).toEqual([3, 4, 5]);
    expect(units[0].unitId).toBe('np-src-example-L3-L5');
  });

  it('ranks by uncovered-line count, then file, then start line', () => {
    const units = unitsFromUncoveredLines('src/b.ts', [1, 2, 3, 5, 6, 7]).concat(
      unitsFromUncoveredLines('src/a.ts', [10, 11, 12]),
    );
    const ranked = rankUnits(units).map((unit) => unit.unitId);
    expect(ranked).toEqual(['np-src-a-L10-L12', 'np-src-b-L1-L3', 'np-src-b-L5-L7']);
  });

  it('ignores test files and honours allow/ignore config', () => {
    const json = {
      '/repo/src/app.ts': {
        statementMap: { '0': { start: { line: 2 }, end: { line: 4 } }, '1': { start: { line: 9 }, end: { line: 9 } } },
        s: { '0': 0, '1': 3 },
      },
      '/repo/src/app.test.ts': { statementMap: { '0': { start: { line: 1 }, end: { line: 1 } } }, s: { '0': 0 } },
      '/repo/src/app.spec.ts': { statementMap: { '0': { start: { line: 1 }, end: { line: 1 } } }, s: { '0': 0 } },
      '/repo/test/helper.ts': { statementMap: { '0': { start: { line: 1 }, end: { line: 1 } } }, s: { '0': 0 } },
      '/repo/node_modules/pkg/index.ts': { statementMap: { '0': { start: { line: 1 }, end: { line: 1 } } }, s: { '0': 0 } },
      '/repo/src/generated.ts': { statementMap: { '0': { start: { line: 1 }, end: { line: 1 } } }, s: { '0': 0 } },
    };
    const units = parseIstanbulCoverage(json, { repoRoot: '/repo' });
    expect(units.map((unit) => `${unit.file}:${unit.startLine}-${unit.endLine}`)).toEqual(['src/app.ts:2-4', 'src/generated.ts:1-1']);

    const allowlisted = parseIstanbulCoverage(json, { repoRoot: '/repo', allow: ['src/app.ts'] });
    expect(allowlisted.map((unit) => unit.file)).toEqual(['src/app.ts']);

    const ignored = parseIstanbulCoverage(json, { repoRoot: '/repo', ignore: ['src/generated.ts'] });
    expect(ignored.map((unit) => unit.file)).toEqual(['src/app.ts']);
  });

  it('matches globs and rejects non-Istanbul payloads with a clear error', () => {
    expect(globToRegExp('src/**/*.ts').test('src/a/b.ts')).toBe(true);
    expect(globToRegExp('src/*.ts').test('src/a/b.ts')).toBe(false);
    expect(globToRegExp('**/*.test.*').test('src/a.test.ts')).toBe(true);
    expect(isIncludedFile('src/app.ts')).toBe(true);
    expect(isIncludedFile('test/app.ts')).toBe(false);
    expect(isIncludedFile('src/app.ts', { allow: ['lib/**/*.ts'] })).toBe(false);

    expect(() => parseIstanbulCoverage({ '/repo/src/v8raw.ts': { scriptId: '1', functions: [] } }, { repoRoot: '/repo' })).toThrow(
      /statementMap/,
    );
    expect(() => parseIstanbulCoverage(null)).toThrow(/object/);
  });

  it('parses LCOV records and skips covered lines', () => {
    const lcov = [
      'SF:src/a.ts',
      'DA:1,1',
      'DA:2,0',
      'DA:3,0',
      'DA:7,2',
      'DA:8,0',
      'end_of_record',
      'SF:src/a.test.ts',
      'DA:1,0',
      'end_of_record',
    ].join('\n');
    const units = parseLcov(lcov, { repoRoot: '/repo' });
    expect(units.map((unit) => [unit.file, unit.startLine, unit.endLine])).toEqual([
      ['src/a.ts', 2, 3],
      ['src/a.ts', 8, 8],
    ]);
  });

  it('loads from a coverage directory and detects the repo root', () => {
    const dir = fs.mkdtempSync(path.join(testbedDir, '.proofwright-coverage-test-'));
    try {
      fs.symlinkSync(fixtureJson, path.join(dir, 'coverage-final.json'));
      const units = loadCoverage(dir, { repoRoot: testbedDir });
      expect(queueStats(units).unitCount).toBe(64);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(findRepoRoot(path.join(testbedDir, 'src', 'pricing'))).toBe(testbedDir);
    expect(findRepoRoot(path.join(coreDir, 'src'))).toBe(coreDir);
  });
});
