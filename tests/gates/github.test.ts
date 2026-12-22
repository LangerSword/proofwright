import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  GitHubConfigError,
  GitHubHttpError,
  GitHubInputError,
  GitHubMergeError,
  GitHubNotFoundError,
  GitHubParseError,
  GitHubRateLimitError,
  createGitHubClient,
  findSonarQubeCheck,
  findSonarQubeStatus,
  parseRepo,
  type CheckRun,
  type GitHubClientOptions,
} from '../../src/gates/github.ts';
import { SHA, SHA2, jsonResponse, sleepRecorder, stubFetch, textResponse } from './helpers.ts';

const TOKEN = 'ghp_test_token';
const REPO = 'acme/widget';

function prBody(overrides: Record<string, unknown> = {}) {
  return {
    number: 12,
    state: 'open',
    merged: false,
    mergeable: true,
    mergeable_state: 'clean',
    draft: false,
    title: 'test(money): cover roundHalfUp',
    html_url: 'https://github.com/acme/widget/pull/12',
    head: { ref: 'proofwright/roundHalfUp', sha: SHA },
    base: { ref: 'main', sha: SHA2 },
    merge_commit_sha: null,
    merged_at: null,
    labels: [{ name: 'proofwright' }],
    user: { login: 'proofwright-bot' },
    updated_at: '2026-12-22T01:00:00Z',
    ...overrides,
  };
}

function mergedPrBody(overrides: Record<string, unknown> = {}) {
  return prBody({
    state: 'closed',
    merged: true,
    merge_commit_sha: SHA2,
    merged_at: '2026-12-22T01:02:00Z',
    ...overrides,
  });
}

function checkRunBody(overrides: Record<string, unknown> = {}) {
  return {
    id: 100,
    name: 'SonarCloud Code Analysis',
    status: 'completed',
    conclusion: 'success',
    app: { slug: 'sonarcloud', name: 'SonarCloud' },
    html_url: 'https://github.com/acme/widget/runs/100',
    started_at: '2026-12-22T01:00:00Z',
    completed_at: '2026-12-22T01:00:30Z',
    output: { title: 'Quality Gate passed', summary: '0 issues on new code' },
    head_sha: SHA,
    ...overrides,
  };
}

function makeClient(overrides: GitHubClientOptions = {}) {
  const sleep = sleepRecorder();
  const client = createGitHubClient({
    token: TOKEN,
    repo: REPO,
    sleep: sleep.sleep,
    retry: { retries: 2, baseDelayMs: 10, maxDelayMs: 5000 },
    pollIntervalMs: 5,
    maxMergePolls: 3,
    mergeAttempts: 3,
    ...overrides,
  });
  return { client, delays: sleep.delays };
}

describe('parseRepo', () => {
  it('parses owner/name and strips .git / trailing slash', () => {
    expect(parseRepo('acme/widget')).toEqual({ owner: 'acme', repo: 'widget', fullName: 'acme/widget' });
    expect(parseRepo('  acme/widget.git  ')).toEqual({ owner: 'acme', repo: 'widget', fullName: 'acme/widget' });
    expect(parseRepo('acme/widget/')).toEqual({ owner: 'acme', repo: 'widget', fullName: 'acme/widget' });
    expect(parseRepo('Acme-2/my.repo_name')).toEqual({ owner: 'Acme-2', repo: 'my.repo_name', fullName: 'Acme-2/my.repo_name' });
  });

  it('rejects malformed repo identifiers', () => {
    for (const bad of ['widget', 'acme/widget/extra', 'https://github.com/acme/widget', 'bad owner/widget', '', 'acme/', '/widget', 'acme/..', '-acme/widget']) {
      expect(() => parseRepo(bad), bad).toThrow(GitHubInputError);
    }
  });
});

describe('client config', () => {
  it('throws GitHubConfigError without a token', () => {
    expect(() => createGitHubClient({ token: '', repo: REPO })).toThrow(GitHubConfigError);
  });

  it('reads GITHUB_TOKEN and GITHUB_REPO from env', async () => {
    const prevToken = process.env.GITHUB_TOKEN;
    const prevRepo = process.env.GITHUB_REPO;
    process.env.GITHUB_TOKEN = 'env-gh-token';
    process.env.GITHUB_REPO = 'env-owner/env-repo';
    try {
      const client = createGitHubClient({ sleep: sleepRecorder().sleep });
      expect(client.repo?.fullName).toBe('env-owner/env-repo');
      const { calls } = stubFetch(() => jsonResponse(prBody()));
      await client.getPR({ pullNumber: 12 });
      expect(calls[0]?.url.pathname).toBe('/repos/env-owner/env-repo/pulls/12');
      expect(calls[0]?.headers.authorization).toBe('Bearer env-gh-token');
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
      if (prevRepo === undefined) delete process.env.GITHUB_REPO;
      else process.env.GITHUB_REPO = prevRepo;
    }
  });

  it('rejects an invalid GITHUB_REPO at creation', () => {
    expect(() => createGitHubClient({ token: 't', repo: 'not-a-repo' })).toThrow(GitHubConfigError);
  });

  it('requires a repo (option, env, or per-call) before calling fetch', async () => {
    const prevRepo = process.env.GITHUB_REPO;
    delete process.env.GITHUB_REPO;
    const { calls } = stubFetch(() => jsonResponse(prBody()));
    try {
      const client = createGitHubClient({ token: 't', sleep: sleepRecorder().sleep });
      await expect(client.getPR({ pullNumber: 12 })).rejects.toBeInstanceOf(GitHubConfigError);
      await client.getPR({ repo: REPO, pullNumber: 12 });
      expect(calls).toHaveLength(1);
    } finally {
      if (prevRepo !== undefined) process.env.GITHUB_REPO = prevRepo;
    }
  });
});

describe('getPR', () => {
  it('sends bearer auth + API version and maps snake_case fields', async () => {
    const { calls } = stubFetch(() => jsonResponse(prBody()));
    const { client } = makeClient();

    const pr = await client.getPR({ pullNumber: 12 });

    expect(pr).toMatchObject({
      number: 12,
      state: 'open',
      merged: false,
      mergeable: true,
      mergeableState: 'clean',
      draft: false,
      htmlUrl: 'https://github.com/acme/widget/pull/12',
      headRef: 'proofwright/roundHalfUp',
      headSha: SHA,
      baseRef: 'main',
      mergeCommitSha: null,
      labels: ['proofwright'],
      author: 'proofwright-bot',
    });

    const call = calls[0]!;
    expect(call.method).toBe('GET');
    expect(call.url.toString()).toBe('https://api.github.com/repos/acme/widget/pulls/12');
    expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(call.headers.accept).toBe('application/vnd.github+json');
    expect(call.headers['x-github-api-version']).toBe('2022-11-28');
    expect(call.headers['user-agent']).toContain('proofwright');
  });

  it('maps 404 to GitHubNotFoundError', async () => {
    stubFetch(() => jsonResponse({ message: 'Not Found' }, { status: 404 }));
    const { client } = makeClient();
    const err = await client.getPR({ pullNumber: 999 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubNotFoundError);
    expect((err as GitHubNotFoundError).code).toBe('NOT_FOUND');
    expect((err as GitHubNotFoundError).status).toBe(404);
  });

  it('maps a primary rate limit 403 to GitHubRateLimitError with resetAt', async () => {
    stubFetch(() =>
      jsonResponse(
        { message: 'API rate limit exceeded for installation.' },
        { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1766361600' } },
      ),
    );
    const { client } = makeClient();
    const err = await client.getPR({ pullNumber: 12 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubRateLimitError);
    expect((err as GitHubRateLimitError).code).toBe('RATE_LIMIT');
    expect((err as GitHubRateLimitError).resetAt).toBe('2025-12-22T00:00:00.000Z');
    expect((err as GitHubRateLimitError).message).toContain('rate limited');
  });

  it('retries a 502 on GET and then succeeds', async () => {
    let count = 0;
    stubFetch(() => {
      count += 1;
      if (count === 1) return textResponse('bad gateway', { status: 502 });
      return jsonResponse(prBody());
    });
    const { client, delays } = makeClient();
    const pr = await client.getPR({ pullNumber: 12 });
    expect(pr.number).toBe(12);
    expect(count).toBe(2);
    expect(delays).toEqual([10]);
  });

  it('throws GitHubParseError when the payload has no head ref/sha', async () => {
    stubFetch(() => jsonResponse(prBody({ head: {} })));
    const { client } = makeClient();
    await expect(client.getPR({ pullNumber: 12 })).rejects.toBeInstanceOf(GitHubParseError);
  });

  it('rejects a non-positive pull number before calling fetch', async () => {
    const { calls } = stubFetch(() => jsonResponse(prBody()));
    const { client } = makeClient();
    await expect(client.getPR({ pullNumber: 0 })).rejects.toBeInstanceOf(GitHubInputError);
    expect(calls).toHaveLength(0);
  });
});

describe('checks and statuses', () => {
  it('lists check runs for a commit ref and finds the Sonar check by name', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({
        total_count: 2,
        check_runs: [checkRunBody({ id: 99, name: 'lint', conclusion: 'success', app: { slug: 'github-actions' } }), checkRunBody()],
      }),
    );
    const { client } = makeClient();

    const list = await client.listPRChecks({ ref: SHA });

    expect(list.totalCount).toBe(2);
    expect(list.checkRuns.map((c) => c.name)).toEqual(['lint', 'SonarCloud Code Analysis']);
    expect(calls[0]?.url.pathname).toBe(`/repos/acme/widget/commits/${SHA}/check-runs`);
    expect(calls[0]?.url.searchParams.get('per_page')).toBe('100');
    expect(calls[0]?.url.searchParams.get('page')).toBe('1');

    const sonar = client.findSonarQubeCheck(list.checkRuns);
    expect(sonar?.name).toBe('SonarCloud Code Analysis');
    expect(sonar?.conclusion).toBe('success');
    expect(sonar?.appSlug).toBe('sonarcloud');
  });

  it('walks check-run pages until total_count is covered', async () => {
    const { calls } = stubFetch((call) => {
      const page = Number(call.url.searchParams.get('page'));
      return jsonResponse({
        total_count: 2,
        check_runs: page === 1 ? [checkRunBody({ id: 1, name: 'build' })] : [checkRunBody({ id: 2 })],
      });
    });
    const { client } = makeClient();
    const list = await client.listPRChecks({ ref: 'proofwright/unit-12' });
    expect(list.checkRuns.map((c) => c.id)).toEqual([1, 2]);
    expect(calls.map((c) => c.url.searchParams.get('page'))).toEqual(['1', '2']);
    expect(calls[0]?.url.pathname).toContain('/commits/proofwright/unit-12/check-runs');
  });

  it('findSonarQubeCheck prefers the newest match and returns null when absent', () => {
    const older = { ...(checkRunBody({ id: 10 }) as unknown as CheckRun) };
    const newer = { ...(checkRunBody({ id: 20, name: 'SonarQube Code Analysis' }) as unknown as CheckRun) };
    const other = { ...(checkRunBody({ id: 30, name: 'build' }) as unknown as CheckRun) };
    expect(findSonarQubeCheck([older, other, newer])?.id).toBe(20);
    expect(findSonarQubeCheck([other])).toBeNull();
  });

  it('getSonarQubeCheckRun returns null when no Sonar check exists', async () => {
    stubFetch(() =>
      jsonResponse({
        total_count: 1,
        check_runs: [checkRunBody({ name: 'CodeQL', app: { slug: 'github-advanced-security', name: 'CodeQL' } })],
      }),
    );
    const { client } = makeClient();
    await expect(client.getSonarQubeCheckRun({ ref: SHA })).resolves.toBeNull();
  });

  it('reads the legacy combined status and finds a Sonar context', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({
        state: 'success',
        total_count: 2,
        statuses: [
          { context: 'ci/tests', state: 'success', description: 'ok', target_url: 'https://ci.example/1' },
          { context: 'SonarCloud Code Analysis', state: 'success', description: 'Quality Gate passed' },
        ],
      }),
    );
    const { client } = makeClient();
    const status = await client.getCombinedStatus({ ref: 'proofwright/unit-12' });
    expect(status.state).toBe('success');
    expect(status.statuses).toHaveLength(2);
    expect(calls[0]?.url.pathname).toBe('/repos/acme/widget/commits/proofwright/unit-12/status');
    expect(findSonarQubeStatus(status.statuses)?.context).toBe('SonarCloud Code Analysis');
    expect(findSonarQubeStatus([])).toBeNull();
  });
});

describe('mergePR', () => {
  it('squash-merges, pins the head SHA, and verifies by re-reading the PR', async () => {
    let gets = 0;
    const { calls } = stubFetch((call) => {
      if (call.method === 'GET' && call.url.pathname === '/repos/acme/widget/pulls/12') {
        gets += 1;
        return jsonResponse(gets === 1 ? prBody() : mergedPrBody());
      }
      if (call.method === 'PUT' && call.url.pathname === '/repos/acme/widget/pulls/12/merge') {
        return jsonResponse({ sha: SHA2, merged: true, message: 'Pull Request successfully merged' });
      }
      throw new Error(`unexpected ${call.method} ${call.url.pathname}`);
    });
    const { client, delays } = makeClient();

    const result = await client.mergePR({
      pullNumber: 12,
      commitTitle: 'test(money): cover roundHalfUp (#12)',
      commitMessage: 'Proofwright unit roundHalfUp',
    });

    expect(result.merged).toBe(true);
    expect(result.alreadyMerged).toBe(false);
    expect(result.sha).toBe(SHA2);
    expect(result.attempts).toBe(1);
    expect(result.pr.merged).toBe(true);
    expect(delays).toEqual([]);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(calls[1]?.body).toEqual({
      merge_method: 'squash',
      sha: SHA,
      commit_title: 'test(money): cover roundHalfUp (#12)',
      commit_message: 'Proofwright unit roundHalfUp',
    });
  });

  it('polls while mergeable is null, then merges', async () => {
    let gets = 0;
    stubFetch((call) => {
      if (call.method === 'GET' && call.url.pathname.endsWith('/pulls/12')) {
        gets += 1;
        return jsonResponse(gets === 1 ? prBody({ mergeable: null }) : gets === 2 ? prBody() : mergedPrBody());
      }
      if (call.method === 'PUT') return jsonResponse({ sha: SHA2, merged: true });
      throw new Error(`unexpected ${call.method} ${call.url.pathname}`);
    });
    const { client, delays } = makeClient();

    const result = await client.mergePR({ pullNumber: 12 });

    expect(result.merged).toBe(true);
    expect(gets).toBe(3);
    expect(delays).toEqual([5]);
  });

  it('returns alreadyMerged without PUT when the PR is already merged', async () => {
    const { calls } = stubFetch(() => jsonResponse(mergedPrBody()));
    const { client } = makeClient();

    const result = await client.mergePR({ pullNumber: 12 });

    expect(result).toMatchObject({ merged: true, alreadyMerged: true, sha: SHA2, attempts: 0 });
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('treats a 405 as success when a re-read shows the PR already merged', async () => {
    let gets = 0;
    const { calls } = stubFetch((call) => {
      if (call.method === 'GET' && call.url.pathname.endsWith('/pulls/12')) {
        gets += 1;
        return jsonResponse(gets === 1 ? prBody() : mergedPrBody());
      }
      if (call.method === 'PUT' && call.url.pathname.endsWith('/pulls/12/merge')) {
        return jsonResponse({ message: 'Pull Request is not mergeable' }, { status: 405 });
      }
      throw new Error(`unexpected ${call.method} ${call.url.pathname}`);
    });
    const { client } = makeClient();

    const result = await client.mergePR({ pullNumber: 12 });

    expect(result).toMatchObject({ merged: true, alreadyMerged: true, sha: SHA2, attempts: 1 });
    expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
  });

  it('retries a 405 while the PR is not merged and throws NOT_MERGEABLE after the attempt cap', async () => {
    let puts = 0;
    const { calls } = stubFetch((call) => {
      if (call.method === 'GET' && call.url.pathname.endsWith('/pulls/12')) return jsonResponse(prBody());
      if (call.method === 'PUT' && call.url.pathname.endsWith('/pulls/12/merge')) {
        puts += 1;
        return jsonResponse({ message: 'Pull Request is not mergeable' }, { status: 405 });
      }
      throw new Error(`unexpected ${call.method} ${call.url.pathname}`);
    });
    const { client, delays } = makeClient();

    const err = await client.mergePR({ pullNumber: 12, mergeAttempts: 2 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(GitHubMergeError);
    expect((err as GitHubMergeError).code).toBe('MERGE');
    expect((err as GitHubMergeError).reason).toBe('NOT_MERGEABLE');
    expect((err as GitHubMergeError).attempts).toBe(2);
    expect(puts).toBe(2);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2);
    expect(delays).toEqual([5]);
  });

  it('throws CONFLICT without calling PUT when mergeable is false', async () => {
    const { calls } = stubFetch(() => jsonResponse(prBody({ mergeable: false, mergeable_state: 'dirty' })));
    const { client } = makeClient();
    const err = await client.mergePR({ pullNumber: 12 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubMergeError);
    expect((err as GitHubMergeError).reason).toBe('CONFLICT');
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  });

  it('throws MERGEABILITY_UNKNOWN when mergeable stays null past maxPolls', async () => {
    const { calls } = stubFetch(() => jsonResponse(prBody({ mergeable: null })));
    const { client, delays } = makeClient();
    const err = await client.mergePR({ pullNumber: 12, maxPolls: 2 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubMergeError);
    expect((err as GitHubMergeError).reason).toBe('MERGEABILITY_UNKNOWN');
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(3);
    expect(delays).toEqual([5, 5]);
  });

  it('maps 409 to HEAD_CHANGED when the re-read is not merged', async () => {
    stubFetch((call) => {
      if (call.method === 'GET') return jsonResponse(prBody());
      if (call.method === 'PUT') return jsonResponse({ message: 'Head branch was modified' }, { status: 409 });
      throw new Error(`unexpected ${call.method}`);
    });
    const { client } = makeClient();
    const err = await client.mergePR({ pullNumber: 12 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubMergeError);
    expect((err as GitHubMergeError).reason).toBe('HEAD_CHANGED');
  });

  it('throws CONFIRMATION_FAILED when a 200 does not show up as merged on re-read', async () => {
    stubFetch((call) => {
      if (call.method === 'GET') return jsonResponse(prBody());
      if (call.method === 'PUT') return jsonResponse({ sha: SHA2, merged: true });
      throw new Error(`unexpected ${call.method}`);
    });
    const { client } = makeClient();
    const err = await client.mergePR({ pullNumber: 12 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubMergeError);
    expect((err as GitHubMergeError).reason).toBe('CONFIRMATION_FAILED');
  });

  it('lets the caller pin an explicit sha', async () => {
    let gets = 0;
    let putBody: unknown;
    stubFetch((call) => {
      if (call.method === 'GET') {
        gets += 1;
        return jsonResponse(gets === 1 ? prBody() : mergedPrBody());
      }
      if (call.method === 'PUT') {
        putBody = call.body;
        return jsonResponse({ sha: SHA2, merged: true });
      }
      throw new Error(`unexpected ${call.method}`);
    });
    const { client } = makeClient();
    await client.mergePR({ pullNumber: 12, sha: SHA2 });
    expect((putBody as { sha: string }).sha).toBe(SHA2);
  });
});

describe('labels and comments', () => {
  it('adds labels to the PR issue endpoint', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse([
        { name: 'proofwright', color: '1f883d' },
        { name: 'needs-human', color: 'd93f0b' },
      ]),
    );
    const { client } = makeClient();

    const labels = await client.addLabels({ issueNumber: 12, labels: ['proofwright', 'needs-human'] });

    expect(labels).toEqual(['proofwright', 'needs-human']);
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url.pathname).toBe('/repos/acme/widget/issues/12/labels');
    expect(call.body).toEqual({ labels: ['proofwright', 'needs-human'] });
    expect(call.headers['content-type']).toBe('application/json');
  });

  it('creates a PR comment', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({
        id: 9001,
        html_url: 'https://github.com/acme/widget/pull/12#issuecomment-9001',
        body: 'Proofwright: gate green, 3/3 mutants killed.',
        created_at: '2026-12-22T01:01:00Z',
      }),
    );
    const { client } = makeClient();

    const comment = await client.createPRComment({
      issueNumber: 12,
      body: 'Proofwright: gate green, 3/3 mutants killed.',
    });

    expect(comment).toEqual({
      id: 9001,
      htmlUrl: 'https://github.com/acme/widget/pull/12#issuecomment-9001',
      body: 'Proofwright: gate green, 3/3 mutants killed.',
      createdAt: '2026-12-22T01:01:00Z',
    });
    expect(calls[0]?.url.pathname).toBe('/repos/acme/widget/issues/12/comments');
    expect(calls[0]?.body).toEqual({ body: 'Proofwright: gate green, 3/3 mutants killed.' });
  });

  it('does not retry a failed comment POST (prevents duplicate comments)', async () => {
    const { calls } = stubFetch(() => textResponse('boom', { status: 500 }));
    const { client, delays } = makeClient();
    await expect(client.createPRComment({ issueNumber: 12, body: 'hi' })).rejects.toBeInstanceOf(GitHubHttpError);
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  it('rejects empty labels / empty comment bodies locally', async () => {
    const { calls } = stubFetch(() => jsonResponse({}));
    const { client } = makeClient();
    await expect(client.addLabels({ issueNumber: 12, labels: [] })).rejects.toBeInstanceOf(GitHubInputError);
    await expect(client.createPRComment({ issueNumber: 12, body: '   ' })).rejects.toBeInstanceOf(GitHubInputError);
    expect(calls).toHaveLength(0);
  });
});

describe('createBranchRef', () => {
  it('creates refs/heads/<branch> and returns created=true', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({ ref: 'refs/heads/proofwright/unit-12', object: { sha: SHA, type: 'commit' } }, { status: 201 }),
    );
    const { client } = makeClient();

    const result = await client.createBranchRef({ branch: 'refs/heads/proofwright/unit-12', sha: SHA });

    expect(result).toEqual({
      ref: 'refs/heads/proofwright/unit-12',
      branch: 'proofwright/unit-12',
      sha: SHA,
      created: true,
    });
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url.pathname).toBe('/repos/acme/widget/git/refs');
    expect(call.body).toEqual({ ref: 'refs/heads/proofwright/unit-12', sha: SHA });
  });

  it('treats 422 "already exists" as success by re-reading the ref', async () => {
    const { calls } = stubFetch((call) => {
      if (call.method === 'POST') {
        return jsonResponse({ message: 'Reference already exists' }, { status: 422 });
      }
      if (call.method === 'GET') {
        return jsonResponse({ ref: 'refs/heads/proofwright/unit-12', object: { sha: SHA2, type: 'commit' } });
      }
      throw new Error(`unexpected ${call.method}`);
    });
    const { client } = makeClient();

    const result = await client.createBranchRef({ branch: 'proofwright/unit-12', sha: SHA });

    expect(result).toMatchObject({ branch: 'proofwright/unit-12', sha: SHA2, created: false });
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(calls[1]?.url.pathname).toBe('/repos/acme/widget/git/ref/heads/proofwright/unit-12');
  });

  it('validates sha and branch locally', async () => {
    const { calls } = stubFetch(() => jsonResponse({}));
    const { client } = makeClient();
    await expect(client.createBranchRef({ branch: 'proofwright/x', sha: 'not-a-sha' })).rejects.toBeInstanceOf(GitHubInputError);
    await expect(client.createBranchRef({ branch: 'bad branch', sha: SHA })).rejects.toBeInstanceOf(GitHubInputError);
    await expect(client.createBranchRef({ branch: 'proofwright/../x', sha: SHA })).rejects.toBeInstanceOf(GitHubInputError);
    expect(calls).toHaveLength(0);
  });
});

describe('getFile', () => {
  it('fetches contents at a ref and decodes base64', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({
        type: 'file',
        path: 'src/my file.ts',
        sha: 'blob-sha',
        size: 11,
        encoding: 'base64',
        content: `${Buffer.from('hello world', 'utf8').toString('base64')}\n`,
      }),
    );
    const { client } = makeClient();

    const file = await client.getFile({ path: '/src/my file.ts', ref: 'proofwright/unit-12' });

    expect(file).toEqual({ path: 'src/my file.ts', sha: 'blob-sha', size: 11, content: 'hello world' });
    const call = calls[0]!;
    expect(call.url.pathname).toBe('/repos/acme/widget/contents/src/my%20file.ts');
    expect(call.url.searchParams.get('ref')).toBe('proofwright/unit-12');
  });

  it('throws GitHubParseError for directories and for files too large for the contents API', async () => {
    stubFetch(() => jsonResponse([{ name: 'a.ts' }]));
    const { client } = makeClient();
    await expect(client.getFile({ path: 'src' })).rejects.toBeInstanceOf(GitHubParseError);

    stubFetch(() => jsonResponse({ type: 'file', path: 'big.bin', encoding: 'none', content: '' }));
    await expect(client.getFile({ path: 'big.bin' })).rejects.toThrow(/base64 content/);
  });

  it('maps 404 to GitHubNotFoundError', async () => {
    stubFetch(() => jsonResponse({ message: 'Not Found' }, { status: 404 }));
    const { client } = makeClient();
    await expect(client.getFile({ path: 'src/missing.ts' })).rejects.toBeInstanceOf(GitHubNotFoundError);
  });
});

describe('createPR', () => {
  it('opens a PR', async () => {
    const { calls } = stubFetch(() => jsonResponse(prBody(), { status: 201 }));
    const { client } = makeClient();

    const result = await client.createPR({
      head: 'proofwright/unit-12',
      base: 'main',
      title: 'test(money): cover roundHalfUp',
      body: 'Proofwright evidence attached.',
      draft: false,
    });

    expect(result.created).toBe(true);
    expect(result.pr.number).toBe(12);
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url.pathname).toBe('/repos/acme/widget/pulls');
    expect(call.body).toEqual({
      head: 'proofwright/unit-12',
      base: 'main',
      title: 'test(money): cover roundHalfUp',
      body: 'Proofwright evidence attached.',
      draft: false,
    });
  });

  it('treats 422 "already exists" as success by looking up the open PR for the head', async () => {
    const { calls } = stubFetch((call) => {
      if (call.method === 'POST') {
        return jsonResponse({ message: 'A pull request already exists for acme:proofwright/unit-12.' }, { status: 422 });
      }
      if (call.method === 'GET') return jsonResponse([prBody()]);
      throw new Error(`unexpected ${call.method}`);
    });
    const { client } = makeClient();

    const result = await client.createPR({ head: 'proofwright/unit-12', base: 'main', title: 't' });

    expect(result.created).toBe(false);
    expect(result.pr.number).toBe(12);
    expect(calls.map((c) => c.method)).toEqual(['POST', 'GET']);
    expect(calls[1]?.url.pathname).toBe('/repos/acme/widget/pulls');
    expect(calls[1]?.url.searchParams.get('state')).toBe('open');
    expect(calls[1]?.url.searchParams.get('head')).toBe('acme:proofwright/unit-12');
  });
});
