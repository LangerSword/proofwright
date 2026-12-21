import fs from 'node:fs';
import path from 'node:path';
import type { UncoveredUnit } from './types.ts';

export interface CoverageOptions {
  /** Repo root used to make absolute coverage paths relative. Auto-detected when omitted. */
  repoRoot?: string;
  /** Allowlist globs (POSIX). Defaults to JS/TS sources. Replaces the default allowlist. */
  allow?: string[];
  /** Extra ignore globs on top of the defaults (tests, node_modules, dist, ...). */
  ignore?: string[];
}

export const DEFAULT_ALLOW = ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs'];

export const DEFAULT_IGNORE = [
  '**/node_modules/**',
  '**/coverage/**',
  '**/dist/**',
  '**/build/**',
  '**/.git/**',
  '**/__tests__/**',
  '**/__mocks__/**',
  '**/test/**',
  '**/tests/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*.d.ts',
];

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|test|tests)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Convert a POSIX glob (`**`, `*`, `?`, `{a,b}`) to an anchored RegExp. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (char === '?') {
      re += '[^/]';
    } else if (char === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) {
        re += '\\{';
      } else {
        const alternatives = glob
          .slice(i + 1, end)
          .split(',')
          .map((part) => part.replace(/[.+^${}()|[\]\\]/g, '\\$&'));
        re += `(?:${alternatives.join('|')})`;
        i = end;
      }
    } else {
      re += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

export function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

/** Walk up from a directory until a package.json or .git is found. */
export function findRepoRoot(startDir: string): string {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json')) || fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(startDir);
    dir = parent;
  }
}

function normalizeFileKey(raw: string, repoRoot: string): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\\/g, '/').replace(/^\.\//, '');
  const isWindowsAbs = /^[A-Za-z]:\//.test(cleaned);
  if (!cleaned.startsWith('/') && !isWindowsAbs) {
    return path.posix.normalize(cleaned);
  }
  const rel = toPosix(path.relative(repoRoot, raw));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return path.posix.normalize(rel);
}

/** True when a repo-relative file should be part of the queue. */
export function isIncludedFile(file: string, opts: CoverageOptions = {}): boolean {
  const posix = file.replace(/\\/g, '/');
  if (TEST_FILE_RE.test(posix)) return false;
  const ignoreGlobs = [...DEFAULT_IGNORE, ...(opts.ignore ?? [])];
  if (ignoreGlobs.some((glob) => globToRegExp(glob).test(posix))) return false;
  const allowGlobs = opts.allow ?? DEFAULT_ALLOW;
  return allowGlobs.some((glob) => globToRegExp(glob).test(posix));
}

export function makeUnitId(file: string, startLine: number, endLine: number): string {
  const slug = file
    .replace(/\.[cm]?[jt]sx?$/, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `np-${slug || 'file'}-L${startLine}-L${endLine}`;
}

/** Merge contiguous line numbers into units (one unit per contiguous run). */
export function unitsFromUncoveredLines(file: string, uncoveredLines: Iterable<number>): UncoveredUnit[] {
  const sorted = [...new Set(uncoveredLines)]
    .filter((line) => Number.isInteger(line) && line > 0)
    .sort((a, b) => a - b);
  const units: UncoveredUnit[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const startLine = run[0];
    const endLine = run[run.length - 1];
    units.push({
      unitId: makeUnitId(file, startLine, endLine),
      file,
      startLine,
      endLine,
      uncoveredLines: [...run],
    });
    run = [];
  };
  for (const line of sorted) {
    if (run.length > 0 && line !== run[run.length - 1] + 1) flush();
    run.push(line);
  }
  flush();
  return units;
}

/** Rank: most uncovered lines first; ties by file, then start line. */
export function rankUnits(units: UncoveredUnit[]): UncoveredUnit[] {
  return [...units].sort((a, b) => {
    if (b.uncoveredLines.length !== a.uncoveredLines.length) return b.uncoveredLines.length - a.uncoveredLines.length;
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.startLine - b.startLine;
  });
}

function buildUnits(fileLines: Map<string, Set<number>>): UncoveredUnit[] {
  const units: UncoveredUnit[] = [];
  for (const [file, lines] of fileLines) {
    units.push(...unitsFromUncoveredLines(file, lines));
  }
  return rankUnits(units);
}

function getLineSet(map: Map<string, Set<number>>, file: string): Set<number> {
  let lines = map.get(file);
  if (!lines) {
    lines = new Set<number>();
    map.set(file, lines);
  }
  return lines;
}

interface IstanbulEntry {
  path?: string;
  statementMap?: Record<string, { start?: { line?: number }; end?: { line?: number } }>;
  s?: Record<string, number>;
  branchMap?: Record<string, { line?: number; loc?: { start?: { line?: number } }; locations?: Array<{ start?: { line?: number } }> }>;
  b?: Record<string, number[]>;
}

/**
 * Parse Istanbul / v8-to-istanbul `coverage-final.json` into ranked uncovered units.
 * Uncovered statements contribute every line they span; branch data is ignored so that
 * units reflect line coverage (matching the queue contract).
 */
export function parseIstanbulCoverage(json: unknown, opts: CoverageOptions = {}): UncoveredUnit[] {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('coverage JSON must be an object keyed by file path');
  }
  const repoRoot = path.resolve(opts.repoRoot ?? process.cwd());
  const fileLines = new Map<string, Set<number>>();
  let recognized = 0;

  for (const [rawPath, rawEntry] of Object.entries(json as Record<string, unknown>)) {
    const entry = (rawEntry ?? {}) as IstanbulEntry;
    const file = normalizeFileKey(entry.path ?? rawPath, repoRoot);
    if (!file || !isIncludedFile(file, opts)) continue;
    if (!entry.statementMap || !entry.s) continue;
    recognized += 1;
    const lines = getLineSet(fileLines, file);
    for (const [id, loc] of Object.entries(entry.statementMap)) {
      if (entry.s[id] !== 0) continue;
      const startLine = Number(loc?.start?.line ?? 0);
      if (!Number.isFinite(startLine) || startLine <= 0) continue;
      const rawEnd = Number(loc?.end?.line ?? startLine);
      const endLine = Math.min(Number.isFinite(rawEnd) ? rawEnd : startLine, startLine + 500);
      for (let line = startLine; line <= endLine; line += 1) lines.add(line);
    }
  }

  if (recognized === 0 && Object.keys(json as Record<string, unknown>).length > 0) {
    throw new Error('no Istanbul statementMap entries recognized — is this a v8 raw coverage file? Use coverage-final.json or lcov.');
  }
  return buildUnits(fileLines);
}

/** Parse an LCOV file; every `DA:<line>,0` record is an uncovered line. */
export function parseLcov(text: string, opts: CoverageOptions = {}): UncoveredUnit[] {
  const repoRoot = path.resolve(opts.repoRoot ?? process.cwd());
  const fileLines = new Map<string, Set<number>>();
  let current: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('SF:')) {
      const file = normalizeFileKey(line.slice(3).trim(), repoRoot);
      current = file && isIncludedFile(file, opts) ? file : null;
      if (current) getLineSet(fileLines, current);
    } else if (line.startsWith('DA:') && current) {
      const [lineNoRaw, hitsRaw] = line.slice(3).split(',');
      const lineNo = Number(lineNoRaw);
      const hits = Number(hitsRaw);
      if (Number.isInteger(lineNo) && lineNo > 0 && hits === 0) fileLines.get(current)?.add(lineNo);
    } else if (line === 'end_of_record') {
      current = null;
    }
  }
  return buildUnits(fileLines);
}

/**
 * Load a coverage report from a file or coverage directory (looks for coverage-final.json).
 * JSON is treated as Istanbul coverage; anything else as LCOV.
 */
export function loadCoverage(coveragePath: string, opts: CoverageOptions = {}): UncoveredUnit[] {
  const resolved = path.resolve(coveragePath);
  let target = resolved;
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    target = path.join(resolved, 'coverage-final.json');
  }
  const text = fs.readFileSync(target, 'utf8');
  const repoRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : findRepoRoot(path.dirname(target));
  const withRoot = { ...opts, repoRoot };
  if (target.endsWith('.json') || text.trimStart().startsWith('{')) {
    return parseIstanbulCoverage(JSON.parse(text), withRoot);
  }
  return parseLcov(text, withRoot);
}

export interface QueueStats {
  unitCount: number;
  filesWithGaps: number;
  uncoveredLineCount: number;
}

export function queueStats(units: UncoveredUnit[]): QueueStats {
  return {
    unitCount: units.length,
    filesWithGaps: new Set(units.map((unit) => unit.file)).size,
    uncoveredLineCount: units.reduce((sum, unit) => sum + unit.uncoveredLines.length, 0),
  };
}
