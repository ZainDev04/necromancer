'use strict';
/**
 * One fast-check arbitrary per export. Each arbitrary generates the tuple of
 * arguments for one call, for example fc.tuple(targetArb, pathArb, valueArb).
 * The key `default` means the module itself is the function.
 */
const fc = require('fast-check');

/** Placeholder: generating a value fails until Kiro writes the real arbitrary. */
const todo = (exportName) =>
  fc.constant(null).map(() => {
    throw new Error(`TODO: Kiro writes generators for ${exportName}`);
  });

module.exports = {
  "default": todo("default"),
};
