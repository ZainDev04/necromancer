'use strict';

const semver = require('semver');
const { fetchJson } = require('./http');

const REGISTRY = 'https://registry.npmjs.org';
const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week';

/**
 * Fetches the full registry document for a package.
 * @param {string} name
 * @param {object} [options] Passed to fetchJson (fetch, timeoutMs, retryDelayMs).
 */
function fetchPackument(name, options) {
  // Scoped names need the slash encoded: @scope/name -> @scope%2Fname
  return fetchJson(`${REGISTRY}/${name.replace('/', '%2F')}`, options);
}

/**
 * Fetches the download count for the last 7 days.
 * @param {string} name
 * @param {object} [options]
 * @returns {Promise<number>}
 */
async function fetchWeeklyDownloads(name, options) {
  const body = await fetchJson(`${DOWNLOADS}/${name}`, options);
  if (typeof body.downloads !== 'number') {
    throw new Error(`Download count for ${name} was missing from the npm answer`);
  }
  return body.downloads;
}

/**
 * Picks the version to inspect: an exact version as it is, otherwise the
 * highest published version that satisfies the range, otherwise the latest.
 * @param {string} range
 * @param {string[]} versions
 * @param {string} latest
 * @returns {string}
 */
function resolveVersion(range, versions, latest) {
  if (semver.valid(range) === range) return range;
  return semver.maxSatisfying(versions, range) ?? latest;
}

/**
 * Reduces a registry document to the facts a Package_Record needs.
 * @param {any} packument
 * @param {string} range
 * @returns {{ resolvedVersion: string, latestVersion: string, lastRelease: string | null, deprecated: string | null }}
 */
function summarizePackument(packument, range) {
  const latestVersion = packument['dist-tags']?.latest;
  if (!latestVersion) {
    throw new Error(`${packument.name ?? 'Package'} has no "latest" version on npm`);
  }
  const versions = Object.keys(packument.versions ?? {});
  const resolvedVersion = resolveVersion(range, versions, latestVersion);
  const deprecated = packument.versions?.[resolvedVersion]?.deprecated;
  return {
    resolvedVersion,
    latestVersion,
    lastRelease: packument.time?.[latestVersion] ?? null,
    // npm treats an empty message as "not deprecated"
    deprecated: typeof deprecated === 'string' && deprecated !== '' ? deprecated : null,
  };
}

module.exports = { fetchPackument, fetchWeeklyDownloads, resolveVersion, summarizePackument };
