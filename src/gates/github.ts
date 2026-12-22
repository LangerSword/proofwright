/**
 * GitHub REST client for Proofwright. No `gh` CLI, no shelling out.
 *
 * Auth: `Authorization: Bearer <GITHUB_TOKEN>` (fine-grained PAT or GitHub App
 * installation token). API version pinned with X-GitHub-Api-Version.
 *
 * Git push/commit are deliberately NOT here — a `git` CLI does those. This
 * client only covers the PR/issue/contents surface the Gatekeeper and Author
 * need: read PR/checks, squash-merge idempotently, label, comment, branch refs,
 * file contents, and opening a PR.
 *
 * Env (never hardcode values): GITHUB_TOKEN, GITHUB_REPO (owner/name).
 */

import {
  DEFAULT_RETRY,
  DEFAULT_TIMEOUT_MS,
  TransportError,
  defaultSleep,
  httpRequest,
  retryAfterMs,
  type HttpDeps,
  type HttpResponse,
  type RetryOverrides,
} from './http.ts';

export const GITHUB_API_BASE = 'https://api.github.com';
export const GITHUB_API_VERSION = '2022-11-28';
export const USER_AGENT = 'proofwright-gates/0.1.0';

/** Names SonarCloud / SonarQube GitHub checks and commit statuses use. */
export const SONAR_CHECK_NAME_PATTERN = /sonar(?:cloud|qube)?/i;

export const DEFAULT_POLL_INTERVAL_MS = 2000;
export const DEFAULT_MAX_MERGE_POLLS = 10;
export const DEFAULT_MERGE_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// Typed errors
// ---------------------------------------------------------------------------

export type GitHubErrorCode =
  | 'CONFIG'
  | 'INPUT'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP'
  | 'NOT_FOUND'
  | 'RATE_LIMIT'
  | 'PARSE'
  | 'MERGE';

export class GitHubError extends Error {
  readonly code: GitHubErrorCode;

  constructor(code: GitHubErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options as ErrorOptions | undefined);
    this.name = 'GitHubError';
    this.code = code;
  }
}

export class GitHubConfigError extends GitHubError {
  constructor(message: string) {
    super('CONFIG', message);
    this.name = 'GitHubConfigError';
  }
}

export class GitHubInputError extends GitHubError {
  constructor(message: string) {
    super('INPUT', message);
    this.name = 'GitHubInputError';
  }
}

export class GitHubTimeoutError extends GitHubError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('TIMEOUT', message, options);
    this.name = 'GitHubTimeoutError';
  }
}

export class GitHubNetworkError extends GitHubError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('NETWORK', message, options);
    this.name = 'GitHubNetworkError';
  }
}

export class GitHubParseError extends GitHubError {
  readonly url?: string;

  constructor(message: string, url?: string) {
    super('PARSE', message);
    this.name = 'GitHubParseError';
    this.url = url;
  }
}

export class GitHubHttpError extends GitHubError {
  readonly status: number;
  readonly method: string;
  readonly url: string;
  readonly bodySnippet: string;

  constructor(args: {
    status: number;
    method: string;
    url: string;
    bodySnippet: string;
    message: string;
    code?: GitHubErrorCode;
    cause?: unknown;
  }) {
    super(args.code ?? 'HTTP', args.message, { cause: args.cause });
    this.name = 'GitHubHttpError';
    this.status = args.status;
    this.method = args.method;
    this.url = args.url;
    this.bodySnippet = args.bodySnippet;
  }
}

export class GitHubNotFoundError extends GitHubHttpError {
  constructor(args: { status: number; method: string; url: string; bodySnippet: string; message: string }) {
    super({ ...args, code: 'NOT_FOUND' });
    this.name = 'GitHubNotFoundError';
  }
}

export class GitHubRateLimitError extends GitHubHttpError {
  /** ISO timestamp from x-ratelimit-reset, when GitHub supplied one. */
  readonly resetAt: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(args: {
    status: number;
    method: string;
    url: string;
    bodySnippet: string;
    message: string;
    resetAt?: string | null;
    retryAfterSeconds?: number | null;
  }) {
    super({ ...args, code: 'RATE_LIMIT' });
    this.name = 'GitHubRateLimitError';
    this.resetAt = args.resetAt ?? null;
    this.retryAfterSeconds = args.retryAfterSeconds ?? null;
  }
}

export type MergeFailureReason =
  | 'CONFLICT'
  | 'MERGEABILITY_UNKNOWN'
  | 'NOT_MERGEABLE'
  | 'HEAD_CHANGED'
  | 'VALIDATION'
  | 'MERGE_REJECTED'
  | 'CONFIRMATION_FAILED';

export class GitHubMergeError extends GitHubError {
  readonly reason: MergeFailureReason;
  readonly attempts: number;
  readonly prNumber?: number;
  readonly status?: number;

  constructor(args: {
    reason: MergeFailureReason;
    message: string;
    attempts?: number;
    prNumber?: number;
    status?: number;
    cause?: unknown;
  }) {
    super('MERGE', args.message, { cause: args.cause });
    this.name = 'GitHubMergeError';
    this.reason = args.reason;
    this.attempts = args.attempts ?? 0;
    this.prNumber = args.prNumber;
    this.status = args.status;
  }
}

// ---------------------------------------------------------------------------
// Repo parsing
// ---------------------------------------------------------------------------

export interface RepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

export type RepoInput = string | RepoRef | undefined;

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/** Parses `owner/name` (accepts a trailing `.git`). Throws GitHubInputError. */
export function parseRepo(fullName: string): RepoRef {
  if (typeof fullName !== 'string') {
    throw new GitHubInputError(`repo must be "owner/name", got ${typeof fullName}`);
  }
  const trimmed = fullName.trim().replace(/\/+$/, '');
  if (trimmed.includes('://')) {
    throw new GitHubInputError(`repo must be "owner/name", not a URL: ${JSON.stringify(fullName)}`);
  }
  const parts = trimmed.split('/');
  if (parts.length !== 2) {
    throw new GitHubInputError(`repo must be "owner/name", got ${JSON.stringify(fullName)}`);
  }
  const owner = (parts[0] ?? '').trim();
  const repo = (parts[1] ?? '').trim().replace(/\.git$/i, '');
  if (!OWNER_PATTERN.test(owner)) {
    throw new GitHubInputError(`invalid GitHub owner in ${JSON.stringify(fullName)}`);
  }
  if (!REPO_PATTERN.test(repo) || repo === '.' || repo === '..') {
    throw new GitHubInputError(`invalid GitHub repository name in ${JSON.stringify(fullName)}`);
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

function encodeSegment(value: string): string {
  return encodeURIComponent(value);
}

/** Encodes a branch/ref path while keeping `/` separators literal. */
function encodeRef(ref: string): string {
  return ref
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

function encodePath(path: string): string {
  return path
    .replace(/^\/+/, '')
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export interface PullRequest {
  number: number;
  state: string;
  merged: boolean;
  mergeable: boolean | null;
  mergeableState: string | null;
  draft: boolean;
  title: string;
  htmlUrl: string;
  headRef: string;
  headSha: string;
  baseRef: string;
  mergeCommitSha: string | null;
  mergedAt: string | null;
  labels: string[];
  author: string | null;
  updatedAt: string | null;
}

export interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  appSlug: string | null;
  appName: string | null;
  htmlUrl: string | null;
  startedAt: string | null;
  completedAt: string | null;
  outputTitle: string | null;
  outputSummary: string | null;
  headSha: string | null;
}

export interface CheckRunList {
  totalCount: number;
  checkRuns: CheckRun[];
}

export type CombinedStatusState = 'success' | 'pending' | 'failure' | 'error' | string;

export interface CommitStatus {
  context: string;
  state: CombinedStatusState;
  description: string | null;
  targetUrl: string | null;
}

export interface CombinedStatus {
  state: CombinedStatusState;
  totalCount: number;
  statuses: CommitStatus[];
}

export interface MergeResult {
  merged: true;
  /** True when the PR was already merged before this call (or on 405 re-read). */
  alreadyMerged: boolean;
  /** Merge commit SHA, when GitHub reported one. */
  sha: string | null;
  pr: PullRequest;
  /** Number of PUT /merge attempts made (0 when already merged). */
  attempts: number;
  message?: string;
}

export interface CreateRefResult {
  /** Full ref, e.g. refs/heads/proofwright/unit-12. */
  ref: string;
  branch: string;
  sha: string;
  /** False when the ref already existed (422 + successful re-read). */
  created: boolean;
}

export interface RepoFile {
  path: string;
  sha: string;
  size: number;
  content: string;
}

export interface PRComment {
  id: number;
  htmlUrl: string;
  body: string;
  createdAt: string;
}

export interface CreatePRResult {
  pr: PullRequest;
  created: boolean;
}

export interface GitHubClientOptions {
  token?: string;
  /** Default repo (`owner/name` or RepoRef). Falls back to GITHUB_REPO. */
  repo?: RepoInput;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retry?: RetryOverrides;
  timeoutMs?: number;
  pollIntervalMs?: number;
  maxMergePolls?: number;
  mergeAttempts?: number;
}

export interface GitHubClient {
  readonly baseUrl: string;
  readonly repo: RepoRef | null;

  parseRepo(fullName: string): RepoRef;

  getPR(params: { repo?: RepoInput; pullNumber: number }): Promise<PullRequest>;
  listPRChecks(params: { repo?: RepoInput; ref: string; perPage?: number; maxPages?: number }): Promise<CheckRunList>;
  getCombinedStatus(params: { repo?: RepoInput; ref: string }): Promise<CombinedStatus>;
  getSonarQubeCheckRun(params: { repo?: RepoInput; ref: string }): Promise<CheckRun | null>;
  findSonarQubeCheck(checks: readonly CheckRun[]): CheckRun | null;
  findSonarQubeStatus(statuses: readonly CommitStatus[]): CommitStatus | null;

  mergePR(params: {
    repo?: RepoInput;
    pullNumber: number;
    /** Pin the merge to the gated head SHA. Defaults to the polled PR head. */
    sha?: string;
    commitTitle?: string;
    commitMessage?: string;
    pollIntervalMs?: number;
    maxPolls?: number;
    mergeAttempts?: number;
  }): Promise<MergeResult>;

  addLabels(params: { repo?: RepoInput; issueNumber: number; labels: string[] }): Promise<string[]>;
  createPRComment(params: { repo?: RepoInput; issueNumber: number; body: string }): Promise<PRComment>;
  createBranchRef(params: { repo?: RepoInput; branch: string; sha: string }): Promise<CreateRefResult>;
  getFile(params: { repo?: RepoInput; path: string; ref?: string }): Promise<RepoFile>;
  createPR(params: {
    repo?: RepoInput;
    head: string;
    base: string;
    title: string;
    body?: string;
    draft?: boolean;
  }): Promise<CreatePRResult>;
}

// ---------------------------------------------------------------------------
// Parsing / mapping helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new GitHubParseError(`${what} is not an object`);
  return value;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 300 ? `${flat.slice(0, 300)}…` : flat;
}

export function isSonarQubeCheck(check: Pick<CheckRun, 'name' | 'appSlug' | 'appName'>): boolean {
  return (
    SONAR_CHECK_NAME_PATTERN.test(check.name ?? '') ||
    (typeof check.appSlug === 'string' && SONAR_CHECK_NAME_PATTERN.test(check.appSlug)) ||
    (typeof check.appName === 'string' && SONAR_CHECK_NAME_PATTERN.test(check.appName))
  );
}

/** Picks the newest Sonar check run (highest id) from a list. Null when none. */
export function findSonarQubeCheck(checks: readonly CheckRun[]): CheckRun | null {
  const matches = checks.filter((c) => isSonarQubeCheck(c));
  if (matches.length === 0) return null;
  return [...matches].sort((a, b) => b.id - a.id)[0] ?? null;
}

/** Picks the newest Sonar commit status by context. Null when none. */
export function findSonarQubeStatus(statuses: readonly CommitStatus[]): CommitStatus | null {
  const matches = statuses.filter((s) => SONAR_CHECK_NAME_PATTERN.test(s.context ?? ''));
  return matches[0] ?? null;
}

function parsePullRequest(raw: unknown): PullRequest {
  const data = asRecord(raw, 'pull request');
  const number = asNumber(data.number);
  if (number === undefined) throw new GitHubParseError('pull request is missing number');
  const head = asRecord(data.head, 'pull request head');
  const headRef = asString(head.ref);
  const headSha = asString(head.sha);
  if (!headRef || !headSha) throw new GitHubParseError('pull request head is missing ref/sha');
  const base = isRecord(data.base) ? data.base : {};
  const labelsRaw = Array.isArray(data.labels) ? data.labels : [];
  const labels = labelsRaw
    .map((l) => (typeof l === 'string' ? l : isRecord(l) ? asString(l.name) : undefined))
    .filter((l): l is string => typeof l === 'string');

  return {
    number,
    state: asString(data.state) ?? 'unknown',
    merged: data.merged === true,
    mergeable: data.mergeable === undefined || data.mergeable === null ? null : Boolean(data.mergeable),
    mergeableState: asString(data.mergeable_state) ?? null,
    draft: data.draft === true,
    title: asString(data.title) ?? '',
    htmlUrl: asString(data.html_url) ?? '',
    headRef,
    headSha,
    baseRef: asString(base.ref) ?? '',
    mergeCommitSha: asString(data.merge_commit_sha) ?? null,
    mergedAt: asString(data.merged_at) ?? null,
    labels,
    author: isRecord(data.user) ? (asString(data.user.login) ?? null) : null,
    updatedAt: asString(data.updated_at) ?? null,
  };
}

function parseCheckRun(raw: unknown): CheckRun {
  const data = asRecord(raw, 'check run');
  const id = asNumber(data.id);
  const name = asString(data.name);
  if (id === undefined || name === undefined) throw new GitHubParseError('check run is missing id/name');
  const app = isRecord(data.app) ? data.app : {};
  const output = isRecord(data.output) ? data.output : {};
  return {
    id,
    name,
    status: asString(data.status) ?? 'unknown',
    conclusion: asString(data.conclusion) ?? null,
    appSlug: asString(app.slug) ?? null,
    appName: asString(app.name) ?? null,
    htmlUrl: asString(data.html_url) ?? null,
    startedAt: asString(data.started_at) ?? null,
    completedAt: asString(data.completed_at) ?? null,
    outputTitle: asString(output.title) ?? null,
    outputSummary: asString(output.summary) ?? null,
    headSha: asString(data.head_sha) ?? null,
  };
}

function parseCheckRunList(raw: unknown): CheckRunList {
  const data = asRecord(raw, 'check-runs response');
  if (!Array.isArray(data.check_runs)) throw new GitHubParseError('check-runs response is missing check_runs');
  const checkRuns = data.check_runs.map((c) => parseCheckRun(c));
  const totalCount = asNumber(data.total_count) ?? checkRuns.length;
  return { totalCount, checkRuns };
}

function parseCommitStatus(raw: unknown): CommitStatus {
  const data = asRecord(raw, 'commit status');
  const context = asString(data.context);
  if (!context) throw new GitHubParseError('commit status is missing context');
  return {
    context,
    state: asString(data.state) ?? 'unknown',
    description: asString(data.description) ?? null,
    targetUrl: asString(data.target_url) ?? null,
  };
}

function parseCombinedStatus(raw: unknown): CombinedStatus {
  const data = asRecord(raw, 'combined status response');
  const statusesRaw = Array.isArray(data.statuses) ? data.statuses : [];
  const statuses = statusesRaw.map((s) => parseCommitStatus(s));
  return {
    state: asString(data.state) ?? 'unknown',
    totalCount: asNumber(data.total_count) ?? statuses.length,
    statuses,
  };
}

function parseComment(raw: unknown): PRComment {
  const data = asRecord(raw, 'comment');
  const id = asNumber(data.id);
  if (id === undefined) throw new GitHubParseError('comment is missing id');
  return {
    id,
    htmlUrl: asString(data.html_url) ?? '',
    body: asString(data.body) ?? '',
    createdAt: asString(data.created_at) ?? '',
  };
}

function parseRepoFile(raw: unknown, fallbackPath: string): RepoFile {
  if (Array.isArray(raw)) {
    throw new GitHubParseError(`path ${JSON.stringify(fallbackPath)} is a directory, not a file`);
  }
  const data = asRecord(raw, 'contents response');
  if (data.type === 'dir') {
    throw new GitHubParseError(`path ${JSON.stringify(fallbackPath)} is a directory, not a file`);
  }
  const content = asString(data.content);
  const encoding = asString(data.encoding);
  if (content === undefined || encoding !== 'base64') {
    throw new GitHubParseError(
      `file ${JSON.stringify(fallbackPath)} has no base64 content (too large for the contents API?)`,
    );
  }
  const bytes = Buffer.from(content, 'base64');
  return {
    path: asString(data.path) ?? fallbackPath,
    sha: asString(data.sha) ?? '',
    size: asNumber(data.size) ?? bytes.byteLength,
    content: bytes.toString('utf8'),
  };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

interface RawResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  text: string;
  data: unknown;
}

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  /** false disables transport retries (non-idempotent POSTs). */
  retryable?: boolean;
}

function buildUrl(baseUrl: string, path: string, query?: Record<string, string | number | undefined>): string {
  const url = new URL(`${baseUrl}${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function normalizeBranch(branch: string): string {
  if (typeof branch !== 'string') throw new GitHubInputError('branch must be a string');
  let value = branch.trim();
  if (value.startsWith('refs/heads/')) value = value.slice('refs/heads/'.length);
  value = value.replace(/^\/+|\/+$/g, '');
  if (value === '') throw new GitHubInputError('branch must not be empty');
  if (/\s/.test(value) || value.includes('..') || value.includes('//')) {
    throw new GitHubInputError(`invalid branch name: ${JSON.stringify(branch)}`);
  }
  return value;
}

function requirePullNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new GitHubInputError(`pullNumber must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return value;
}

function requireNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new GitHubInputError(`${name} must be a non-empty string`);
  }
  return value;
}

export function createGitHubClient(options: GitHubClientOptions = {}): GitHubClient {
  const token = (options.token ?? process.env.GITHUB_TOKEN ?? '').trim();
  if (!token) {
    throw new GitHubConfigError('GITHUB_TOKEN is not set (pass options.token or export GITHUB_TOKEN)');
  }

  const rawBase = (options.baseUrl ?? GITHUB_API_BASE).trim();
  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBase);
  } catch {
    throw new GitHubConfigError(`invalid GitHub API base URL: ${JSON.stringify(rawBase)}`);
  }
  if (parsedBase.protocol !== 'https:' && parsedBase.protocol !== 'http:') {
    throw new GitHubConfigError(`GitHub API base URL must be http(s): ${JSON.stringify(rawBase)}`);
  }
  const baseUrl = rawBase.replace(/\/+$/, '');

  let defaultRepo: RepoRef | null = null;
  const repoSetting = options.repo ?? process.env.GITHUB_REPO;
  if (repoSetting !== undefined && repoSetting !== null && `${repoSetting}`.trim() !== '') {
    try {
      defaultRepo =
        typeof repoSetting === 'string'
          ? parseRepo(repoSetting)
          : parseRepo(`${(repoSetting as RepoRef).owner}/${(repoSetting as RepoRef).repo}`);
    } catch (err) {
      throw new GitHubConfigError(
        `GITHUB_REPO is invalid (${err instanceof Error ? err.message : String(err)}); expected "owner/name"`,
      );
    }
  }

  function resolveRepo(input?: RepoInput): RepoRef {
    if (input === undefined || input === null) {
      if (!defaultRepo) {
        throw new GitHubConfigError('GITHUB_REPO is not set and no repo was passed');
      }
      return defaultRepo;
    }
    if (typeof input === 'string') return parseRepo(input);
    if (isRecord(input)) {
      const owner = asString(input.owner);
      const repo = asString(input.repo);
      if (owner && repo) return parseRepo(`${owner}/${repo}`);
    }
    throw new GitHubInputError('repo must be "owner/name" or {owner, repo}');
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': USER_AGENT,
  };

  const fetchImpl: typeof fetch =
    options.fetchImpl ??
    ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      if (typeof globalThis.fetch !== 'function') {
        throw new GitHubNetworkError('global fetch is not available in this runtime');
      }
      return globalThis.fetch(input, init);
    });
  const deps: HttpDeps = { fetchImpl, sleep: options.sleep ?? defaultSleep };
  const retry: RetryOverrides = { ...DEFAULT_RETRY, ...(options.retry ?? {}) };
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxMergePolls = options.maxMergePolls ?? DEFAULT_MAX_MERGE_POLLS;
  const mergeAttempts = options.mergeAttempts ?? DEFAULT_MERGE_ATTEMPTS;

  function buildHttpError(method: string, res: RawResponse, hint = ''): GitHubHttpError {
    const bodySnippet = snippet(res.text);
    const message = `GitHub ${method} ${res.url} failed: HTTP ${res.status}${hint}${
      bodySnippet ? ` — ${bodySnippet}` : ''
    }`;
    const remaining = res.headers.get('x-ratelimit-remaining');
    const isRateLimit =
      res.status === 429 || (res.status === 403 && (remaining === '0' || /rate limit/i.test(res.text)));
    if (isRateLimit) {
      const resetEpoch = Number(res.headers.get('x-ratelimit-reset') ?? '');
      const resetAt = Number.isFinite(resetEpoch) && resetEpoch > 0 ? new Date(resetEpoch * 1000).toISOString() : null;
      const retryAfter = retryAfterMs(res.headers);
      return new GitHubRateLimitError({
        status: res.status,
        method,
        url: res.url,
        bodySnippet,
        message: `${message} — rate limited${resetAt ? `; resets ${resetAt}` : ''}`,
        resetAt,
        retryAfterSeconds: retryAfter === null ? null : Math.ceil(retryAfter / 1000),
      });
    }
    if (res.status === 404) {
      return new GitHubNotFoundError({ status: 404, method, url: res.url, bodySnippet, message });
    }
    return new GitHubHttpError({ status: res.status, method, url: res.url, bodySnippet, message });
  }

  async function send(method: string, path: string, opts: RequestOptions = {}): Promise<RawResponse> {
    const url = buildUrl(baseUrl, path, opts.query);
    const requestHeaders: Record<string, string> = { ...headers };
    let body: string | undefined;
    if (opts.body !== undefined) {
      body = JSON.stringify(opts.body);
      requestHeaders['Content-Type'] = 'application/json';
    }
    let res: HttpResponse;
    try {
      res = await httpRequest(
        { url, method, headers: requestHeaders, body, timeoutMs, retry, retryable: opts.retryable !== false },
        deps,
      );
    } catch (err) {
      if (err instanceof TransportError) {
        if (err.kind === 'timeout') {
          throw new GitHubTimeoutError(`GitHub ${method} ${url} timed out after ${timeoutMs} ms`, { cause: err });
        }
        throw new GitHubNetworkError(`GitHub ${method} ${url} failed: ${err.message}`, { cause: err });
      }
      throw err;
    }
    let data: unknown = null;
    if (res.text.trim() !== '') {
      try {
        data = JSON.parse(res.text) as unknown;
      } catch {
        data = null;
      }
    }
    return { status: res.status, ok: res.ok, url, headers: res.headers, text: res.text, data };
  }

  async function request<T>(
    method: string,
    path: string,
    opts: RequestOptions,
    parse: (data: unknown, meta: { url: string; method: string }) => T,
    hint = '',
  ): Promise<T> {
    const res = await send(method, path, opts);
    if (!res.ok) throw buildHttpError(method, res, hint);
    if (res.data === null && res.text.trim() !== '') {
      throw new GitHubParseError(`GitHub ${method} ${res.url} returned invalid JSON`, res.url);
    }
    return parse(res.data, { url: res.url, method });
  }

  const repoPath = (target: RepoRef): string => `/repos/${encodeSegment(target.owner)}/${encodeSegment(target.repo)}`;

  async function getPR(params: { repo?: RepoInput; pullNumber: number }): Promise<PullRequest> {
    const target = resolveRepo(params.repo);
    const pullNumber = requirePullNumber(params.pullNumber);
    const res = await send('GET', `${repoPath(target)}/pulls/${pullNumber}`);
    if (!res.ok) throw buildHttpError('GET', res, res.status === 404 ? ' — PR not found' : '');
    return parsePullRequest(res.data);
  }

  async function listPRChecks(params: {
    repo?: RepoInput;
    ref: string;
    perPage?: number;
    maxPages?: number;
  }): Promise<CheckRunList> {
    const target = resolveRepo(params.repo);
    const ref = requireNonEmptyString(params.ref, 'ref').trim();
    const perPage = Math.min(100, Math.max(1, Math.floor(params.perPage ?? 100)));
    const maxPages = Math.max(1, Math.floor(params.maxPages ?? 5));
    const path = `${repoPath(target)}/commits/${encodeRef(ref)}/check-runs`;

    let totalCount = 0;
    const all: CheckRun[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const res = await send('GET', path, { query: { per_page: perPage, page } });
      if (!res.ok) throw buildHttpError('GET', res);
      const parsed = parseCheckRunList(res.data);
      totalCount = Math.max(totalCount, parsed.totalCount);
      all.push(...parsed.checkRuns);
      if (parsed.checkRuns.length === 0 || all.length >= parsed.totalCount) break;
    }
    return { totalCount: Math.max(totalCount, all.length), checkRuns: all };
  }

  async function getCombinedStatus(params: { repo?: RepoInput; ref: string }): Promise<CombinedStatus> {
    const target = resolveRepo(params.repo);
    const ref = requireNonEmptyString(params.ref, 'ref').trim();
    return request('GET', `${repoPath(target)}/commits/${encodeRef(ref)}/status`, {}, parseCombinedStatus);
  }

  async function getSonarQubeCheckRun(params: { repo?: RepoInput; ref: string }): Promise<CheckRun | null> {
    const list = await listPRChecks(params);
    return findSonarQubeCheck(list.checkRuns);
  }

  async function mergePR(params: {
    repo?: RepoInput;
    pullNumber: number;
    sha?: string;
    commitTitle?: string;
    commitMessage?: string;
    pollIntervalMs?: number;
    maxPolls?: number;
    mergeAttempts?: number;
  }): Promise<MergeResult> {
    const target = resolveRepo(params.repo);
    const pullNumber = requirePullNumber(params.pullNumber);
    const pollMs = Math.max(0, params.pollIntervalMs ?? pollIntervalMs);
    const pollLimit = Math.max(0, Math.floor(params.maxPolls ?? maxMergePolls));
    const attemptLimit = Math.max(1, Math.floor(params.mergeAttempts ?? mergeAttempts));
    const mergePath = `${repoPath(target)}/pulls/${pullNumber}/merge`;
    const prPath = `${repoPath(target)}/pulls/${pullNumber}`;

    let pr = await getPR({ repo: target, pullNumber });
    if (pr.merged) {
      return {
        merged: true,
        alreadyMerged: true,
        sha: pr.mergeCommitSha,
        pr,
        attempts: 0,
        message: 'pull request was already merged',
      };
    }

    // GitHub computes `mergeable` asynchronously; poll while it is unknown.
    for (let i = 0; pr.mergeable === null && i < pollLimit; i += 1) {
      await deps.sleep(pollMs);
      pr = await getPR({ repo: target, pullNumber });
      if (pr.merged) {
        return {
          merged: true,
          alreadyMerged: true,
          sha: pr.mergeCommitSha,
          pr,
          attempts: 0,
          message: 'pull request was already merged',
        };
      }
    }
    if (pr.mergeable === false) {
      throw new GitHubMergeError({
        reason: 'CONFLICT',
        prNumber: pullNumber,
        message: `PR #${pullNumber} is not mergeable (mergeable=false, state=${pr.mergeableState ?? 'unknown'})`,
      });
    }
    if (pr.mergeable === null) {
      throw new GitHubMergeError({
        reason: 'MERGEABILITY_UNKNOWN',
        prNumber: pullNumber,
        message: `PR #${pullNumber} mergeability was still unknown after ${pollLimit} polls`,
      });
    }

    let attempts = 0;
    let lastNotMergeable: GitHubMergeError | null = null;

    for (let i = 0; i < attemptLimit; i += 1) {
      attempts = i + 1;
      const body: Record<string, unknown> = {
        merge_method: 'squash',
        sha: params.sha ?? pr.headSha,
      };
      if (params.commitTitle !== undefined) body.commit_title = params.commitTitle;
      if (params.commitMessage !== undefined) body.commit_message = params.commitMessage;

      const res = await send('PUT', mergePath, { body, retryable: true });

      if (res.ok) {
        const data = isRecord(res.data) ? res.data : {};
        if (data.merged === false) {
          throw new GitHubMergeError({
            reason: 'MERGE_REJECTED',
            prNumber: pullNumber,
            attempts,
            status: res.status,
            message: `PR #${pullNumber} merge returned 2xx but merged=false: ${snippet(res.text)}`,
          });
        }
        // Verify by re-reading the PR — a 200 is not proof the merge landed.
        const confirm = await getPR({ repo: target, pullNumber });
        if (!confirm.merged) {
          throw new GitHubMergeError({
            reason: 'CONFIRMATION_FAILED',
            prNumber: pullNumber,
            attempts,
            status: res.status,
            message: `PR #${pullNumber} merge returned HTTP ${res.status} but a re-read shows merged=false`,
          });
        }
        return {
          merged: true,
          alreadyMerged: false,
          sha: confirm.mergeCommitSha ?? asString(data.sha) ?? null,
          pr: confirm,
          attempts,
          message: asString(data.message),
        };
      }

      if (res.status === 405 || res.status === 409 || res.status === 422) {
        // Re-read the PR: a 405 most often means "already merged" (idempotent success).
        const after = await getPR({ repo: target, pullNumber });
        if (after.merged) {
          return {
            merged: true,
            alreadyMerged: true,
            sha: after.mergeCommitSha,
            pr: after,
            attempts,
            message: 'pull request was already merged (405 re-read)',
          };
        }
        pr = after;
        const detail = snippet(res.text);
        if (res.status === 409) {
          throw new GitHubMergeError({
            reason: 'HEAD_CHANGED',
            prNumber: pullNumber,
            attempts,
            status: res.status,
            message: `PR #${pullNumber} head changed before merge (HTTP 409): ${detail}`,
          });
        }
        if (res.status === 422) {
          throw new GitHubMergeError({
            reason: 'VALIDATION',
            prNumber: pullNumber,
            attempts,
            status: res.status,
            message: `PR #${pullNumber} merge was rejected as invalid (HTTP 422): ${detail}`,
          });
        }
        if (after.mergeable === false) {
          throw new GitHubMergeError({
            reason: 'CONFLICT',
            prNumber: pullNumber,
            attempts,
            status: 405,
            message: `PR #${pullNumber} is not mergeable after HTTP 405: ${detail}`,
          });
        }
        lastNotMergeable = new GitHubMergeError({
          reason: 'NOT_MERGEABLE',
          prNumber: pullNumber,
          attempts,
          status: 405,
          message: `PR #${pullNumber} merge returned HTTP 405 (not merged): ${detail}`,
        });
        if (i < attemptLimit - 1) {
          await deps.sleep(pollMs);
          const refreshed = await getPR({ repo: target, pullNumber });
          if (refreshed.merged) {
            return {
              merged: true,
              alreadyMerged: true,
              sha: refreshed.mergeCommitSha,
              pr: refreshed,
              attempts,
              message: 'pull request was already merged (405 re-read)',
            };
          }
          pr = refreshed;
          if (pr.mergeable === false) {
            throw new GitHubMergeError({
              reason: 'CONFLICT',
              prNumber: pullNumber,
              attempts,
              status: 405,
              message: `PR #${pullNumber} is not mergeable (conflict after 405 retry)`,
            });
          }
        }
        continue;
      }

      throw buildHttpError('PUT', res, ' — merge request failed');
    }

    throw (
      lastNotMergeable ??
      new GitHubMergeError({
        reason: 'NOT_MERGEABLE',
        prNumber: pullNumber,
        attempts,
        message: `PR #${pullNumber} was not mergeable after ${attemptLimit} PUT attempts`,
      })
    );
  }

  async function addLabels(params: {
    repo?: RepoInput;
    issueNumber: number;
    labels: string[];
  }): Promise<string[]> {
    const target = resolveRepo(params.repo);
    const issueNumber = requirePullNumber(params.issueNumber);
    if (!Array.isArray(params.labels) || params.labels.length === 0) {
      throw new GitHubInputError('labels must be a non-empty array of strings');
    }
    const labels = params.labels.map((label) => requireNonEmptyString(label, 'label').trim());
    const res = await send('POST', `${repoPath(target)}/issues/${issueNumber}/labels`, {
      body: { labels },
      retryable: true, // adding a label twice is a no-op
    });
    if (!res.ok) throw buildHttpError('POST', res, res.status === 404 ? ' — issue/PR not found' : '');
    if (!Array.isArray(res.data)) {
      throw new GitHubParseError('labels response is not an array', res.url);
    }
    return res.data
      .map((l) => (isRecord(l) ? asString(l.name) : typeof l === 'string' ? l : undefined))
      .filter((l): l is string => typeof l === 'string');
  }

  async function createPRComment(params: {
    repo?: RepoInput;
    issueNumber: number;
    body: string;
  }): Promise<PRComment> {
    const target = resolveRepo(params.repo);
    const issueNumber = requirePullNumber(params.issueNumber);
    const body = requireNonEmptyString(params.body, 'body');
    const res = await send('POST', `${repoPath(target)}/issues/${issueNumber}/comments`, {
      body: { body },
      retryable: false, // never double-post a comment on a transient 5xx
    });
    if (!res.ok) throw buildHttpError('POST', res, res.status === 404 ? ' — issue/PR not found' : '');
    return parseComment(res.data);
  }

  async function createBranchRef(params: {
    repo?: RepoInput;
    branch: string;
    sha: string;
  }): Promise<CreateRefResult> {
    const target = resolveRepo(params.repo);
    const branch = normalizeBranch(params.branch);
    const sha = requireNonEmptyString(params.sha, 'sha').trim();
    if (!/^[0-9a-f]{40}$/i.test(sha) && !/^[0-9a-f]{64}$/i.test(sha)) {
      throw new GitHubInputError(`sha must be a 40- or 64-character hex commit SHA, got ${JSON.stringify(sha)}`);
    }
    const res = await send('POST', `${repoPath(target)}/git/refs`, {
      body: { ref: `refs/heads/${branch}`, sha },
      retryable: true,
    });
    if (res.ok) {
      const data = isRecord(res.data) ? res.data : {};
      const ref = asString(data.ref) ?? `refs/heads/${branch}`;
      const object = isRecord(data.object) ? data.object : {};
      return { ref, branch, sha: asString(object.sha) ?? sha, created: true };
    }
    if (res.status === 422 && /already exists/i.test(res.text)) {
      const existing = await send('GET', `${repoPath(target)}/git/ref/heads/${encodeRef(branch)}`);
      if (existing.ok) {
        const data = isRecord(existing.data) ? existing.data : {};
        const object = isRecord(data.object) ? data.object : {};
        return {
          ref: asString(data.ref) ?? `refs/heads/${branch}`,
          branch,
          sha: asString(object.sha) ?? sha,
          created: false,
        };
      }
    }
    throw buildHttpError('POST', res, res.status === 422 ? ' — ref may already exist' : '');
  }

  async function getFile(params: { repo?: RepoInput; path: string; ref?: string }): Promise<RepoFile> {
    const target = resolveRepo(params.repo);
    const filePath = requireNonEmptyString(params.path, 'path').replace(/^\/+/, '');
    if (filePath === '') throw new GitHubInputError('path must not be empty');
    const path = `${repoPath(target)}/contents/${encodePath(filePath)}`;
    const res = await send('GET', path, { query: { ref: params.ref?.trim() || undefined } });
    if (!res.ok) throw buildHttpError('GET', res, res.status === 404 ? ' — file/ref not found' : '');
    return parseRepoFile(res.data, filePath);
  }

  async function createPR(params: {
    repo?: RepoInput;
    head: string;
    base: string;
    title: string;
    body?: string;
    draft?: boolean;
  }): Promise<CreatePRResult> {
    const target = resolveRepo(params.repo);
    const head = requireNonEmptyString(params.head, 'head').trim();
    const base = requireNonEmptyString(params.base, 'base').trim();
    const title = requireNonEmptyString(params.title, 'title');
    const payload: Record<string, unknown> = { head, base, title };
    if (params.body !== undefined) payload.body = params.body;
    if (params.draft !== undefined) payload.draft = Boolean(params.draft);

    const res = await send('POST', `${repoPath(target)}/pulls`, { body: payload, retryable: false });
    if (res.ok) return { pr: parsePullRequest(res.data), created: true };

    if (res.status === 422 && /already exists/i.test(res.text)) {
      const headFilter = head.includes(':') ? head : `${target.owner}:${head}`;
      const lookup = await send('GET', `${repoPath(target)}/pulls`, {
        query: { state: 'open', head: headFilter, per_page: 1 },
      });
      if (lookup.ok && Array.isArray(lookup.data) && lookup.data.length > 0) {
        return { pr: parsePullRequest(lookup.data[0]), created: false };
      }
    }
    throw buildHttpError('POST', res, res.status === 422 ? ' — PR may already exist or branches are invalid' : '');
  }

  return {
    baseUrl,
    repo: defaultRepo,

    parseRepo,

    getPR,
    listPRChecks,
    getCombinedStatus,
    getSonarQubeCheckRun,
    findSonarQubeCheck,
    findSonarQubeStatus,
    mergePR,
    addLabels,
    createPRComment,
    createBranchRef,
    getFile,
    createPR,
  };
}
