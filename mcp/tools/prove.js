'use strict';

/**
 * Tool handler for `prove`. Plain async function so it can be tested without MCP.
 * @param {object} input
 * @param {{ repoRoot: string }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function prove(input, context) {
  throw new Error('prove is not implemented yet');
}

module.exports = { prove };
