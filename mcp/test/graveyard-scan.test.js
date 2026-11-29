'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { graveyardScan } = require('../tools/graveyard-scan');

const fixture = (file) => fs.readFileSync(path.join(__dirname, 'fixtures', file), 'utf8');
const NOW = new Date('2026-11-28T12:00:00.000Z');

/** Small registry document for packages that have no recorded fixture. */
const packument = (name, latest, released, extra = {}) =>
  JSON.stringify({
    name,
    'dist-tags': { latest },
    time: { [latest]: released },
    versions: { [latest]: extra.latestVersion ?? {}, ...extra.versions },
  });

/**
 * Fake network. `routes` maps a URL (or "POST <url>" for OSV) to a body string,
 * a status number, or an Error. Unknown URLs answer 404.
 */
function fakeNetwork(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const key = init.method === 'POST' ? `POST ${url} ${JSON.parse(init.body).package.name}` : url;
    calls.push(key);
    const route = routes[key];
    if (route instanceof Error) throw route;
    if (typeof route === 'number') return new Response('{}', { status: route });
    if (route === undefined) return new Response('{}', { status: 404 });
    return new Response(route);
  };
  fn.calls = calls;
  return fn;
}

const REG = 'https://registry.npmjs.org';
const DL = 'https://api.npmjs.org/downloads/point/last-week';
const OSV = 'POST https://api.osv.dev/v1/query';

/** Creates a temporary repository root holding a manifest. */
function makeRepo(manifest, proofs = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'necro-scan-'));
  fs.mkdirSync(path.join(root, 'demo'), { recursive: true });
  fs.writeFileSync(path.join(root, 'demo', 'package.json'), JSON.stringify(manifest));
  for (const [folder, report] of Object.entries(proofs)) {
    fs.mkdirSync(path.join(root, 'site', 'data', 'proofs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'site', 'data', 'proofs', `${folder}.json`), JSON.stringify(report));
  }
  return root;
}

const readResult = (root) =>
  JSON.parse(fs.readFileSync(path.join(root, 'site', 'data', 'graveyard.json'), 'utf8'));

const scan = (root, fetch, input = { manifestPath: 'demo/package.json' }) =>
  graveyardScan(input, { repoRoot: root, fetch, now: NOW, retryDelayMs: 0, timeoutMs: 50 });

const routes = () => ({
  [`${REG}/lodash.set`]: fixture('registry-lodash.set.json'),
  [`${DL}/lodash.set`]: fixture('downloads-lodash.set.json'),
  [`${OSV} lodash.set`]: fixture('osv-lodash.set-4.3.2.json'),

  [`${REG}/old-quiet`]: packument('old-quiet', '1.0.0', '2019-01-01T00:00:00.000Z'),
  [`${DL}/old-quiet`]: '{"downloads":50}',
  [`${OSV} old-quiet`]: '{}',

  [`${REG}/gone`]: packument('gone', '2.0.0', '2025-06-01T00:00:00.000Z', {
    latestVersion: { deprecated: 'no longer maintained' },
  }),
  [`${DL}/gone`]: '{"downloads":900}',
  [`${OSV} gone`]: '{}',

  [`${REG}/fresh`]: packument('fresh', '3.1.0', '2026-10-01T00:00:00.000Z', {
    versions: { '3.0.0': {}, '3.0.5': {} },
  }),
  [`${DL}/fresh`]: '{"downloads":7000000}',
  [`${OSV} fresh`]: '{}',
});

test('scan classifies recorded and constructed packages and sorts them', async () => {
  const root = makeRepo({
    name: 'demo-app',
    dependencies: { fresh: '^3.0.0', 'lodash.set': '4.3.2', 'old-quiet': '1.0.0' },
    devDependencies: { gone: '2.0.0' },
  });
  const text = await scan(root, fakeNetwork(routes()));
  const result = readResult(root);

  assert.equal(result.scannedAt, NOW.toISOString());
  assert.equal(result.project, 'demo-app');
  assert.deepEqual(
    result.packages.map((p) => [p.name, p.status]),
    [
      ['lodash.set', 'haunted'],
      ['gone', 'dead'],
      ['old-quiet', 'dead'],
      ['fresh', 'alive'],
    ]
  );

  const [lodashSet, gone, oldQuiet, fresh] = result.packages;
  assert.equal(lodashSet.resolvedVersion, '4.3.2');
  assert.equal(lodashSet.weeklyDownloads, 1956262);
  assert.deepEqual(lodashSet.vulns[0].aliases, ['CVE-2020-8203']);
  assert.equal(lodashSet.yearsSinceRelease, 10);
  assert.equal(gone.deprecated, 'no longer maintained');
  assert.equal(oldQuiet.yearsSinceRelease, 7);
  assert.equal(fresh.resolvedVersion, '3.1.0');
  assert.equal(fresh.yearsSinceRelease, 0);
  assert.ok(result.packages.every((p) => p.error === null && p.risen === false));

  assert.match(text, /Scanned 4 packages in demo-app: 1 haunted, 2 dead, 1 alive/);
  assert.match(text, /lodash\.set@4\.3\.2: 1 vulnerabilities \(CVE-2020-8203\)/);
});

test('a range resolves to the highest matching version, falling back to latest', async () => {
  const root = makeRepo({ dependencies: { fresh: '~3.0.0' } });
  await scan(root, fakeNetwork(routes()));
  assert.equal(readResult(root).packages[0].resolvedVersion, '3.0.5');

  const root2 = makeRepo({ dependencies: { fresh: '^9.0.0' } });
  await scan(root2, fakeNetwork(routes()));
  assert.equal(readResult(root2).packages[0].resolvedVersion, '3.1.0');
});

test('OSV is asked about the resolved version', async () => {
  const root = makeRepo({ dependencies: { fresh: '~3.0.0' } });
  const seen = [];
  const network = fakeNetwork(routes());
  const spy = async (url, init) => {
    if (init?.method === 'POST') seen.push(JSON.parse(init.body).version);
    return network(url, init);
  };
  await scan(root, spy);
  assert.deepEqual(seen, ['3.0.5']);
});

test('a package with a passing proof report is marked risen; a failing one is not', async () => {
  const root = makeRepo(
    { dependencies: { 'lodash.set': '4.3.2', fresh: '3.1.0' } },
    { 'lodash.set': { passed: true }, fresh: { passed: false } }
  );
  await scan(root, fakeNetwork(routes()));
  const byName = Object.fromEntries(readResult(root).packages.map((p) => [p.name, p]));
  assert.equal(byName['lodash.set'].risen, true);
  assert.equal(byName.fresh.risen, false);
});

test('one failing dependency is recorded and the others still scan', async () => {
  const root = makeRepo({ dependencies: { 'lodash.set': '4.3.2', broken: '1.0.0', 'no-osv': '1.0.0' } });
  const network = routes();
  network[`${REG}/no-osv`] = packument('no-osv', '1.0.0', '2026-01-01T00:00:00.000Z');
  network[`${DL}/no-osv`] = '{"downloads":10}';
  network[`${OSV} no-osv`] = 500;
  // "broken" has no registry route, so the registry answers 404.
  const text = await scan(root, fakeNetwork(network));
  const byName = Object.fromEntries(readResult(root).packages.map((p) => [p.name, p]));

  assert.equal(byName['lodash.set'].error, null);
  assert.equal(byName['lodash.set'].status, 'haunted');

  assert.match(byName.broken.error, /registry: .*HTTP 404/);
  assert.equal(byName.broken.resolvedVersion, null);
  assert.equal(byName.broken.status, 'alive');

  assert.match(byName['no-osv'].error, /osv: .*HTTP 500/);
  assert.equal(byName['no-osv'].weeklyDownloads, 10);
  assert.match(text, /2 package\(s\) had errors/);
});

test('at most five dependencies are scanned at the same time', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `pkg-${i}`);
  const root = makeRepo({ dependencies: Object.fromEntries(names.map((n) => [n, '1.0.0'])) });
  let active = 0;
  let peak = 0;
  const fetch = async (url) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    const name = url.split('/').pop();
    if (url.startsWith(REG)) return new Response(packument(name, '1.0.0', '2026-01-01T00:00:00.000Z'));
    return new Response(url.startsWith(DL) ? '{"downloads":1}' : '{}');
  };
  await scan(root, fetch);
  assert.equal(readResult(root).packages.length, 12);
  assert.ok(peak <= 5 * 2, `peak was ${peak}`); // each scan may run downloads and OSV together
});

test('input errors are plain messages', async () => {
  const root = makeRepo({ dependencies: {} });
  const fetch = fakeNetwork({});
  await assert.rejects(scan(root, fetch, { manifestPath: 'missing.json' }), /Manifest not found/);
  await assert.rejects(scan(root, fetch, { manifestPath: '../outside.json' }), /inside the repository/);
  fs.writeFileSync(path.join(root, 'bad.json'), '{ nope');
  await assert.rejects(scan(root, fetch, { manifestPath: 'bad.json' }), /as JSON/);
  assert.equal(fetch.calls.length, 0);
});

test('an empty manifest writes an empty graveyard', async () => {
  const root = makeRepo({ name: 'empty' });
  const text = await scan(root, fakeNetwork({}));
  assert.deepEqual(readResult(root).packages, []);
  assert.match(text, /Scanned 0 packages/);
});
