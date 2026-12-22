/**
 * SonarQube Cloud REST client (also works against SonarQube Server via SONAR_HOST_URL).
 *
 * Auth: HTTP Basic with `<token>:` (SonarQube's documented token scheme).
 * Endpoints used:
 *   GET /api/qualitygates/project_status?projectKey=…&pullRequest=…
 *   GET /api/qualitygates/project_status?projectKey=…                (main branch / our own repo)
 *   GET /api/issues/search?componentKeys=…&pullRequest=…&resolved=false&p=…&ps=…
 *   GET /api/measures/component?component=…&metricKeys=…[&pullRequest=…|&branch=…]
 *
 * No token is ever logged or placed in a URL. Values come from SONAR_TOKEN and
 * SONAR_HOST_URL (optional, defaults to https://sonarcloud.io).
 */

import { Buffer } from 'node:buffer';
import {
  DEFAULT_RETRY,
  DEFAULT_TIMEOUT_MS,
  TransportError,
  defaultSleep,
  httpRequest,
  type HttpDeps,
  type HttpResponse,
  type RetryOverrides,
} from './http.ts';

export const DEFAULT_SONAR_HOST = 'https://sonarcloud.io';
export const DEFAULT_METRIC_KEYS = [
  'coverage',
  'uncovered_lines',
  'new_coverage',
  'new_uncovered_lines',
] as const;

export type GateStatus = 'OK' | 'ERROR' | 'WARN' | 'NONE';
export const GATE_STATUSES = ['OK', 'ERROR', 'WARN', 'NONE'] as const;

export type IssueSeverity = 'INFO' | 'MINOR' | 'MAJOR' | 'CRITICAL' | 'BLOCKER' | 'UNKNOWN';
export type IssueType = 'CODE_SMELL' | 'BUG' | 'VULNERABILITY' | 'SECURITY_HOTSPOT' | 'UNKNOWN';

const SEVERITIES: readonly string[] = ['INFO', 'MINOR', 'MAJOR', 'CRITICAL', 'BLOCKER'];
const ISSUE_TYPES: readonly string[] = ['CODE_SMELL', 'BUG', 'VULNERABILITY', 'SECURITY_HOTSPOT'];

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

export type SonarErrorCode = 'CONFIG' | 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'PARSE';

export class SonarError extends Error {
  readonly code: SonarErrorCode;

  constructor(code: SonarErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options as ErrorOptions | undefined);
    this.name = 'SonarError';
    this.code = code;
  }
}

export class SonarConfigError extends SonarError {
  constructor(message: string) {
    super('CONFIG', message);
    this.name = 'SonarConfigError';
  }
}

export class SonarTimeoutError extends SonarError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('TIMEOUT', message, options);
    this.name = 'SonarTimeoutError';
  }
}

export class SonarNetworkError extends SonarError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('NETWORK', message, options);
    this.name = 'SonarNetworkError';
  }
}

export class SonarHttpError extends SonarError {
  readonly status: number;
  readonly url: string;
  readonly bodySnippet: string;

  constructor(args: { status: number; url: string; bodySnippet: string; message: string }) {
    super('HTTP', args.message);
    this.name = 'SonarHttpError';
    this.status = args.status;
    this.url = args.url;
    this.bodySnippet = args.bodySnippet;
  }
}

/**
 * True for the 404 SonarQube Cloud returns while a fresh pull request has not been analysed yet
 * ("Component '<key>' of pull request '<n>' not found"). CI needs a minute or two to submit the
 * analysis, so the gate must keep polling instead of giving up. Any other 404 (unknown project key,
 * wrong organization) will not heal by waiting and stays fatal.
 */
export function isPendingPullRequestAnalysis(error: unknown): boolean {
  return error instanceof SonarHttpError && error.status === 404 && /pull request/i.test(error.message);
}

export class SonarParseError extends SonarError {
  readonly url?: string;

  constructor(message: string, url?: string) {
    super('PARSE', message);
    this.name = 'SonarParseError';
    this.url = url;
  }
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export interface GateCondition {
  status: GateStatus;
  metricKey: string;
  metricName?: string;
  comparator?: string;
  errorThreshold?: string;
  actualValue?: string;
  ignoredCondition?: boolean;
}

export interface GateStatusResult {
  status: GateStatus;
  conditions: GateCondition[];
  ignoredConditions: boolean;
  periodIndex?: number;
}

export interface PRIssue {
  key: string;
  rule: string;
  severity: IssueSeverity;
  type: IssueType;
  component: string;
  project?: string;
  line?: number;
  message: string;
  status?: string;
  resolution?: string;
  effort?: string;
  debt?: string;
  tags?: string[];
  author?: string;
  creationDate?: string;
  updateDate?: string;
}

export interface IssuesPage {
  issues: PRIssue[];
  paging: { pageIndex: number; pageSize: number; total: number };
  total: number;
}

export interface PRIssuesResult {
  issues: PRIssue[];
  /** paging.total reported by Sonar for the last page fetched. */
  total: number;
  /** Number of pages requested. */
  pages: number;
  /**
   * True when fewer unique issues were collected than paging.total (maxPages
   * cap reached, server paging lied, or issues shifted between pages).
   */
  truncated: boolean;
}

export interface MeasuresResult {
  componentKey: string;
  componentName?: string;
  /** Requested metrics only; missing metrics are null. */
  measures: Record<string, number | null>;
}

export interface PRGateParams {
  projectKey: string;
  pullRequest: string | number;
}

export interface IssuesParams extends PRGateParams {
  page?: number;
  pageSize?: number;
}

export interface AllIssuesParams extends PRGateParams {
  pageSize?: number;
  maxPages?: number;
}

export interface MeasuresParams {
  projectKey: string;
  metricKeys?: readonly string[];
  /** Exactly one of branch / pullRequest may be supplied. */
  branch?: string;
  pullRequest?: string | number;
}

export interface SonarClientOptions {
  token?: string;
  hostUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retry?: RetryOverrides;
  timeoutMs?: number;
}

export interface SonarClient {
  readonly hostUrl: string;
  getPRGateStatus(params: PRGateParams): Promise<GateStatusResult>;
  getMainGateStatus(params: { projectKey: string }): Promise<GateStatusResult>;
  getPRIssues(params: IssuesParams): Promise<IssuesPage>;
  getAllPRIssues(params: AllIssuesParams): Promise<PRIssuesResult>;
  getMeasures(params: MeasuresParams): Promise<MeasuresResult>;
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function scalarToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function normalizeGateStatus(value: unknown): GateStatus | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return (GATE_STATUSES as readonly string[]).includes(upper) ? (upper as GateStatus) : null;
}

function requireGateStatus(value: unknown, context: string, url: string): GateStatus {
  const status = normalizeGateStatus(value);
  if (status === null) {
    throw new SonarParseError(`${context}: unknown quality gate status ${JSON.stringify(value)}`, url);
  }
  return status;
}

function parseGateCondition(raw: unknown, index: number, url: string): GateCondition {
  if (!isRecord(raw)) {
    throw new SonarParseError(`projectStatus.conditions[${index}] is not an object`, url);
  }
  const metricKey = str(raw.metricKey);
  if (!metricKey) {
    throw new SonarParseError(`projectStatus.conditions[${index}].metricKey is missing`, url);
  }
  const rawStatus = str(raw.status);
  const status = rawStatus === undefined ? 'NONE' : (normalizeGateStatus(rawStatus) ?? 'NONE');
  return {
    status,
    metricKey,
    metricName: str(raw.metricName),
    comparator: str(raw.comparator),
    errorThreshold: scalarToString(raw.errorThreshold),
    actualValue: scalarToString(raw.actualValue),
    ignoredCondition: typeof raw.ignoredCondition === 'boolean' ? raw.ignoredCondition : undefined,
  };
}

function parseGateResponse(raw: unknown, url: string): GateStatusResult {
  if (!isRecord(raw) || !isRecord(raw.projectStatus)) {
    throw new SonarParseError('response is missing the projectStatus object', url);
  }
  const ps = raw.projectStatus;
  const status = requireGateStatus(ps.status, 'projectStatus.status', url);
  let conditions: GateCondition[] = [];
  if (ps.conditions !== undefined) {
    if (!Array.isArray(ps.conditions)) {
      throw new SonarParseError('projectStatus.conditions is not an array', url);
    }
    conditions = ps.conditions.map((c, i) => parseGateCondition(c, i, url));
  }
  return {
    status,
    conditions,
    ignoredConditions: ps.ignoredConditions === true,
    periodIndex: num(ps.periodIndex),
  };
}

function normalizeSeverity(value: unknown): IssueSeverity {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return SEVERITIES.includes(upper) ? (upper as IssueSeverity) : 'UNKNOWN';
}

function normalizeIssueType(value: unknown): IssueType {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return ISSUE_TYPES.includes(upper) ? (upper as IssueType) : 'UNKNOWN';
}

function parseIssue(raw: unknown, index: number, url: string): PRIssue {
  if (!isRecord(raw)) {
    throw new SonarParseError(`issues[${index}] is not an object`, url);
  }
  const key = str(raw.key);
  const rule = str(raw.rule);
  const component = str(raw.component);
  if (!key || !rule || !component) {
    throw new SonarParseError(`issues[${index}] is missing key, rule, or component`, url);
  }
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : undefined;
  return {
    key,
    rule,
    component,
    severity: normalizeSeverity(raw.severity),
    type: normalizeIssueType(raw.type),
    message: str(raw.message) ?? str(raw.messageFormatted) ?? '',
    project: str(raw.project),
    line: num(raw.line),
    status: str(raw.status),
    resolution: str(raw.resolution),
    effort: str(raw.effort),
    debt: str(raw.debt),
    tags,
    author: str(raw.author),
    creationDate: str(raw.creationDate),
    updateDate: str(raw.updateDate),
  };
}

function parseIssuesPage(raw: unknown, url: string): IssuesPage {
  if (!isRecord(raw)) throw new SonarParseError('issues response is not an object', url);
  if (!Array.isArray(raw.issues)) throw new SonarParseError('issues response is missing the issues array', url);
  if (!isRecord(raw.paging)) throw new SonarParseError('issues response is missing paging', url);
  const pageIndex = num(raw.paging.pageIndex);
  const pageSize = num(raw.paging.pageSize);
  const total = num(raw.paging.total);
  if (pageIndex === undefined || pageSize === undefined || total === undefined) {
    throw new SonarParseError('paging must contain numeric pageIndex, pageSize, and total', url);
  }
  return {
    issues: raw.issues.map((issue, i) => parseIssue(issue, i, url)),
    paging: { pageIndex, pageSize, total },
    total,
  };
}

function parseMeasures(raw: unknown, metricKeys: readonly string[], url: string): MeasuresResult {
  if (!isRecord(raw) || !isRecord(raw.component)) {
    throw new SonarParseError('measures response is missing the component object', url);
  }
  const component = raw.component;
  const key = str(component.key);
  if (!key) throw new SonarParseError('measures component.key is missing', url);
  const measures: Record<string, number | null> = {};
  for (const k of metricKeys) measures[k] = null;

  if (component.measures !== undefined) {
    if (!Array.isArray(component.measures)) {
      throw new SonarParseError('component.measures is not an array', url);
    }
    for (const m of component.measures) {
      if (!isRecord(m)) continue;
      const metric = str(m.metric);
      if (!metric) continue;
      if (!(metric in measures)) continue;
      const value = typeof m.value === 'number' ? m.value : typeof m.value === 'string' ? Number(m.value) : Number.NaN;
      measures[metric] = Number.isFinite(value) ? value : null;
    }
  }

  return { componentKey: key, componentName: str(component.name), measures };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function requireNonEmpty(value: unknown, name: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  throw new SonarConfigError(`${name} is required and must be a non-empty string or number`);
}

function normalizePullRequest(value: unknown): string {
  return requireNonEmpty(value, 'pullRequest');
}

function buildUrl(hostUrl: string, pathname: string, params: Record<string, string | number | undefined>): string {
  const url = new URL(`${hostUrl}${pathname}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 300 ? `${flat.slice(0, 300)}…` : flat;
}

function httpErrorHint(status: number): string {
  switch (status) {
    case 401:
      return ' — check SONAR_TOKEN (invalid or expired)';
    case 403:
      return ' — token lacks permission for this project, or the project is private';
    case 404:
      return ' — check projectKey / pullRequest, and SONAR_HOST_URL';
    case 429:
      return ' — rate limited by SonarQube Cloud';
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export function createSonarClient(options: SonarClientOptions = {}): SonarClient {
  const token = (options.token ?? process.env.SONAR_TOKEN ?? '').trim();
  if (!token) {
    throw new SonarConfigError('SONAR_TOKEN is not set (pass options.token or export SONAR_TOKEN)');
  }

  const rawHost = (options.hostUrl ?? process.env.SONAR_HOST_URL ?? DEFAULT_SONAR_HOST).trim();
  let parsedHost: URL;
  try {
    parsedHost = new URL(rawHost);
  } catch {
    throw new SonarConfigError(`SONAR_HOST_URL is not a valid URL: ${JSON.stringify(rawHost)}`);
  }
  if (parsedHost.protocol !== 'https:' && parsedHost.protocol !== 'http:') {
    throw new SonarConfigError(`SONAR_HOST_URL must be http(s): ${JSON.stringify(rawHost)}`);
  }
  const hostUrl = rawHost.replace(/\/+$/, '');

  const authHeader = `Basic ${Buffer.from(`${token}:`, 'utf8').toString('base64')}`;
  const headers: Record<string, string> = {
    Authorization: authHeader,
    Accept: 'application/json',
    'User-Agent': 'proofwright-gates/0.1.0',
  };

  const fetchImpl: typeof fetch =
    options.fetchImpl ??
    ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (typeof globalThis.fetch !== 'function') {
        throw new SonarNetworkError('global fetch is not available in this runtime');
      }
      return globalThis.fetch(input, init);
    });
  const deps: HttpDeps = { fetchImpl, sleep: options.sleep ?? defaultSleep };
  const retry: RetryOverrides = { ...DEFAULT_RETRY, ...(options.retry ?? {}) };
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function send(url: string): Promise<HttpResponse> {
    try {
      return await httpRequest({ url, method: 'GET', headers, timeoutMs, retry, retryable: true }, deps);
    } catch (err) {
      if (err instanceof TransportError) {
        if (err.kind === 'timeout') {
          throw new SonarTimeoutError(`Sonar request timed out (${timeoutMs} ms): ${url}`, { cause: err });
        }
        throw new SonarNetworkError(`Sonar request failed: ${url} (${err.message})`, { cause: err });
      }
      throw err;
    }
  }

  async function getJson(
    pathname: string,
    params: Record<string, string | number | undefined>,
    label: string,
  ): Promise<{ raw: unknown; url: string }> {
    const url = buildUrl(hostUrl, pathname, params);
    const res = await send(url);
    if (!res.ok) {
      const bodySnippet = snippet(res.text);
      throw new SonarHttpError({
        status: res.status,
        url,
        bodySnippet,
        message: `Sonar ${label} failed: HTTP ${res.status} for ${url}${httpErrorHint(res.status)}${
          bodySnippet ? ` — ${bodySnippet}` : ''
        }`,
      });
    }
    if (res.text.trim() === '') {
      throw new SonarParseError(`Sonar ${label} returned an empty body`, url);
    }
    try {
      return { raw: JSON.parse(res.text) as unknown, url };
    } catch {
      throw new SonarParseError(`Sonar ${label} returned invalid JSON`, url);
    }
  }

  async function getPRIssues(params: IssuesParams): Promise<IssuesPage> {
    const projectKey = requireNonEmpty(params.projectKey, 'projectKey');
    const pullRequest = normalizePullRequest(params.pullRequest);
    const page = params.page === undefined ? 1 : Math.max(1, Math.floor(params.page));
    const pageSize = params.pageSize === undefined ? 100 : Math.min(500, Math.max(1, Math.floor(params.pageSize)));

    const { raw, url } = await getJson(
      '/api/issues/search',
      {
        componentKeys: projectKey,
        pullRequest,
        resolved: 'false',
        p: page,
        ps: pageSize,
      },
      'issues search',
    );
    return parseIssuesPage(raw, url);
  }

  return {
    hostUrl,

    async getPRGateStatus(params: PRGateParams): Promise<GateStatusResult> {
      const projectKey = requireNonEmpty(params.projectKey, 'projectKey');
      const pullRequest = normalizePullRequest(params.pullRequest);
      const { raw, url } = await getJson(
        '/api/qualitygates/project_status',
        { projectKey, pullRequest },
        'quality gate (PR)',
      );
      return parseGateResponse(raw, url);
    },

    async getMainGateStatus(params: { projectKey: string }): Promise<GateStatusResult> {
      const projectKey = requireNonEmpty(params.projectKey, 'projectKey');
      const { raw, url } = await getJson('/api/qualitygates/project_status', { projectKey }, 'quality gate (main)');
      return parseGateResponse(raw, url);
    },

    getPRIssues,

    async getAllPRIssues(params: AllIssuesParams): Promise<PRIssuesResult> {
      const pageSize = params.pageSize === undefined ? 100 : Math.min(500, Math.max(1, Math.floor(params.pageSize)));
      const maxPages = params.maxPages === undefined ? 40 : Math.max(1, Math.floor(params.maxPages));

      const first = await getPRIssues({ ...params, page: 1, pageSize });
      const byKey = new Map<string, PRIssue>();
      for (const issue of first.issues) byKey.set(issue.key, issue);

      let total = first.total;
      let pages = 1;
      const serverPageSize = first.paging.pageSize > 0 ? first.paging.pageSize : pageSize;
      const totalPages = Math.ceil(Math.max(total, first.issues.length) / serverPageSize);
      const lastPage = Math.min(Math.max(totalPages, 1), maxPages);

      for (let p = 2; p <= lastPage; p += 1) {
        const next = await getPRIssues({ ...params, page: p, pageSize });
        pages += 1;
        total = Math.max(total, next.total);
        for (const issue of next.issues) byKey.set(issue.key, issue);
        if (next.issues.length === 0) break;
      }

      const issues = [...byKey.values()];
      return { issues, total, pages, truncated: issues.length < total };
    },

    async getMeasures(params: MeasuresParams): Promise<MeasuresResult> {
      const projectKey = requireNonEmpty(params.projectKey, 'projectKey');
      if (params.branch && params.pullRequest !== undefined) {
        throw new SonarConfigError('getMeasures accepts branch or pullRequest, not both');
      }
      const metricKeys = params.metricKeys === undefined ? [...DEFAULT_METRIC_KEYS] : [...params.metricKeys];
      if (metricKeys.length === 0) {
        throw new SonarConfigError('metricKeys must contain at least one metric');
      }
      for (const key of metricKeys) {
        if (key.trim() === '') throw new SonarConfigError('metricKeys must not contain empty keys');
      }
      const { raw, url } = await getJson(
        '/api/measures/component',
        {
          component: projectKey,
          metricKeys: metricKeys.join(','),
          branch: params.branch?.trim() || undefined,
          pullRequest: params.pullRequest === undefined ? undefined : normalizePullRequest(params.pullRequest),
        },
        'measures',
      );
      return parseMeasures(raw, metricKeys, url);
    },
  };
}
