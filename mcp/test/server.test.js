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

test('unfinished tools return an error result and the server keeps running', async () => {
  const client = await connect();
  try {
    const calls = [
      ['graveyard_scan', {}],
      ['autopsy', { name: 'lodash.set' }],
      ['prove', { name: 'lodash.set' }],
    ];
    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      assert.match(result.content[0].text, /not implemented yet/, name);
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

test('findRepoRoot walks up to the folder containing .kiro', () => {
  assert.equal(findRepoRoot(path.join(repoRoot, 'mcp', 'lib')), repoRoot);
  assert.throws(() => findRepoRoot(path.parse(repoRoot).root), /Could not find the repository root/);
});
