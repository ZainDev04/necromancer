#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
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

const PASS_PROJECT_ROOT = 'Pass projectRoot: the absolute path of the project folder open in Kiro.';

/**
 * Checks that `candidate` is an absolute path to an existing folder that looks like a project.
 * @param {string} candidate
 * @param {string} source Where the path came from, for the error message.
 * @returns {string}
 */
function checkProjectRoot(candidate, source) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) {
    throw new Error(`${source} must be an absolute path to the project folder, got: ${candidate}`);
  }
  let isDirectory = false;
  try {
    isDirectory = fs.statSync(candidate).isDirectory();
  } catch {
    // Treated as missing below.
  }
  if (!isDirectory) throw new Error(`${source} is not an existing folder: ${candidate}`);
  if (!fs.existsSync(path.join(candidate, 'package.json')) && !fs.existsSync(path.join(candidate, '.kiro'))) {
    throw new Error(`${source} is not a project folder (no package.json or .kiro inside): ${candidate}`);
  }
  return path.resolve(candidate);
}

/** True when `dir` is inside a ".kiro/powers" folder. */
function isInsidePowers(dir) {
  const parts = path.resolve(dir).split(path.sep).map((part) => part.toLowerCase());
  return parts.some((part, i) => part === '.kiro' && parts[i + 1] === 'powers');
}

/** True when two paths name the same folder. */
function samePath(a, b) {
  const normalize = (p) => {
    let real = path.resolve(p);
    try {
      real = fs.realpathSync(real);
    } catch {
      // Keep the resolved path.
    }
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return normalize(a) === normalize(b);
}

/**
 * Finds the user's project folder. Order: the projectRoot input, the first file:// root
 * from the MCP client, then the repository above the working directory (never the home
 * folder and never a folder inside .kiro/powers).
 * @param {{ projectRoot?: string, listRoots?: () => Promise<string[]>, cwd?: string, home?: string }} options
 *   `listRoots` returns the client's root URIs; leave it out if the client has no roots.
 * @returns {Promise<string>}
 */
async function resolveProjectRoot({ projectRoot, listRoots, cwd = process.cwd(), home = os.homedir() }) {
  if (projectRoot !== undefined) return checkProjectRoot(projectRoot, 'projectRoot');

  if (listRoots) {
    let uris = [];
    try {
      uris = (await listRoots()) || [];
    } catch (error) {
      log('could not list client roots:', error instanceof Error ? error.message : String(error));
    }
    const fileUri = uris.find((uri) => typeof uri === 'string' && uri.startsWith('file://'));
    if (fileUri) return checkProjectRoot(fileURLToPath(fileUri), 'The client root');
  }

  if (isInsidePowers(cwd)) throw new Error(PASS_PROJECT_ROOT);
  let root;
  try {
    root = findRepoRoot(cwd);
  } catch {
    throw new Error(PASS_PROJECT_ROOT);
  }
  if (samePath(root, home) || isInsidePowers(root)) throw new Error(PASS_PROJECT_ROOT);
  return root;
}

const projectRootInput = z
  .string()
  .optional()
  .describe('Absolute path of the project folder open in Kiro. Always pass it.');

/**
 * Wraps a tool handler so that any failure becomes an MCP error result.
 * @param {string} toolName
 * @param {(input: any, context: { repoRoot: string }) => Promise<string>} handler
 * @param {() => (() => Promise<string[]>) | undefined} [getListRoots] Returns the client's roots lister, if it supports roots.
 */
function safeTool(toolName, handler, getListRoots = () => undefined) {
  return async (input) => {
    try {
      const { projectRoot, ...rest } = input || {};
      const repoRoot = await resolveProjectRoot({ projectRoot, listRoots: getListRoots() });
      const text = await handler(rest, { repoRoot });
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
  const getListRoots = () =>
    server.server.getClientCapabilities()?.roots
      ? async () => (await server.server.listRoots()).roots.map((root) => root.uri)
      : undefined;

  server.registerTool(
    'graveyard_scan',
    {
      description:
        'Scans a package.json for dead and haunted dependencies and writes site/data/graveyard.json.',
      inputSchema: {
        projectRoot: projectRootInput,
        manifestPath: z
          .string()
          .default('demo/haunted-app/package.json')
          .describe('Path to the package.json to scan, relative to the repository root'),
      },
    },
    safeTool('graveyard_scan', graveyardScan, getListRoots)
  );

  server.registerTool(
    'autopsy',
    {
      description:
        'Downloads a dead package into crypt/<package>/ and writes its starter spec and test harness.',
      inputSchema: {
        projectRoot: projectRootInput,
        name: packageName,
        version: z.string().optional().describe('Version to download; the latest version if omitted'),
        refresh: z.boolean().optional().describe('Refresh an existing crypt folder without touching risen code or tests'),
      },
    },
    safeTool('autopsy', autopsy, getListRoots)
  );

  server.registerTool(
    'prove',
    {
      description:
        'Runs the equivalence tests, exploits and mutants for a risen package and writes its proof report.',
      inputSchema: { projectRoot: projectRootInput, name: packageName },
    },
    safeTool('prove', prove, getListRoots)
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

module.exports = { createServer, findRepoRoot, resolveProjectRoot };
