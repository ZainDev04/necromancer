#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { isValidPackageName } = require('./lib/crypt-name');
const { graveyardScan } = require('./tools/graveyard-scan');
const { autopsy } = require('./tools/autopsy');
const { prove } = require('./tools/prove');

/** Writes a log line to stderr. Stdout is reserved for MCP messages. */
function log(...args) {
  console.error('[necromancer]', ...args);
}

/**
 * Finds the repository root: the nearest folder above `start` that contains `.kiro`.
 * @param {string} start
 * @returns {string}
 */
function findRepoRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, '.kiro'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not find the repository root (a folder containing .kiro) above ${start}`);
    }
    dir = parent;
  }
}

/**
 * Wraps a tool handler so that any failure becomes an MCP error result.
 * @param {string} toolName
 * @param {(input: any, context: { repoRoot: string }) => Promise<string>} handler
 */
function safeTool(toolName, handler) {
  return async (input) => {
    try {
      const repoRoot = findRepoRoot(process.cwd());
      const text = await handler(input, { repoRoot });
      return { content: [{ type: 'text', text: String(text) }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log(`${toolName} failed: ${message}`);
      return { isError: true, content: [{ type: 'text', text: message }] };
    }
  };
}

const packageName = z
  .string()
  .refine(isValidPackageName, { message: 'Must be a valid npm package name, for example "lodash.set" or "@scope/name".' })
  .describe('npm package name');

/** Builds the MCP server with its three tools registered. */
function createServer() {
  const server = new McpServer({ name: 'necromancer', version: '0.1.0' });

  server.registerTool(
    'graveyard_scan',
    {
      description:
        'Scans a package.json for dead and haunted dependencies and writes site/data/graveyard.json.',
      inputSchema: {
        manifestPath: z
          .string()
          .default('demo/haunted-app/package.json')
          .describe('Path to the package.json to scan, relative to the repository root'),
      },
    },
    safeTool('graveyard_scan', graveyardScan)
  );

  server.registerTool(
    'autopsy',
    {
      description:
        'Downloads a dead package into crypt/<package>/ and writes its starter spec and test harness.',
      inputSchema: {
        name: packageName,
        version: z.string().optional().describe('Version to download; the latest version if omitted'),
        refresh: z.boolean().optional().describe('Refresh an existing crypt folder without touching risen code or tests'),
      },
    },
    safeTool('autopsy', autopsy)
  );

  server.registerTool(
    'prove',
    {
      description:
        'Runs the equivalence tests, exploits and mutants for a risen package and writes its proof report.',
      inputSchema: { name: packageName },
    },
    safeTool('prove', prove)
  );

  return server;
}

async function main() {
  // Anything that logs to stdout would corrupt the MCP stream.
  console.log = console.error;
  console.info = console.error;
  process.on('uncaughtException', (error) => log('uncaught exception:', error));
  process.on('unhandledRejection', (reason) => log('unhandled rejection:', reason));

  const server = createServer();
  await server.connect(new StdioServerTransport());
  log('server ready on stdio');
}

if (require.main === module) {
  main().catch((error) => {
    log('failed to start:', error);
    process.exit(1);
  });
}

module.exports = { createServer, findRepoRoot };
