'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fc = require('fast-check');
const { computeVerdict } = require('../lib/verdict');
const { prove, parseTap } = require('../tools/prove');
const { execFileSync } = require('node:child_process');

const HARNESS = fs.readFileSync(path.join(__dirname, '..', 'templates', 'equivalence.test.js'), 'utf8');

/** P5: the verdict rule. */
test('P5: passed is true if and only if properties, exploits and mutation all meet the rule', () => {
  const property = fc.record({ passed: fc.boolean(), runs: fc.constantFrom(0, 300, 9999, 10000, 20000) });
  const exploit = fc.record({
    original: fc.constantFrom('attacked', 'not reproduced'),
    risen: fc.constantFrom('blocked', 'attacked', 'error'),
  });
  const mutation = fc
    .record({ total: fc.integer({ min: 0, max: 20 }), extra: fc.nat(20) })
    .map(({ total, extra }) => ({ total, caught: Math.min(total, extra) }));
  fc.assert(
    fc.property(fc.array(property, { maxLength: 4 }), fc.array(exploit, { maxLength: 4 }), mutation, (props, exploits, mut) => {
      const expected =
        props.every((p) => p.passed && p.runs >= 10000) &&
        exploits.every((e) => e.original === 'attacked' && e.risen === 'blocked') &&
        mut.total > 0 &&
        mut.caught / mut.total >= 0.8;
      assert.equal(computeVerdict(props, exploits, mut), expected);
    }),
    { numRuns: 3000 }
  );
});

test('verdict boundaries: 4 of 5 mutants is enough, 3 of 5 is not, 0 of 0 is not', () => {
  const ok = [{ passed: true, runs: 10000 }];
  assert.equal(computeVerdict(ok, [], { total: 5, caught: 4 }), true);
  assert.equal(computeVerdict(ok, [], { total: 5, caught: 3 }), false);
  assert.equal(computeVerdict(ok, [], { total: 0, caught: 0 }), false);
  assert.equal(computeVerdict([{ passed: true, runs: 9999 }], [], { total: 5, caught: 5 }), false);
});

test('parseTap reads passing and failing tests with their details', () => {
  const tap = [
    'TAP version 13',
    '# Subtest: first',
    'ok 1 - first',
    '  ---',
    '  duration_ms: 1.2',
    '  ...',
    '# Subtest: second',
    'not ok 2 - second',
    '  ---',
    '  error: |-',
    '    Property failed after 5 tests',
    '    Counterexample: [1,2]',
    '  ...',
    '1..2',
    '# tests 2',
  ].join('\n');
  const [first, second] = parseTap(tap);
  assert.deepEqual([first.name, first.passed], ['first', true]);
  assert.deepEqual([second.name, second.passed], ['second', false]);
  assert.match(second.details, /Counterexample: \[1,2\]/);
});

const ORIGINAL = `'use strict';
module.exports = function describe(a, b) {
  if (a === '__proto__') Object.prototype.polluted = 'yes';
  if (a < 0 && b < 0) return 'both negative';
  if (a < b) return 'less';
  if (a > b) return 'more';
  return a === b ? 'same' : 'none';
};
`;
const CLEAN = ORIGINAL.replace("  if (a === '__proto__') Object.prototype.polluted = 'yes';\n", '');
const WRONG = CLEAN.replace("return 'more'", "return 'less'");

const ARBITRARIES = `'use strict';
const fc = require('fast-check');
module.exports = { default: fc.tuple(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -3, max: 3 })) };
`;
const EXPLOITS = `'use strict';
module.exports = [
  {
    id: 'proto-key',
    cve: 'CVE-0000-0000',
    description: 'a key of __proto__ pollutes Object.prototype',
    run: (impl) => impl('__proto__', 1),
    succeeded: () => ({}).polluted === 'yes',
  },
];
`;

/** Builds a repo with one crypt folder that already has its "original" installed. */
function fixtureRepo(folder, { original, risen, exploits }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'necro-prove-'));
  fs.mkdirSync(path.join(root, '.kiro'));
  const crypt = path.join(root, 'crypt', folder);
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(crypt, file)), { recursive: true });
    fs.writeFileSync(path.join(crypt, file), text);
  };
  write(path.join('node_modules', 'original', 'package.json'), JSON.stringify({ name: 'original', version: '1.0.0', main: 'index.js' }));
  write(path.join('node_modules', 'original', 'index.js'), original);
  write(path.join('risen', 'index.js'), risen);
  write(path.join('test', 'equivalence.test.js'), HARNESS);
  write(path.join('test', 'arbitraries.js'), ARBITRARIES);
  write(path.join('test', 'exploits.js'), exploits ?? 'module.exports = [];\n');
  return root;
}

const readReport = (root, folder) => JSON.parse(fs.readFileSync(path.join(root, 'site', 'data', 'proofs', `${folder}.json`), 'utf8'));
const readIndex = (root) => JSON.parse(fs.readFileSync(path.join(root, 'site', 'data', 'proofs', 'index.json'), 'utf8'));

test('prove: a risen copy identical to the original passes', async () => {
  const folder = 'fixture-same';
  const original = CLEAN;
  const root = fixtureRepo(folder, { original, risen: original });
  const text = await prove({ name: folder }, { repoRoot: root });
  const report = readReport(root, folder);
  assert.equal(report.passed, true, text);
  assert.equal(report.version, '1.0.0');
  assert.deepEqual(report.properties, [{ name: 'default', runs: 10000, passed: true, counterexample: null }]);
  assert.deepEqual(report.exploits, []);
  assert.equal(report.mutation.runs, 2000);
  assert.equal(report.mutation.seed, 42);
  assert.ok(report.mutation.total >= 5);
  assert.ok(report.mutation.score >= 0.8, JSON.stringify(report.mutation));
  assert.deepEqual(readIndex(root).packages, [folder]);
  assert.match(text, /RISEN/);
});

test('prove: a deliberately wrong risen copy fails with a counterexample', async () => {
  const folder = 'fixture-wrong';
  const root = fixtureRepo(folder, { original: CLEAN, risen: WRONG });
  const text = await prove({ name: folder }, { repoRoot: root });
  const report = readReport(root, folder);
  assert.equal(report.passed, false);
  assert.equal(report.properties[0].passed, false);
  assert.match(report.properties[0].counterexample, /Counterexample|return values differ/);
  assert.match(text, /NOT RISEN/);
});

test('prove: an exploit that works on the original and is fixed in the risen copy passes', async () => {
  const folder = 'fixture-fixed';
  const root = fixtureRepo(folder, { original: ORIGINAL, risen: CLEAN, exploits: EXPLOITS });
  const text = await prove({ name: folder }, { repoRoot: root });
  const report = readReport(root, folder);
  assert.deepEqual(report.exploits, [{ id: 'proto-key', cve: 'CVE-0000-0000', original: 'attacked', risen: 'blocked' }], text);
  assert.equal(report.passed, true, text);
});

test('prove: an exploit that still works on the risen copy fails the proof', async () => {
  const folder = 'fixture-unfixed';
  const root = fixtureRepo(folder, { original: ORIGINAL, risen: ORIGINAL, exploits: EXPLOITS });
  await prove({ name: folder }, { repoRoot: root });
  const report = readReport(root, folder);
  assert.equal(report.exploits[0].risen, 'attacked');
  assert.equal(report.passed, false);
});

test('prove: an exploit that does not work on the original is "not reproduced" and fails', async () => {
  const folder = 'fixture-noexploit';
  const root = fixtureRepo(folder, { original: CLEAN, risen: CLEAN, exploits: EXPLOITS });
  await prove({ name: folder }, { repoRoot: root });
  const report = readReport(root, folder);
  assert.equal(report.exploits[0].original, 'not reproduced');
  assert.equal(report.passed, false);
});

test('prove: an unknown crypt folder gives a clear error', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'necro-prove-'));
  await assert.rejects(prove({ name: 'nothing-here' }, { repoRoot: root }), /Run autopsy/);
  await assert.rejects(prove({ name: '../evil' }, { repoRoot: root }), /not a valid npm package name/);
});

test('exploit runner reports prototype changes even when succeeded() says false', () => {
  const root = fixtureRepo('fixture-runner', {
    original: CLEAN,
    risen: CLEAN,
    exploits: `module.exports = [{ id: 'x', cve: 'c', description: 'd', run: () => { Array.prototype.sneaky = 1; }, succeeded: () => false }];\n`,
  });
  // The exploit changes a prototype, so it runs in a child process, never in the test process.
  const runner = path.join(__dirname, '..', 'lib', 'exploit-runner.js');
  const out = execFileSync(process.execPath, [runner, path.join(root, 'crypt', 'fixture-runner'), 'risen', '0'], { encoding: 'utf8' });
  const result = JSON.parse(out.trim().split(/\r?\n/).pop());
  assert.equal(result.attacked, true);
  assert.deepEqual(result.pollution, ['Array.prototype gained "sneaky"']);
});