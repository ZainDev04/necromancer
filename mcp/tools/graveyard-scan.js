'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { classify, sortRecords, yearsSinceRelease } = require('../lib/classify');
const { toFolderName } = require('../lib/crypt-name');
const { fetchPackument, fetchWeeklyDownloads, summarizePackument } = require('../lib/npm-client');
const { queryVulns } = require('../lib/osv-client');

const DEFAULT_MANIFEST = 'demo/haunted-app/package.json';
const CONCURRENCY = 5;

/**
 * Resolves a manifest path against the repository root and checks that it
 * stays inside the repository and exists.
 * @param {string} repoRoot
 * @param {string} manifestPath
 * @returns {string}
 */
function resolveManifest(repoRoot, manifestPath) {
  const full = path.resolve(repoRoot, manifestPath);
  const relative = path.relative(repoRoot, full);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`The manifest path must be inside the repository: ${manifestPath}`);
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw new Error(`Manifest not found: ${manifestPath}`);
  }
  return full;
}

/**
 * Reads dependencies and devDependencies of a manifest.
 * @param {string} file
 * @returns {{ project: string, dependencies: { name: string, range: string }[] }}
 */
function readManifest(file) {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${path.basename(file)} as JSON: ${error.message}`);
  }
  const merged = { ...manifest.devDependencies, ...manifest.dependencies };
  const dependencies = Object.entries(merged).map(([name, range]) => ({ name, range: String(range) }));
  return { project: manifest.name ?? path.basename(path.dirname(file)), dependencies };
}

/**
 * True if a passing proof report exists for the package.
 * @param {string} repoRoot
 * @param {string} name
 * @returns {boolean}
 */
function isRisen(repoRoot, name) {
  try {
    const file = path.join(repoRoot, 'site', 'data', 'proofs', `${toFolderName(name)}.json`);
    return JSON.parse(fs.readFileSync(file, 'utf8')).passed === true;
  } catch {
    return false;
  }
}

/**
 * Gathers the facts for one dependency. A failed call is recorded on the
 * record and never thrown.
 * @param {{ name: string, range: string }} dependency
 * @param {{ repoRoot: string, now: Date, http: object }} env
 */
async function scanDependency({ name, range }, { repoRoot, now, http }) {
  const record = {
    name,
    range,
    resolvedVersion: null,
    latestVersion: null,
    lastRelease: null,
    yearsSinceRelease: null,
    weeklyDownloads: null,
    deprecated: null,
    vulns: [],
    status: 'alive',
    risen: false,
    error: null,
  };
  const errors = [];
  const attempt = async (label, step) => {
    try {
      return await step();
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
      return undefined;
    }
  };

  const summary = await attempt('registry', async () => summarizePackument(await fetchPackument(name, http), range));
  if (summary) {
    Object.assign(record, {
      resolvedVersion: summary.resolvedVersion,
      latestVersion: summary.latestVersion,
      lastRelease: summary.lastRelease,
      deprecated: summary.deprecated,
    });
    if (summary.lastRelease) record.yearsSinceRelease = yearsSinceRelease(summary.lastRelease, now);
  }

  const [downloads, vulns] = await Promise.all([
    attempt('downloads', () => fetchWeeklyDownloads(name, http)),
    summary ? attempt('osv', () => queryVulns(name, summary.resolvedVersion, http)) : undefined,
  ]);
  if (downloads !== undefined) record.weeklyDownloads = downloads;
  if (vulns !== undefined) record.vulns = vulns;

  record.status = classify(record);
  record.risen = isRisen(repoRoot, name);
  record.error = errors.length > 0 ? errors.join('; ') : null;
  return record;
}

/**
 * Runs `worker` over `items` with at most `limit` running at once.
 * Results keep the order of `items`.
 */
async function mapWithLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(lanes);
  return results;
}

/** Short text for the tool result. */
function summarize(graveyard, file) {
  const counts = { haunted: 0, dead: 0, alive: 0 };
  for (const record of graveyard.packages) counts[record.status]++;
  const failed = graveyard.packages.filter((r) => r.error).length;
  const lines = [
    `Scanned ${graveyard.packages.length} packages in ${graveyard.project}: ` +
      `${counts.haunted} haunted, ${counts.dead} dead, ${counts.alive} alive.`,
  ];
  if (failed > 0) lines.push(`${failed} package(s) had errors; see the "error" field.`);
  const top = graveyard.packages.filter((r) => r.status === 'haunted').slice(0, 5);
  if (top.length > 0) {
    lines.push('Top haunted:');
    for (const r of top) {
      const ids = r.vulns.map((v) => v.aliases.find((a) => a.startsWith('CVE-')) ?? v.id);
      lines.push(`- ${r.name}@${r.resolvedVersion}: ${r.vulns.length} vulnerabilities (${ids.slice(0, 3).join(', ')})`);
    }
  }
  lines.push(`Written to ${file}`);
  return lines.join('\n');
}

/**
 * Tool handler for `graveyard_scan`. Plain async function so it can be tested without MCP.
 * `context.fetch`, `context.now`, `context.retryDelayMs` and `context.timeoutMs` exist for tests.
 * @param {{ manifestPath?: string }} input
 * @param {{ repoRoot: string, fetch?: typeof fetch, now?: Date, retryDelayMs?: number, timeoutMs?: number }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function graveyardScan(input, context) {
  const { repoRoot } = context;
  const now = context.now ?? new Date();
  const http = { fetch: context.fetch, retryDelayMs: context.retryDelayMs, timeoutMs: context.timeoutMs };

  const manifestFile = resolveManifest(repoRoot, input?.manifestPath ?? DEFAULT_MANIFEST);
  const { project, dependencies } = readManifest(manifestFile);

  const records = await mapWithLimit(dependencies, CONCURRENCY, (dependency) =>
    scanDependency(dependency, { repoRoot, now, http })
  );
  const graveyard = { scannedAt: now.toISOString(), project, packages: sortRecords(records) };

  const outFile = path.join(repoRoot, 'site', 'data', 'graveyard.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(graveyard, null, 2)}\n`);
  return summarize(graveyard, path.relative(repoRoot, outFile));
}

module.exports = { graveyardScan };
