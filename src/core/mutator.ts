import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Node, Project, SyntaxKind, ts, type SourceFile, type Type } from 'ts-morph';
import { findRepoRoot, toPosix } from './coverage.ts';
import type { Mutant, Operator } from './types.ts';

export type LineRange = readonly [number, number] | { startLine: number; endLine: number };

export interface MutateOptions {
  /** Repo root; used to normalize the file path stored in each mutant. */
  repoRoot?: string;
  /**
   * Target repo directory containing tsconfig.json. When set, the TypeScript type
   * checker is used to decide whether ordering comparisons are numeric.
   */
  projectDir?: string;
  /** Also return sites outside the requested line range (flagged `inRange: false`). */
  includeOutsideRange?: boolean;
}

interface NormalizedRange {
  startLine: number;
  endLine: number;
}

const TEST_FILE_RE = /(?:^|\/)(?:__tests__|test|tests)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

const NONDETERMINISTIC_RE =
  /\b(?:Math\.random|Date\.now|performance\.now|process\.hrtime|crypto\.randomUUID|setTimeout|setInterval)\b|new\s+Date\s*\(\s*\)/;

const ROR_ORDERING: Partial<Record<SyntaxKind, string>> = {
  [SyntaxKind.LessThanToken]: '<=',
  [SyntaxKind.LessThanEqualsToken]: '<',
  [SyntaxKind.GreaterThanToken]: '>=',
  [SyntaxKind.GreaterThanEqualsToken]: '>',
};

const ROR_EQUALITY: Partial<Record<SyntaxKind, string>> = {
  [SyntaxKind.EqualsEqualsEqualsToken]: '!==',
  [SyntaxKind.ExclamationEqualsEqualsToken]: '===',
};

const LCR_MAP: Partial<Record<SyntaxKind, string>> = {
  [SyntaxKind.AmpersandAmpersandToken]: '||',
  [SyntaxKind.BarBarToken]: '&&',
};

const STATEMENT_KINDS = new Set<SyntaxKind>([
  SyntaxKind.VariableStatement,
  SyntaxKind.ExpressionStatement,
  SyntaxKind.ReturnStatement,
  SyntaxKind.IfStatement,
  SyntaxKind.ForStatement,
  SyntaxKind.ForInStatement,
  SyntaxKind.ForOfStatement,
  SyntaxKind.WhileStatement,
  SyntaxKind.DoStatement,
  SyntaxKind.SwitchStatement,
  SyntaxKind.ThrowStatement,
  SyntaxKind.TryStatement,
]);

const OP_ORDER: Record<Operator, number> = { ROR: 0, LCR: 1, BOL: 2 };

function normalizeRange(lineRange?: LineRange): NormalizedRange | undefined {
  if (!lineRange) return undefined;
  let startLine: number;
  let endLine: number;
  if (Array.isArray(lineRange)) {
    startLine = lineRange[0];
    endLine = lineRange[1];
  } else {
    const named = lineRange as { startLine: number; endLine: number };
    startLine = named.startLine;
    endLine = named.endLine;
  }
  if (!Number.isFinite(startLine) || !Number.isFinite(endLine)) return undefined;
  return { startLine: Math.min(startLine, endLine), endLine: Math.max(startLine, endLine) };
}

function normalizeMutantFile(filePath: string, repoRoot?: string): string {
  const posix = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (repoRoot && path.isAbsolute(filePath)) {
    const rel = toPosix(path.relative(repoRoot, filePath));
    if (!rel.startsWith('..')) return rel;
  }
  return path.posix.normalize(posix);
}

function siteIdFor(
  file: string,
  line: number,
  start: number,
  end: number,
  operator: Operator,
  from: string,
  to: string,
): string {
  const hash = createHash('sha1')
    .update(`${file}:${line}:${start}:${end}:${operator}:${from}->${to}`)
    .digest('hex')
    .slice(0, 10);
  return `mut-${hash}`;
}

function isNumberLikeType(type: Type): boolean {
  const flags = type.getFlags();
  if ((flags & ts.TypeFlags.NumberLike) !== 0) return true;
  if ((flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return true;
  if (type.isUnion()) return type.getUnionTypes().every(isNumberLikeType);
  return false;
}

/** Fallback guard used when no type checker is available. */
function isObviouslyNonNumeric(node: Node): boolean {
  const kind = node.getKind();
  if (
    kind === SyntaxKind.StringLiteral ||
    kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
    kind === SyntaxKind.TemplateExpression ||
    kind === SyntaxKind.TrueKeyword ||
    kind === SyntaxKind.FalseKeyword
  ) {
    return true;
  }
  if (Node.isTypeOfExpression(node)) return true;
  if (Node.isParenthesizedExpression(node)) return isObviouslyNonNumeric(node.getExpression());
  if (Node.isAsExpression(node) || Node.isNonNullExpression(node)) return isObviouslyNonNumeric(node.getExpression());
  if (Node.isPrefixUnaryExpression(node)) return isObviouslyNonNumeric(node.getOperand());
  return false;
}

function orderingIsSafe(expr: { getLeft(): Node; getRight(): Node }, useChecker: boolean): boolean {
  if (useChecker) {
    return isNumberLikeType(expr.getLeft().getType()) && isNumberLikeType(expr.getRight().getType());
  }
  return !isObviouslyNonNumeric(expr.getLeft()) && !isObviouslyNonNumeric(expr.getRight());
}

function enclosingStatementText(node: Node): string {
  let current: Node | undefined = node;
  while (current) {
    if (STATEMENT_KINDS.has(current.getKind())) return current.getText();
    current = current.getParent();
  }
  return node.getText();
}

/** Boolean literals are only mutated in conditions, initializers and value-returning positions. */
function isBooleanLiteralContext(node: Node): boolean {
  let current: Node = node;
  let parent = current.getParent();
  while (parent && Node.isParenthesizedExpression(parent)) {
    current = parent;
    parent = current.getParent();
  }
  if (!parent) return false;
  if (Node.isIfStatement(parent) || Node.isWhileStatement(parent) || Node.isDoStatement(parent)) {
    return parent.getExpression() === current;
  }
  if (Node.isForStatement(parent)) return parent.getCondition() === current;
  if (Node.isConditionalExpression(parent)) {
    return parent.getCondition() === current || parent.getWhenTrue() === current || parent.getWhenFalse() === current;
  }
  if (Node.isPrefixUnaryExpression(parent)) {
    return parent.getOperatorToken() === SyntaxKind.ExclamationToken;
  }
  if (Node.isBinaryExpression(parent)) {
    const operator = parent.getOperatorToken().getKind();
    if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken) return true;
    if (operator === SyntaxKind.EqualsToken) return parent.getRight() === current;
    return false;
  }
  if (Node.isVariableDeclaration(parent)) return parent.getInitializer() === current;
  if (Node.isPropertyDeclaration(parent)) return parent.getInitializer() === current;
  if (Node.isParameterDeclaration(parent)) return parent.getInitializer() === current;
  if (Node.isPropertyAssignment(parent)) return parent.getInitializer() === current;
  if (Node.isReturnStatement(parent)) return parent.getExpression() === current;
  if (Node.isArrowFunction(parent)) return parent.getBody() === current;
  return false;
}

interface ProjectBundle {
  sourceFile: SourceFile;
  useChecker: boolean;
}

function openProject(
  filePath: string,
  sourceText: string,
  opts: MutateOptions,
): ProjectBundle | null {
  if (opts.projectDir) {
    const tsconfig = path.join(opts.projectDir, 'tsconfig.json');
    if (fs.existsSync(tsconfig)) {
      try {
        const project = new Project({ tsConfigFilePath: tsconfig });
        const abs = path.resolve(opts.projectDir, filePath);
        let sourceFile = project.getSourceFile(abs);
        if (!sourceFile) sourceFile = project.addSourceFileAtPath(abs);
        if (sourceFile.getFullText() !== sourceText) sourceFile.replaceWithText(sourceText);
        return { sourceFile, useChecker: true };
      } catch {
        // Fall back to a single-file in-memory project below.
      }
    }
  }
  try {
    const project = new Project({
      useInMemoryFileSystem: true,
      skipAddingFilesFromTsConfig: true,
      compilerOptions: {
        allowJs: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.Preserve,
      },
    });
    const sourceFile = project.createSourceFile(filePath || 'source.ts', sourceText, { overwrite: true });
    return { sourceFile, useChecker: false };
  } catch {
    return null;
  }
}

/**
 * Find candidate mutants for a source file. Sites inside `lineRange` are returned
 * first (and are the only ones returned unless `includeOutsideRange` is set).
 *
 * Operators:
 *  - ROR: `<`↔`<=`, `>`↔`>=` (ordering; only on numeric operands when type info is
 *    available, or on operands that are not obviously non-numeric), `===`↔`!==`
 *  - LCR: `&&`↔`||`
 *  - BOL: `true`↔`false` in conditions/initializers/value positions
 */
export function mutate(
  sourceText: string,
  filePath: string,
  lineRange?: LineRange,
  opts: MutateOptions = {},
): Mutant[] {
  const file = normalizeMutantFile(filePath, opts.repoRoot);
  if (TEST_FILE_RE.test(file)) return [];

  const range = normalizeRange(lineRange);
  const bundle = openProject(filePath, sourceText, opts);
  if (!bundle) return [];
  const { sourceFile, useChecker } = bundle;

  try {
    const syntactic = sourceFile
      .getProject()
      .getProgram()
      .compilerObject.getSyntacticDiagnostics(sourceFile.compilerNode);
    if (syntactic.length > 0) return [];
  } catch {
    return [];
  }

  const candidates: Mutant[] = [];
  const seen = new Set<string>();

  const add = (
    operator: Operator,
    from: string,
    to: string,
    line: number,
    start: number,
    end: number,
    column: number,
    statementText: string,
  ) => {
    if (NONDETERMINISTIC_RE.test(statementText)) return;
    const key = `${line}:${start}:${end}:${from}->${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    const inRange = range ? line >= range.startLine && line <= range.endLine : true;
    if (!inRange && !opts.includeOutsideRange) return;
    candidates.push({
      siteId: siteIdFor(file, line, start, end, operator, from, to),
      file,
      line,
      operator,
      from,
      to,
      column,
      start,
      end,
      inRange,
    });
  };

  for (const expr of sourceFile.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    const token = expr.getOperatorToken();
    const kind = token.getKind();
    const line = token.getStartLineNumber();
    const start = token.getStart();
    const end = token.getEnd();
    const statementText = enclosingStatementText(expr);

    const orderingTo = ROR_ORDERING[kind];
    if (orderingTo !== undefined) {
      if (!orderingIsSafe(expr, useChecker)) continue;
      add('ROR', token.getText(), orderingTo, line, start, end, start - token.getStartLinePos(), statementText);
      continue;
    }
    const equalityTo = ROR_EQUALITY[kind];
    if (equalityTo !== undefined) {
      add('ROR', token.getText(), equalityTo, line, start, end, start - token.getStartLinePos(), statementText);
      continue;
    }
    const logicalTo = LCR_MAP[kind];
    if (logicalTo !== undefined) {
      add('LCR', token.getText(), logicalTo, line, start, end, start - token.getStartLinePos(), statementText);
    }
  }

  for (const kind of [SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword]) {
    for (const literal of sourceFile.getDescendantsOfKind(kind)) {
      if (!isBooleanLiteralContext(literal)) continue;
      const from = literal.getText();
      const to = from === 'true' ? 'false' : 'true';
      const line = literal.getStartLineNumber();
      const start = literal.getStart();
      add('BOL', from, to, line, start, literal.getEnd(), start - literal.getStartLinePos(), enclosingStatementText(literal));
    }
  }

  candidates.sort((a, b) => {
    const rangeDelta = Number(b.inRange ?? true) - Number(a.inRange ?? true);
    if (rangeDelta !== 0) return rangeDelta;
    if (a.line !== b.line) return a.line - b.line;
    const columnDelta = (a.column ?? 0) - (b.column ?? 0);
    if (columnDelta !== 0) return columnDelta;
    return OP_ORDER[a.operator] - OP_ORDER[b.operator];
  });
  return candidates;
}

/** Sort mutants for proof: ROR first, then LCR, then BOL; stable by source position. */
export function sortMutantsForProof(mutants: Mutant[]): Mutant[] {
  return [...mutants].sort((a, b) => {
    const opDelta = OP_ORDER[a.operator] - OP_ORDER[b.operator];
    if (opDelta !== 0) return opDelta;
    if (a.line !== b.line) return a.line - b.line;
    return (a.column ?? 0) - (b.column ?? 0);
  });
}

export interface ApplyMutantOptions {
  /** Repo root containing the file. Inferred from srcPath when omitted. */
  repoRoot?: string;
  /** Prefix for the temporary directory (default `proofwright-mut-`). */
  tempPrefix?: string;
}

export interface AppliedMutant {
  mutant: Mutant;
  /** Real repo root — never modified. */
  repoRoot: string;
  /** Temporary copy of the repo that contains the patched file. */
  workDir: string;
  /** Path of the patched file inside workDir. */
  filePath: string;
  /** Remove the temporary copy. Safe to call twice. */
  restore: () => void;
}

function replaceOnLine(text: string, mutant: Mutant): string | null {
  const lines = text.split('\n');
  const index = mutant.line - 1;
  if (index < 0 || index >= lines.length) return null;
  const at = lines[index].indexOf(mutant.from);
  if (at === -1) return null;
  lines[index] = lines[index].slice(0, at) + mutant.to + lines[index].slice(at + mutant.from.length);
  return lines.join('\n');
}

/**
 * Copy the repo to a temp directory, apply exactly one mutant to the copy, and
 * return a handle whose `restore()` deletes the copy. The real working tree is
 * never touched. `node_modules` is symlinked so test runners resolve normally.
 */
export function applyMutant(srcPath: string, mutant: Mutant, opts: ApplyMutantOptions = {}): AppliedMutant {
  const absSrc = path.resolve(srcPath);
  if (!fs.existsSync(absSrc)) throw new Error(`source file not found: ${absSrc}`);
  const repoRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : findRepoRoot(path.dirname(absSrc));
  const relFile = path.isAbsolute(mutant.file)
    ? path.relative(repoRoot, mutant.file)
    : mutant.file.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!relFile || relFile.startsWith('..') || path.isAbsolute(relFile)) {
    throw new Error(`mutant file ${mutant.file} is outside repo root ${repoRoot}`);
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), opts.tempPrefix ?? 'proofwright-mut-'));
  try {
    fs.cpSync(repoRoot, workDir, {
      recursive: true,
      filter: (source) => {
        const rel = path.relative(repoRoot, source);
        if (!rel) return true;
        const segments = rel.split(path.sep);
        if (segments.some((segment) => segment === 'node_modules' || segment === '.git' || segment === 'coverage' || segment === 'dist')) {
          return false;
        }
        return true;
      },
    });
    const realModules = path.join(repoRoot, 'node_modules');
    if (fs.existsSync(realModules)) {
      try {
        fs.symlinkSync(realModules, path.join(workDir, 'node_modules'), 'dir');
      } catch {
        // If symlinking is not permitted the runner will report an error status.
      }
    }

    const destFile = path.join(workDir, relFile);
    if (!fs.existsSync(destFile)) throw new Error(`mutant target missing in copy: ${relFile}`);
    const original = fs.readFileSync(destFile, 'utf8');
    let patched: string | null = null;
    if (Number.isInteger(mutant.start) && Number.isInteger(mutant.end)) {
      const start = mutant.start as number;
      const end = mutant.end as number;
      if (start >= 0 && end <= original.length && original.slice(start, end) === mutant.from) {
        patched = original.slice(0, start) + mutant.to + original.slice(end);
      }
    }
    if (patched === null) patched = replaceOnLine(original, mutant);
    if (patched === null) {
      throw new Error(`could not apply mutant ${mutant.siteId}: "${mutant.from}" not found at ${mutant.file}:${mutant.line}`);
    }
    if (patched === original) throw new Error(`mutant ${mutant.siteId} produced no change`);
    fs.writeFileSync(destFile, patched, 'utf8');

    let restored = false;
    return {
      mutant,
      repoRoot,
      workDir,
      filePath: destFile,
      restore: () => {
        if (restored) return;
        restored = true;
        fs.rmSync(workDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    fs.rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
}
