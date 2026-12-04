'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  fetchPackument,
  fetchWeeklyDownloads,
  resolveVersion,
  summarizePackument,
} = require('../lib/npm-client');
const { queryVulns } = require('../lib/osv-client');

const fixture = (file) => fs.readFileSync(path.join(__dirname, 'fixtures', file), 'utf8');
const json = (text, status = 200) => new Response(text, { status });

/** Builds a fetch that serves the given responses in order and records calls. */
function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(init);
    return next;
  };
  fn.calls = calls;
  return fn;
}
const fast = (fetch) => ({ fetch, retryDelayMs: 0, timeoutMs: 50 });

test('registry: fetches and summarizes lodash.set', async () => {
  const fetch = fakeFetch(json(fixture('registry-lodash.set.json')));
  const packument = await fetchPackument('lodash.set', fast(fetch));
  assert.equal(fetch.calls[0].url, 'https://registry.npmjs.org/lodash.set');
  const summary = summarizePackument(packument, '4.3.2');
  assert.equal(summary.resolvedVersion, '4.3.2');
  assert.equal(summary.latestVersion, '4.3.2');
  assert.equal(summary.lastRelease, packument.time['4.3.2']);
  assert.equal(summary.deprecated, null);
});

test('registry: scoped names are URL-encoded', async () => {
  const fetch = fakeFetch(json('{}'));
  await fetchPackument('@scope/name', fast(fetch));
  assert.equal(fetch.calls[0].url, 'https://registry.npmjs.org/@scope%2Fname');
});

test('version resolution: exact, range, and fallback to latest', () => {
  const versions = ['1.0.0', '1.2.0', '1.9.5', '2.0.0'];
  assert.equal(resolveVersion('1.0.0', versions, '2.0.0'), '1.0.0');
  assert.equal(resolveVersion('^1.0.0', versions, '2.0.0'), '1.9.5');
  assert.equal(resolveVersion('~1.2.0', versions, '2.0.0'), '1.2.0');
  assert.equal(resolveVersion('^9.0.0', versions, '2.0.0'), '2.0.0');
  assert.equal(resolveVersion('latest', versions, '2.0.0'), '2.0.0');
});

test('summary: deprecation message of the resolved version is kept', () => {
  const packument = {
    'dist-tags': { latest: '2.0.0' },
    time: { '2.0.0': '2020-01-01T00:00:00.000Z' },
    versions: { '1.0.0': { deprecated: 'use something else' }, '2.0.0': { deprecated: '' } },
  };
  assert.equal(summarizePackument(packument, '1.0.0').deprecated, 'use something else');
  assert.equal(summarizePackument(packument, '2.0.0').deprecated, null);
  assert.throws(() => summarizePackument({ versions: {} }, '1.0.0'), /no "latest" version/);
});

test('downloads: reads the count from the recorded answer', async () => {
  const fetch = fakeFetch(json(fixture('downloads-lodash.set.json')));
  const count = await fetchWeeklyDownloads('lodash.set', fast(fetch));
  assert.equal(count, 1956262);
  assert.equal(fetch.calls[0].url, 'https://api.npmjs.org/downloads/point/last-week/lodash.set');
});

test('downloads: an answer without a count is an error', async () => {
  const fetch = fakeFetch(json('{"error":"package not found"}'));
  await assert.rejects(fetchWeeklyDownloads('nope', fast(fetch)), /missing/);
});

test('osv: maps the recorded answer to id, aliases and summary', async () => {
  const fetch = fakeFetch(json(fixture('osv-lodash.set-4.3.2.json')));
  const vulns = await queryVulns('lodash.set', '4.3.2', fast(fetch));
  assert.deepEqual(vulns, [
    { id: 'GHSA-p6mc-m468-83gw', aliases: ['CVE-2020-8203'], summary: 'Prototype Pollution in lodash' },
  ]);
  const { url, init } = fetch.calls[0];
  assert.equal(url, 'https://api.osv.dev/v1/query');
  assert.equal(init.method, 'POST');
  assert.deepEqual(JSON.parse(init.body), {
    package: { name: 'lodash.set', ecosystem: 'npm' },
    version: '4.3.2',
  });
});

test('osv: no vulnerabilities gives an empty list', async () => {
  const fetch = fakeFetch(json('{}'));
  assert.deepEqual(await queryVulns('express', '5.0.0', fast(fetch)), []);
});

test('osv: follows next_page_token', async () => {
  const fetch = fakeFetch(
    json(JSON.stringify({ vulns: [{ id: 'A' }], next_page_token: 'p2' })),
    json(JSON.stringify({ vulns: [{ id: 'B', aliases: ['CVE-1'], summary: 's' }] }))
  );
  const vulns = await queryVulns('x', '1.0.0', fast(fetch));
  assert.deepEqual(vulns.map((v) => v.id), ['A', 'B']);
  assert.equal(JSON.parse(fetch.calls[1].init.body).page_token, 'p2');
});

test('retry: one retry after a network error, then success', async () => {
  const fetch = fakeFetch(new TypeError('fetch failed'), json('{"downloads":5}'));
  assert.equal(await fetchWeeklyDownloads('a', fast(fetch)), 5);
  assert.equal(fetch.calls.length, 2);
});

test('retry: retries a 503 once, then reports the failure', async () => {
  const fetch = fakeFetch(json('', 503), json('', 503));
  await assert.rejects(fetchWeeklyDownloads('a', fast(fetch)), /HTTP 503/);
  assert.equal(fetch.calls.length, 2);
});

test('retry: a 404 is not retried', async () => {
  const fetch = fakeFetch(json('{}', 404), json('{}'));
  await assert.rejects(fetchPackument('missing', fast(fetch)), /HTTP 404/);
  assert.equal(fetch.calls.length, 1);
});

test('timeout: a call that never answers fails with a plain message', async () => {
  const hang = (init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    });
  const fetch = fakeFetch(hang, hang);
  // AbortSignal.timeout does not keep the process alive. In the MCP server the open stdio does;
  // here this interval does, or the test runner may end the test before the timeout fires.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(fetchWeeklyDownloads('a', fast(fetch)), /did not answer within/);
  } finally {
    clearInterval(keepAlive);
  }
  assert.equal(fetch.calls.length, 2);
});
