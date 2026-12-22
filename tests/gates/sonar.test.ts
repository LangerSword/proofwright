import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_METRIC_KEYS,
  SonarConfigError,
  SonarHttpError,
  SonarNetworkError,
  SonarParseError,
  SonarTimeoutError,
  type SonarClientOptions,
  createSonarClient,
  isPendingPullRequestAnalysis,
} from '../../src/gates/sonar.ts';
import { jsonResponse, sleepRecorder, stubFetch, textResponse } from './helpers.ts';

const HOST = 'https://sonarcloud.io';
const TOKEN = 'test-sonar-token';

function makeClient(overrides: SonarClientOptions = {}) {
  const sleep = sleepRecorder();
  const client = createSonarClient({
    token: TOKEN,
    hostUrl: HOST,
    sleep: sleep.sleep,
    retry: { retries: 2, baseDelayMs: 10, maxDelayMs: 5000 },
    ...overrides,
  });
  return { client, delays: sleep.delays };
}

function gateBody(status: string, conditions: unknown[] = []) {
  return {
    projectStatus: {
      status,
      ignoredConditions: false,
      conditions,
    },
  };
}

describe('createSonarClient config', () => {
  it('throws SonarConfigError when no token is available', () => {
    expect(() => createSonarClient({ token: '', hostUrl: HOST })).toThrow(SonarConfigError);
    expect(() => createSonarClient({ token: '   ', hostUrl: HOST })).toThrow(/SONAR_TOKEN/);
  });

  it('reads SONAR_TOKEN and SONAR_HOST_URL from env and strips a trailing slash', async () => {
    const prevToken = process.env.SONAR_TOKEN;
    const prevHost = process.env.SONAR_HOST_URL;
    process.env.SONAR_TOKEN = 'env-token';
    process.env.SONAR_HOST_URL = 'https://sonar.example.test/';
    try {
      const client = createSonarClient({ sleep: sleepRecorder().sleep });
      expect(client.hostUrl).toBe('https://sonar.example.test');
      const { calls } = stubFetch(() => jsonResponse(gateBody('OK')));
      await client.getMainGateStatus({ projectKey: 'demo' });
      expect(calls[0]?.url.origin).toBe('https://sonar.example.test');
      expect(calls[0]?.url.pathname).toBe('/api/qualitygates/project_status');
      expect(calls[0]?.headers.authorization).toBe(`Basic ${Buffer.from('env-token:').toString('base64')}`);
    } finally {
      if (prevToken === undefined) delete process.env.SONAR_TOKEN;
      else process.env.SONAR_TOKEN = prevToken;
      if (prevHost === undefined) delete process.env.SONAR_HOST_URL;
      else process.env.SONAR_HOST_URL = prevHost;
    }
  });

  it('defaults SONAR_HOST_URL to https://sonarcloud.io', async () => {
    const previous = process.env.SONAR_HOST_URL;
    delete process.env.SONAR_HOST_URL;
    try {
      const client = createSonarClient({ token: 't', sleep: sleepRecorder().sleep });
      expect(client.hostUrl).toBe('https://sonarcloud.io');
      const { calls } = stubFetch(() => jsonResponse(gateBody('OK')));
      await client.getMainGateStatus({ projectKey: 'demo' });
      expect(calls[0]?.url.origin).toBe('https://sonarcloud.io');
    } finally {
      if (previous !== undefined) process.env.SONAR_HOST_URL = previous;
    }
  });

  it('rejects a non-URL host', () => {
    expect(() => createSonarClient({ token: 't', hostUrl: 'not a url' })).toThrow(SonarConfigError);
  });
});

describe('getPRGateStatus', () => {
  it('calls the PR project_status endpoint with basic auth and parses OK + conditions', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse(
        gateBody('OK', [
          {
            status: 'OK',
            metricKey: 'new_coverage',
            comparator: 'LT',
            errorThreshold: '80',
            actualValue: '86.4',
            metricName: 'Coverage on New Code',
          },
          { status: 'OK', metricKey: 'new_duplicated_lines_density' },
        ]),
      ),
    );
    const { client } = makeClient();

    const result = await client.getPRGateStatus({ projectKey: 'wemakedevs_proofwright', pullRequest: 12 });

    expect(result.status).toBe('OK');
    expect(result.ignoredConditions).toBe(false);
    expect(result.conditions).toHaveLength(2);
    expect(result.conditions[0]).toMatchObject({
      status: 'OK',
      metricKey: 'new_coverage',
      comparator: 'LT',
      errorThreshold: '80',
      actualValue: '86.4',
      metricName: 'Coverage on New Code',
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe('GET');
    expect(call.url.pathname).toBe('/api/qualitygates/project_status');
    expect(call.url.searchParams.get('projectKey')).toBe('wemakedevs_proofwright');
    expect(call.url.searchParams.get('pullRequest')).toBe('12');
    expect(call.headers.authorization).toBe(`Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`);
    expect(call.headers.accept).toBe('application/json');
    expect(call.headers.authorization).not.toContain(TOKEN);
  });

  it('parses ERROR with failing conditions', async () => {
    stubFetch(() =>
      jsonResponse(
        gateBody('ERROR', [
          {
            status: 'ERROR',
            metricKey: 'new_coverage',
            comparator: 'LT',
            errorThreshold: '80',
            actualValue: '61.2',
          },
          { status: 'OK', metricKey: 'new_bugs', comparator: 'GT', errorThreshold: '0', actualValue: '0' },
        ]),
      ),
    );
    const { client } = makeClient();

    const result = await client.getPRGateStatus({ projectKey: 'p', pullRequest: '12' });

    expect(result.status).toBe('ERROR');
    expect(result.conditions.filter((c) => c.status === 'ERROR')).toEqual([
      expect.objectContaining({ metricKey: 'new_coverage', actualValue: '61.2', errorThreshold: '80' }),
    ]);
  });

  it('parses NONE with no conditions', async () => {
    stubFetch(() => jsonResponse({ projectStatus: { status: 'NONE', ignoredConditions: false } }));
    const { client } = makeClient();
    const result = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 });
    expect(result.status).toBe('NONE');
    expect(result.conditions).toEqual([]);
  });

  it('parses WARN', async () => {
    stubFetch(() => jsonResponse(gateBody('WARN', [{ status: 'WARN', metricKey: 'coverage' }])));
    const { client } = makeClient();
    const result = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 2 });
    expect(result.status).toBe('WARN');
    expect(result.conditions[0]?.status).toBe('WARN');
  });

  it('normalises a lower-case status', async () => {
    stubFetch(() => jsonResponse(gateBody('ok')));
    const { client } = makeClient();
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 3 })).resolves.toMatchObject({
      status: 'OK',
    });
  });

  it('throws SonarParseError on an unknown gate status or missing projectStatus', async () => {
    stubFetch(() => jsonResponse(gateBody('PASSED')));
    const { client } = makeClient();
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 4 })).rejects.toBeInstanceOf(SonarParseError);

    stubFetch(() => jsonResponse({}));
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 4 })).rejects.toThrow(/projectStatus/);
  });

  it('throws SonarParseError on invalid JSON and on an empty body', async () => {
    stubFetch(() => textResponse('<html>gateway</html>', { status: 200 }));
    const { client } = makeClient();
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 5 })).rejects.toBeInstanceOf(SonarParseError);

    stubFetch(() => textResponse('', { status: 200 }));
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 5 })).rejects.toThrow(/empty body/);
  });

  it('rejects an empty projectKey or missing pullRequest before calling fetch', async () => {
    const { calls } = stubFetch(() => jsonResponse(gateBody('OK')));
    const { client } = makeClient();
    await expect(client.getPRGateStatus({ projectKey: '', pullRequest: 1 })).rejects.toBeInstanceOf(SonarConfigError);
    await expect(
      client.getPRGateStatus({ projectKey: 'p', pullRequest: undefined as unknown as number }),
    ).rejects.toBeInstanceOf(SonarConfigError);
    expect(calls).toHaveLength(0);
  });
});

describe('getMainGateStatus', () => {
  it('omits pullRequest and hits the same endpoint for the main branch', async () => {
    const { calls } = stubFetch(() => jsonResponse(gateBody('OK')));
    const { client } = makeClient();
    const result = await client.getMainGateStatus({ projectKey: 'proofwright-own' });
    expect(result.status).toBe('OK');
    expect(calls[0]?.url.searchParams.get('projectKey')).toBe('proofwright-own');
    expect(calls[0]?.url.searchParams.has('pullRequest')).toBe(false);
    expect(calls[0]?.url.searchParams.has('branch')).toBe(false);
  });
});

describe('HTTP error mapping and retries', () => {
  it('maps 401 to SonarHttpError with a SONAR_TOKEN hint', async () => {
    stubFetch(() => jsonResponse({ errors: [{ msg: 'Invalid token' }] }, { status: 401 }));
    const { client, delays } = makeClient();
    const err = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 9 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SonarHttpError);
    const httpErr = err as SonarHttpError;
    expect(httpErr.code).toBe('HTTP');
    expect(httpErr.status).toBe(401);
    expect(httpErr.message).toContain('SONAR_TOKEN');
    expect(httpErr.bodySnippet).toContain('Invalid token');
    expect(httpErr.url).toContain('/api/qualitygates/project_status');
    expect(delays).toEqual([]);
  });

  it('retries 5xx with exponential backoff, then succeeds', async () => {
    let count = 0;
    stubFetch(() => {
      count += 1;
      if (count <= 2) return textResponse('upstream down', { status: 503 });
      return jsonResponse(gateBody('OK'));
    });
    const { client, delays } = makeClient();

    const result = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 });

    expect(result.status).toBe('OK');
    expect(count).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it('gives up after the configured retries and surfaces the last HTTP error', async () => {
    const { calls } = stubFetch(() => textResponse('boom', { status: 500 }));
    const { client, delays } = makeClient();

    const err = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SonarHttpError);
    expect((err as SonarHttpError).status).toBe(500);
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([10, 20]);
  });

  it('honours Retry-After on 429 (capped by maxDelayMs)', async () => {
    let count = 0;
    stubFetch(() => {
      count += 1;
      if (count === 1) return jsonResponse({}, { status: 429, headers: { 'retry-after': '2' } });
      return jsonResponse(gateBody('OK'));
    });
    const { client, delays } = makeClient();

    await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 });

    expect(count).toBe(2);
    expect(delays).toEqual([2000]);
  });

  it('does not retry non-retryable 4xx', async () => {
    const { calls } = stubFetch(() => textResponse('bad request', { status: 400 }));
    const { client } = makeClient();
    await expect(client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 })).rejects.toBeInstanceOf(SonarHttpError);
    expect(calls).toHaveLength(1);
  });

  it('maps an aborted request to SonarTimeoutError', async () => {
    stubFetch(
      (call) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = call.init.signal as AbortSignal | undefined;
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const { client } = makeClient({ timeoutMs: 20, retry: { retries: 0 } });

    const err = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SonarTimeoutError);
    expect((err as SonarTimeoutError).code).toBe('TIMEOUT');
  });

  it('maps a fetch rejection to SonarNetworkError', async () => {
    stubFetch(() => {
      throw new TypeError('fetch failed');
    });
    const { client } = makeClient({ retry: { retries: 0 } });

    const err = await client.getPRGateStatus({ projectKey: 'p', pullRequest: 1 }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SonarNetworkError);
    expect((err as SonarNetworkError).code).toBe('NETWORK');
  });
});

describe('getPRIssues / getAllPRIssues', () => {
  function issue(key: string, line: number) {
    return {
      key,
      rule: 'typescript:S2699',
      severity: 'CRITICAL',
      type: 'CODE_SMELL',
      component: 'acme:src/money.ts',
      project: 'acme',
      line,
      message: 'Add at least one assertion to this test case.',
      status: 'OPEN',
      tags: ['tests'],
    };
  }

  it('requests unresolved PR issues with p/ps and parses the page', async () => {
    const { calls } = stubFetch(() =>
      jsonResponse({
        issues: [issue('AX1', 12)],
        paging: { pageIndex: 1, pageSize: 100, total: 1 },
      }),
    );
    const { client } = makeClient();

    const page = await client.getPRIssues({ projectKey: 'acme', pullRequest: 12 });

    expect(page.total).toBe(1);
    expect(page.paging).toEqual({ pageIndex: 1, pageSize: 100, total: 1 });
    expect(page.issues).toHaveLength(1);
    expect(page.issues[0]).toMatchObject({
      key: 'AX1',
      rule: 'typescript:S2699',
      severity: 'CRITICAL',
      type: 'CODE_SMELL',
      line: 12,
      message: 'Add at least one assertion to this test case.',
      tags: ['tests'],
    });

    const call = calls[0]!;
    expect(call.url.pathname).toBe('/api/issues/search');
    expect(call.url.searchParams.get('componentKeys')).toBe('acme');
    expect(call.url.searchParams.get('pullRequest')).toBe('12');
    expect(call.url.searchParams.get('resolved')).toBe('false');
    expect(call.url.searchParams.get('p')).toBe('1');
    expect(call.url.searchParams.get('ps')).toBe('100');
  });

  it('walks every page using paging.total', async () => {
    const pages = [
      { issues: [issue('A', 1), issue('B', 2)], paging: { pageIndex: 1, pageSize: 2, total: 5 } },
      { issues: [issue('C', 3), issue('D', 4)], paging: { pageIndex: 2, pageSize: 2, total: 5 } },
      { issues: [issue('E', 5)], paging: { pageIndex: 3, pageSize: 2, total: 5 } },
    ];
    const { calls } = stubFetch((call) => {
      const p = Number(call.url.searchParams.get('p'));
      return jsonResponse(pages[p - 1]);
    });
    const { client } = makeClient();

    const result = await client.getAllPRIssues({ projectKey: 'acme', pullRequest: 12, pageSize: 2 });

    expect(result.issues.map((i) => i.key)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(result.pages).toBe(3);
    expect(result.total).toBe(5);
    expect(result.truncated).toBe(false);
    expect(calls.map((c) => c.url.searchParams.get('p'))).toEqual(['1', '2', '3']);
    expect(calls.map((c) => c.url.searchParams.get('ps'))).toEqual(['2', '2', '2']);
    expect(calls.map((c) => c.url.searchParams.get('pullRequest'))).toEqual(['12', '12', '12']);
  });

  it('dedupes issues that shift across pages and reports truncation vs total', async () => {
    const { calls } = stubFetch((call) => {
      const p = Number(call.url.searchParams.get('p'));
      if (p === 1) return jsonResponse({ issues: [issue('A', 1), issue('B', 2)], paging: { pageIndex: 1, pageSize: 2, total: 3 } });
      return jsonResponse({ issues: [issue('B', 2), issue('C', 3)], paging: { pageIndex: 2, pageSize: 2, total: 3 } });
    });
    const { client } = makeClient();

    const result = await client.getAllPRIssues({ projectKey: 'acme', pullRequest: 12, pageSize: 2 });

    expect(result.issues.map((i) => i.key)).toEqual(['A', 'B', 'C']);
    expect(result.total).toBe(3);
    expect(result.pages).toBe(2);
    expect(result.truncated).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('respects maxPages and flags truncation', async () => {
    const { calls } = stubFetch((call) => {
      const p = Number(call.url.searchParams.get('p'));
      return jsonResponse({
        issues: [issue(`P${p}-1`, p), issue(`P${p}-2`, p)],
        paging: { pageIndex: p, pageSize: 2, total: 6 },
      });
    });
    const { client } = makeClient();

    const result = await client.getAllPRIssues({ projectKey: 'acme', pullRequest: 12, pageSize: 2, maxPages: 2 });

    expect(result.issues).toHaveLength(4);
    expect(result.pages).toBe(2);
    expect(result.truncated).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('throws SonarParseError when paging is missing', async () => {
    stubFetch(() => jsonResponse({ issues: [] }));
    const { client } = makeClient();
    await expect(client.getPRIssues({ projectKey: 'acme', pullRequest: 12 })).rejects.toBeInstanceOf(SonarParseError);
  });
});

describe('getMeasures', () => {
  function measuresBody() {
    return {
      component: {
        key: 'acme',
        name: 'Acme',
        measures: [
          { metric: 'coverage', value: '54.8' },
          { metric: 'uncovered_lines', value: '132' },
          { metric: 'new_coverage', value: '61.2' },
        ],
      },
    };
  }

  it('requests the four default metrics and parses numbers (missing → null)', async () => {
    const { calls } = stubFetch(() => jsonResponse(measuresBody()));
    const { client } = makeClient();

    const result = await client.getMeasures({ projectKey: 'acme' });

    expect(DEFAULT_METRIC_KEYS).toEqual(['coverage', 'uncovered_lines', 'new_coverage', 'new_uncovered_lines']);
    expect(calls[0]?.url.pathname).toBe('/api/measures/component');
    expect(calls[0]?.url.searchParams.get('component')).toBe('acme');
    expect(calls[0]?.url.searchParams.get('metricKeys')).toBe(
      'coverage,uncovered_lines,new_coverage,new_uncovered_lines',
    );
    expect(calls[0]?.url.searchParams.has('pullRequest')).toBe(false);
    expect(result.componentKey).toBe('acme');
    expect(result.componentName).toBe('Acme');
    expect(result.measures).toEqual({
      coverage: 54.8,
      uncovered_lines: 132,
      new_coverage: 61.2,
      new_uncovered_lines: null,
    });
  });

  it('supports pullRequest scoping and a custom metric list', async () => {
    const { calls } = stubFetch(() => jsonResponse(measuresBody()));
    const { client } = makeClient();

    const result = await client.getMeasures({ projectKey: 'acme', metricKeys: ['coverage'], pullRequest: 12 });

    expect(calls[0]?.url.searchParams.get('pullRequest')).toBe('12');
    expect(calls[0]?.url.searchParams.get('metricKeys')).toBe('coverage');
    expect(result.measures).toEqual({ coverage: 54.8 });
  });

  it('supports branch scoping and rejects branch+pullRequest together', async () => {
    const { calls } = stubFetch(() => jsonResponse(measuresBody()));
    const { client } = makeClient();
    await client.getMeasures({ projectKey: 'acme', branch: 'main' });
    expect(calls[0]?.url.searchParams.get('branch')).toBe('main');
    expect(calls[0]?.url.searchParams.has('pullRequest')).toBe(false);

    await expect(
      client.getMeasures({ projectKey: 'acme', branch: 'main', pullRequest: 12 }),
    ).rejects.toBeInstanceOf(SonarConfigError);
  });

  it('rejects an empty metric list and an unknown component shape', async () => {
    const { client } = makeClient();
    await expect(client.getMeasures({ projectKey: 'acme', metricKeys: [] })).rejects.toBeInstanceOf(SonarConfigError);

    stubFetch(() => jsonResponse({ component: { name: 'no key' } }));
    await expect(client.getMeasures({ projectKey: 'acme' })).rejects.toBeInstanceOf(SonarParseError);
  });
});

describe('pending pull-request analysis vs fatal 404s', () => {
  it('keeps polling when Sonar returns 404 for a PR whose analysis has not landed yet', () => {
    const error = new SonarHttpError({
      status: 404,
      url: 'https://sonarcloud.io/api/qualitygates/project_status?projectKey=k&pullRequest=1',
      bodySnippet: '{"errors":[{"msg":"Component \'k\' of pull request \'1\' not found"}]}',
      message: "Sonar quality gate (PR) failed: HTTP 404 — {\"errors\":[{\"msg\":\"Component 'k' of pull request '1' not found\"}]}",
    });
    expect(isPendingPullRequestAnalysis(error)).toBe(true);
    expect(isPendingPullRequestAnalysis(new Error('Component of pull request not found'))).toBe(false);
  });

  it('treats unknown-project 404s and auth failures as fatal', () => {
    const unknownProject = new SonarHttpError({
      status: 404,
      url: 'https://sonarcloud.io/api/qualitygates/project_status?projectKey=nope',
      bodySnippet: '{"errors":[{"msg":"Component key \'nope\' not found"}]}',
      message: "Sonar quality gate (PR) failed: HTTP 404 — Component key 'nope' not found",
    });
    const unauthorized = new SonarHttpError({ status: 401, url: 'u', bodySnippet: '', message: 'HTTP 401 pull request' });
    expect(isPendingPullRequestAnalysis(unknownProject)).toBe(false);
    expect(isPendingPullRequestAnalysis(unauthorized)).toBe(false);
  });
});
