'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { autopsy } = require('../tools/autopsy');
const { listExports } = require('../lib/list-exports');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

/** Answers registry and OSV calls from recorded responses. */
async function fakeFetch(url) {
  const body = String(url).includes('api.osv.dev') ? fixture('osv-lodash.set-4.3.2.json') : fixture('registry-lodash.set.json');
  return { ok: true, status: 200, json: async () => JSON.parse(body) };
}

/** Stands in for `npm install`: writes a tiny "original" into node_modules. */
async function fakeInstall(cryptDir) {
  const dir = path.join(cryptDir, 'node_modules', 'original');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'lodash.set', license: 'MIT' }));
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT License\nCopyright John-David Dalton\n');
  fs.writeFileSync(path.join(dir, 'index.js'), 'function set() {}\nset.helper = function () {};\nset.notAFunction = 1;\nmodule.exports = set;\n');
}

function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'necro-autopsy-'));
  fs.mkdirSync(path.join(root, '.kiro'));
  return root;
}

const context = (repoRoot) => ({ repoRoot, fetch: fakeFetch, install: fakeInstall, retryDelayMs: 0 });

test('listExports reports the default function and function keys only', async () => {
  const root = tempRepo();
  const crypt = path.join(root, 'crypt', 'x');
  await fakeInstall(crypt);
  const { defaultIsFunction, functionKeys } = await listExports(crypt);
  assert.equal(defaultIsFunction, true);
  assert.ok(functionKeys.includes('helper'));
  assert.ok(!functionKeys.includes('notAFunction'));
});

test('autopsy creates the crypt folder and the spec skeleton', async () => {
  const root = tempRepo();
  const text = await autopsy({ name: 'lodash.set', version: '4.3.2' }, context(root));
  const crypt = path.join(root, 'crypt', 'lodash.set');

  const manifest = JSON.parse(fs.readFileSync(path.join(crypt, 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies.original, 'npm:lodash.set@4.3.2');
  assert.ok(manifest.devDependencies['fast-check']);

  for (const file of ['test/equivalence.test.js', 'test/arbitraries.js', 'test/exploits.js', 'risen/.gitkeep']) {
    assert.ok(fs.existsSync(path.join(crypt, ...file.split('/'))), file);
  }
  const arbitraries = fs.readFileSync(path.join(crypt, 'test', 'arbitraries.js'), 'utf8');
  assert.match(arbitraries, /"default": todo\("default"\)/);
  assert.match(arbitraries, /"helper": todo\("helper"\)/);
  const exploits = require(path.join(crypt, 'test', 'exploits.js'));
  assert.equal(exploits.length, 1);
  assert.equal(exploits[0].cve, 'CVE-2020-8203');
  assert.throws(() => exploits[0].run(), /TODO/);

  const spec = fs.readFileSync(path.join(root, '.kiro', 'specs', 'resurrect-lodash.set', 'requirements.md'), 'utf8');
  for (const heading of ['Behaviours of the original', 'Security change', 'Behaviours found by testing']) {
    assert.match(spec, new RegExp(`## ${heading}`));
  }
  assert.match(spec, /Licence: MIT/);
  assert.match(spec, /CVE-2020-8203/);
  assert.match(text, /Created crypt/);
  assert.match(text, /Next steps:\n1\./);
  assert.ok(fs.existsSync(path.join(root, '.kiro', 'specs', 'resurrect-lodash.set', '.config.kiro')));
});

test('autopsy on an existing folder keeps Kiro files and refreshes the harness', async () => {
  const root = tempRepo();
  await autopsy({ name: 'lodash.set', version: '4.3.2' }, context(root));
  const crypt = path.join(root, 'crypt', 'lodash.set');
  const specFile = path.join(root, '.kiro', 'specs', 'resurrect-lodash.set', 'requirements.md');

  fs.mkdirSync(path.join(crypt, 'risen'), { recursive: true });
  fs.writeFileSync(path.join(crypt, 'risen', 'index.js'), '// risen\n');
  fs.writeFileSync(path.join(crypt, 'test', 'arbitraries.js'), '// mine\n');
  fs.writeFileSync(path.join(crypt, 'test', 'exploits.js'), '// mine\n');
  fs.writeFileSync(specFile, 'my spec\n');
  fs.writeFileSync(path.join(crypt, 'test', 'equivalence.test.js'), '// stale\n');
  fs.writeFileSync(path.join(crypt, 'package.json'), '{}');

  const text = await autopsy({ name: 'lodash.set', version: '4.3.2', refresh: true }, context(root));

  assert.equal(fs.readFileSync(path.join(crypt, 'risen', 'index.js'), 'utf8'), '// risen\n');
  assert.equal(fs.readFileSync(path.join(crypt, 'test', 'arbitraries.js'), 'utf8'), '// mine\n');
  assert.equal(fs.readFileSync(path.join(crypt, 'test', 'exploits.js'), 'utf8'), '// mine\n');
  assert.equal(fs.readFileSync(specFile, 'utf8'), 'my spec\n');
  assert.match(fs.readFileSync(path.join(crypt, 'test', 'equivalence.test.js'), 'utf8'), /Equivalence harness/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(crypt, 'package.json'), 'utf8')).dependencies.original, 'npm:lodash.set@4.3.2');
  assert.match(text, /Refreshed crypt/);
});

test('autopsy rejects bad names and unknown versions', async () => {
  const root = tempRepo();
  await assert.rejects(autopsy({ name: '../evil' }, context(root)), /not a valid npm package name/);
  await assert.rejects(autopsy({ name: 'lodash.set', version: '9.9.9' }, context(root)), /no version 9.9.9/);
  await assert.rejects(autopsy({ name: 'lodash.set', version: '^4.0.0' }, context(root)), /exact version/);
  assert.ok(!fs.existsSync(path.join(root, 'crypt')));
});

test('autopsy uses the latest version when none is given', async () => {
  const root = tempRepo();
  await autopsy({ name: 'lodash.set' }, context(root));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'crypt', 'lodash.set', 'package.json'), 'utf8'));
  assert.equal(manifest.dependencies.original, 'npm:lodash.set@4.3.2');
});
