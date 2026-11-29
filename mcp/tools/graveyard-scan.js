'use strict';

/**
 * Tool handler for `graveyard_scan`. Plain async function so it can be tested without MCP.
 * @param {object} input
 * @param {{ repoRoot: string }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function graveyardScan(input, context) {
  throw new Error('graveyard_scan is not implemented yet');
}

module.exports = { graveyardScan };
