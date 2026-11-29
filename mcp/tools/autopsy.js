'use strict';

/**
 * Tool handler for `autopsy`. Plain async function so it can be tested without MCP.
 * @param {object} input
 * @param {{ repoRoot: string }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function autopsy(input, context) {
  throw new Error('autopsy is not implemented yet');
}

module.exports = { autopsy };
