'use strict';
/**
 * Equivalence harness. Copied here by `autopsy`; refreshed on every autopsy,
 * so do not edit it per package.
 *
 * For every export listed in arbitraries.js it checks, on random arguments,
 * that the original and the risen package return the same value (or throw the
 * same kind of error) and leave their arguments in the same state.
 *
 * Environment:
 *   NECRO_RUNS  runs per property (default 10000)
 *   NECRO_IMPL  path of the risen module (default ../risen)
 *   NECRO_SEED  fixed seed, to reproduce a failure
 *
 * This file never loads exploits.js, so the original is never called with an attack input.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fc = require('fast-check');

const DEFAULT_RUNS = 10000;

/**
 * Deep clone that keeps -0, NaN, undefined, holes in arrays, shared references
 * and cycles. `structuredClone` is not used because it drops prototypes and
 * rejects functions.
 * @param {unknown} value
 * @param {Map<object, object>} [seen]
 * @returns {unknown}
 */
function deepClone(value, seen = new Map()) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (typeof value === 'function') return value;
  if (seen.has(value)) return seen.get(value);

  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) {
    const copy = new RegExp(value.source, value.flags);
    copy.lastIndex = value.lastIndex;
    return copy;
  }
  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [key, item] of value) copy.set(deepClone(key, seen), deepClone(item, seen));
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const item of value) copy.add(deepClone(item, seen));
    return copy;
  }

  const copy = Array.isArray(value) ? new Array(value.length) : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if ('value' in descriptor) descriptor.value = deepClone(descriptor.value, seen);
    Object.defineProperty(copy, key, descriptor);
  }
  return copy;
}

/**
 * Calls `fn` and records what happened, so that a thrown error counts as a result.
 * @param {Function} fn
 * @param {unknown[]} args
 */
function outcome(fn, args) {
  try {
    return { threw: false, value: fn(...args) };
  } catch (error) {
    return { threw: true, error: { name: error?.name, message: error?.message } };
  }
}

/** Picks the function for an export name; `default` is the module itself. */
function pick(mod, exportName) {
  const fn = exportName === 'default' ? mod : mod[exportName];
  assert.equal(typeof fn, 'function', `export "${exportName}" is not a function`);
  return fn;
}

const cryptDir = path.join(__dirname, '..');
const original = require(path.join(cryptDir, 'node_modules', 'original'));
const risenPath = process.env.NECRO_IMPL ? path.resolve(process.env.NECRO_IMPL) : path.join(cryptDir, 'risen');
const arbitraries = require('./arbitraries');
const runs = Number.parseInt(process.env.NECRO_RUNS ?? '', 10) || DEFAULT_RUNS;
const seed = process.env.NECRO_SEED === undefined ? undefined : Number.parseInt(process.env.NECRO_SEED, 10);

for (const exportName of Object.keys(arbitraries)) {
  test(exportName, () => {
    const risen = require(risenPath);
    const originalFn = pick(original, exportName);
    const risenFn = pick(risen, exportName);

    const property = fc.property(arbitraries[exportName], (args) => {
      const forOriginal = deepClone(args);
      const forRisen = deepClone(args);
      const expected = outcome(originalFn, forOriginal);
      const actual = outcome(risenFn, forRisen);
      assert.deepStrictEqual(actual, expected, 'return values differ');
      assert.deepStrictEqual(forRisen, forOriginal, 'arguments differ after the call');
    });

    // fast-check prints the shrunk counterexample and the seed when this throws.
    fc.assert(property, { numRuns: runs, ...(seed === undefined ? {} : { seed }) });
  });
}
