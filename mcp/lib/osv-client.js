'use strict';

const { fetchJson } = require('./http');

const OSV_QUERY = 'https://api.osv.dev/v1/query';
const MAX_PAGES = 10;

/**
 * Asks OSV which vulnerabilities affect one version of an npm package.
 * @param {string} name
 * @param {string} version
 * @param {object} [options] Passed to fetchJson (fetch, timeoutMs, retryDelayMs).
 * @returns {Promise<{ id: string, aliases: string[], summary: string }[]>}
 */
async function queryVulns(name, version, options = {}) {
  const vulns = [];
  let pageToken;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = { package: { name, ecosystem: 'npm' }, version };
    if (pageToken) body.page_token = pageToken;
    const answer = await fetchJson(OSV_QUERY, {
      ...options,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    });
    for (const vuln of answer.vulns ?? []) {
      vulns.push({
        id: vuln.id,
        aliases: vuln.aliases ?? [],
        summary: vuln.summary ?? '',
      });
    }
    pageToken = answer.next_page_token;
    if (!pageToken) break;
  }
  return vulns;
}

module.exports = { queryVulns };
