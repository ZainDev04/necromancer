'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { findRepoRoot } = require('../server');

const repoRoot = path.resolve(__dirname, '..', '..');

async function connect() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join('mcp', 'server.js')],
    cwd: repoRoot,
    stderr: 'ignore',
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

test('server lists exactly the three tools with input schemas', async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['autopsy', 'graveyard_scan', 'prove']);
    for (const tool of tools) {
      assert.ok(tool.description.length > 0);
      assert.equal(tool.inputSchema.type, 'object');
    }
    const autopsy = tools.find((t) => t.name === 'autopsy');
    assert.deepEqual(autopsy.inputSchema.required, ['name']);
  } finally {
    await client.close();
  }
});

test('a tool failure returns an error result and the server keeps running', async () => {
  const client = await connect();
  try {
    const calls = [['prove', { name: 'no-such-crypt-folder' }]];
    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      assert.match(result.content[0].text, /Run autopsy/, name);
    }
    // Still alive after the errors.
    const { tools } = await client.listTools();
    assert.equal(tools.length, 3);
  } finally {
    await client.close();
  }
});

test('invalid input is rejected without crashing the server', async () => {
  const client = await connect();
  try {
    const result = await client.callTool({ name: 'prove', arguments: { name: '../evil' } }).catch((e) => e);
    const failed = result instanceof Error || result.isError === true;
    assert.ok(failed);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 3);
  } finally {
    await client.close();
  }
});

test('findRepoRoot finds a user project folder with its own .kiro directory', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'necromancer-project-'));
  try {
    fs.mkdirSync(path.join(project, '.kiro'));
    const nested = path.join(project, 'src', 'deep');
    fs.mkdirSync(nested, { recursive: true });
    const expected = fs.realpathSync(project);
    assert.equal(fs.realpathSync(findRepoRoot(project)), expected);
    assert.equal(fs.realpathSync(findRepoRoot(nested)), expected);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

const fs = require('node:fs');
const os = require('node:os');
const { resolveProjectRoot } = require('../server');

function tempProject(marker = 'package.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'necromancer-root-'));
  if (marker === 'package.json') fs.writeFileSync(path.join(dir, marker), '{}');
  else if (marker) fs.mkdirSync(path.join(dir, marker));
  return dir;
}

test('projectRoot is used when valid', async () => {
  const withPackage = tempProject();
  const withKiro = tempProject('.kiro');
  try {
    assert.equal(await resolveProjectRoot({ projectRoot: withPackage, cwd: os.homedir() }), withPackage);
    assert.equal(await resolveProjectRoot({ projectRoot: withKiro, cwd: os.homedir() }), withKiro);
  } finally {
    fs.rmSync(withPackage, { recursive: true, force: true });
    fs.rmSync(withKiro, { recursive: true, force: true });
  }
});

test('projectRoot must be absolute, existing and a project folder', async () => {
  const empty = tempProject(null);
  try {
    await assert.rejects(resolveProjectRoot({ projectRoot: 'relative/folder' }), /absolute path/);
    await assert.rejects(resolveProjectRoot({ projectRoot: path.join(empty, 'missing') }), /not an existing folder/);
    await assert.rejects(resolveProjectRoot({ projectRoot: empty }), /not a project folder/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('the first file:// client root is used, with the same check', async () => {
  const project = tempProject();
  const empty = tempProject(null);
  try {
    const { pathToFileURL } = require('node:url');
    const roots = async () => ['https://example.com', pathToFileURL(project).href];
    assert.equal(await resolveProjectRoot({ listRoots: roots, cwd: os.homedir() }), project);
    const bad = async () => [pathToFileURL(empty).href];
    await assert.rejects(resolveProjectRoot({ listRoots: bad }), /not a project folder/);
    // A failing roots call falls through to the working directory.
    const failing = async () => { throw new Error('no roots'); };
    assert.equal(await resolveProjectRoot({ listRoots: failing, cwd: repoRoot }), repoRoot);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  }
});

test('the working-directory fallback refuses the home folder and power folders', async () => {
  const home = tempProject('.kiro');
  const power = path.join(home, '.kiro', 'powers', 'installed', 'power');
  fs.mkdirSync(power, { recursive: true });
  try {
    await assert.rejects(resolveProjectRoot({ cwd: home, home }), /Pass projectRoot/);
    await assert.rejects(resolveProjectRoot({ cwd: power, home }), /Pass projectRoot/);
    await assert.rejects(resolveProjectRoot({ cwd: power, home: os.tmpdir() }), /Pass projectRoot/);
    assert.equal(await resolveProjectRoot({ cwd: path.join(repoRoot, 'mcp'), home }), repoRoot);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a tool call with a bad projectRoot returns an error result', async () => {
  const client = await connect();
  try {
    const result = await client.callTool({ name: 'prove', arguments: { name: 'x', projectRoot: 'relative' } });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /absolute path/);
  } finally {
    await client.close();
  }
});

test('findRepoRoot walks up to the folder containing .kiro', () => {
  assert.equal(findRepoRoot(path.join(repoRoot, 'mcp', 'lib')), repoRoot);
  assert.throws(() => findRepoRoot(path.parse(repoRoot).root), /Could not find the repository root/);
});
