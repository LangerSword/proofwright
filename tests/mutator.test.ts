import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyMutant, mutate, sortMutantsForProof, type Mutant } from '../src/core/index.ts';
import { MINI_TSCONFIG, makeTempRepo, removeTempRepo } from './helpers';

const SAMPLE = `export function cmp(a: number, b: number): number {
  if (a < b) return -1;
  if (a >= b) return 1;
  return 0;
}

export function logic(flagA: boolean, flagB: boolean): boolean {
  if (flagA && flagB) return true;
  const fallback = false;
  return fallback || flagA;
}

export function literal(flagA: boolean): boolean {
  if (true) return flagA;
  return false;
}

export function seeds(flagA: boolean): number {
  if (Math.random() < 0.5) return 1;
  return flagA ? 2 : 3;
}

export function unsafe(name: string): boolean {
  return name < "m";
}

export function call(flag: boolean): boolean {
  console.log(true);
  return flag;
}
`;

const lineOf = (needle: string, source = SAMPLE): number => {
  const index = source.split('\n').findIndex((line) => line.includes(needle));
  if (index === -1) throw new Error(`needle not found: ${needle}`);
  return index + 1;
};

describe('mutator', () => {
  it('emits ROR, LCR and BOL candidates with exact positions', () => {
    const mutants = mutate(SAMPLE, 'src/sample.ts');
    const kinds = mutants.map((mutant) => `${mutant.operator}:${mutant.from}->${mutant.to}`);
    expect(kinds).toContain('ROR:<-><=');
    expect(kinds).toContain('ROR:>=->>');
    expect(kinds).toContain('LCR:&&->||');
    expect(kinds).toContain('LCR:||->&&');
    expect(kinds).toContain('BOL:true->false');
    expect(kinds).toContain('BOL:false->true');

    for (const mutant of mutants) {
      expect(mutant.siteId).toMatch(/^mut-[0-9a-f]{10}$/);
      expect(mutant.file).toBe('src/sample.ts');
      expect(typeof mutant.start).toBe('number');
      expect(typeof mutant.end).toBe('number');
      expect(SAMPLE.slice(mutant.start, mutant.end)).toBe(mutant.from);
      expect(mutant.line).toBe(SAMPLE.slice(0, mutant.start).split('\n').length);
      expect(mutant.inRange).toBe(true);
    }
  });

  it('skips non-deterministic sites, string comparisons and parse failures', () => {
    const mutants = mutate(SAMPLE, 'src/sample.ts');
    expect(mutants.some((mutant) => mutant.line === lineOf('Math.random()'))).toBe(false);
    expect(mutants.some((mutant) => mutant.line === lineOf('name < "m"'))).toBe(false);
    expect(mutants.some((mutant) => mutant.line === lineOf('console.log(true)'))).toBe(false);
    expect(mutate('function ( {', 'src/broken.ts')).toEqual([]);
    expect(mutate(SAMPLE, 'src/sample.test.ts')).toEqual([]);
    expect(mutate(SAMPLE, 'test/sample.ts')).toEqual([]);
  });

  it('mutates boolean literals only in conditions, initializers and value positions', () => {
    const mutants = mutate(SAMPLE, 'src/sample.ts').filter((mutant) => mutant.operator === 'BOL');
    const lines = mutants.map((mutant) => mutant.line).sort((a, b) => a - b);
    expect(lines).toEqual(
      [
        lineOf('if (flagA && flagB) return true;'),
        lineOf('const fallback = false;'),
        lineOf('if (true) return flagA;'),
        lineOf('return false;'),
      ].sort((a, b) => a - b),
    );
    expect(mutants.find((mutant) => mutant.line === lineOf('if (true) return flagA;'))?.from).toBe('true');
  });

  it('prefers sites inside the requested line range', () => {
    const startLine = lineOf('export function cmp');
    const endLine = lineOf('return 0;');
    const inRange = mutate(SAMPLE, 'src/sample.ts', [startLine, endLine]);
    expect(inRange.length).toBe(2);
    expect(inRange.every((mutant) => mutant.line >= startLine && mutant.line <= endLine)).toBe(true);
    expect(inRange.map((mutant) => `${mutant.from}->${mutant.to}`)).toEqual(['<-><=', '>=->>']);

    const all = mutate(SAMPLE, 'src/sample.ts', [startLine, endLine], { includeOutsideRange: true });
    expect(all.length).toBeGreaterThan(inRange.length);
    const firstOutside = all.findIndex((mutant) => mutant.inRange === false);
    expect(firstOutside).toBe(inRange.length);
    expect(all.slice(firstOutside).every((mutant) => mutant.inRange === false)).toBe(true);
  });

  it('is deterministic, deduplicated and stable in site ids', () => {
    const first = mutate(SAMPLE, 'src/sample.ts');
    const second = mutate(SAMPLE, 'src/sample.ts');
    expect(second).toEqual(first);
    const ids = first.map((mutant) => mutant.siteId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('sorts proof candidates ROR, then LCR, then BOL', () => {
    const sorted = sortMutantsForProof(mutate(SAMPLE, 'src/sample.ts'));
    const order = sorted.map((mutant) => mutant.operator);
    const firstLcr = order.indexOf('LCR');
    const firstBol = order.indexOf('BOL');
    expect(order.slice(0, firstLcr).every((operator) => operator === 'ROR')).toBe(true);
    expect(order.slice(firstLcr, firstBol).every((operator) => operator === 'LCR')).toBe(true);
    expect(order.slice(firstBol).every((operator) => operator === 'BOL')).toBe(true);
  });

  it('uses the type checker to skip non-numeric ordering comparisons', () => {
    const repo = makeTempRepo({
      'package.json': '{"name":"mini","type":"module"}',
      'tsconfig.json': MINI_TSCONFIG,
      'src/cmp.ts': 'export function lt(a: string, b: string): boolean {\n  return a < b;\n}\n',
    });
    try {
      const src = fs.readFileSync(path.join(repo, 'src/cmp.ts'), 'utf8');
      expect(mutate(src, 'src/cmp.ts')).toHaveLength(1);
      const withChecker = mutate(src, 'src/cmp.ts', undefined, { repoRoot: repo, projectDir: repo });
      expect(withChecker.filter((mutant) => mutant.operator === 'ROR')).toHaveLength(0);
    } finally {
      removeTempRepo(repo);
    }
  });

  it('applies a mutant to a temp copy and restores without touching the real file', () => {
    const source = 'export function lt(a: number, b: number): boolean {\n  return a < b;\n}\n';
    const repo = makeTempRepo({
      'package.json': '{"name":"mini","type":"module"}',
      'src/cmp.ts': source,
    });
    try {
      const mutant = mutate(source, 'src/cmp.ts')[0];
      expect(mutant.from).toBe('<');
      const handle = applyMutant(path.join(repo, 'src/cmp.ts'), mutant, { repoRoot: repo });
      try {
        expect(handle.workDir).not.toBe(repo);
        expect(fs.readFileSync(path.join(repo, 'src/cmp.ts'), 'utf8')).toBe(source);
        expect(fs.readFileSync(handle.filePath, 'utf8')).toContain('return a <= b;');
        expect(fs.existsSync(path.join(handle.workDir, '.git'))).toBe(false);
      } finally {
        handle.restore();
      }
      expect(fs.existsSync(handle.workDir)).toBe(false);
      expect(() => handle.restore()).not.toThrow();
    } finally {
      removeTempRepo(repo);
    }
  });

  it('refuses mutants whose file escapes the repo root', () => {
    const repo = makeTempRepo({ 'package.json': '{}', 'src/a.ts': 'export const a = 1;\n' });
    try {
      const rogue: Mutant = {
        siteId: 'mut-rogue',
        file: '../outside.ts',
        line: 1,
        operator: 'ROR',
        from: '<',
        to: '<=',
        start: 0,
        end: 1,
      };
      expect(() => applyMutant(path.join(repo, 'src/a.ts'), rogue, { repoRoot: repo })).toThrow(/outside repo root/);
    } finally {
      removeTempRepo(repo);
    }
  });
});
