'use strict';

/**
 * lodash.set, rewritten for Necromancer.
 * Behaves like lodash.set 4.3.2 except that it refuses to walk through the
 * keys `__proto__`, `constructor` and `prototype` (CVE-2020-8203).
 * Advisory: https://github.com/advisories/GHSA-p6mc-m468-83gw
 */

const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;

/** Keys that would let a path reach a prototype. */
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const IS_PLAIN_KEY = /^\w*$/;
const IS_DEEP_PATH = /\.|\[(?:[^[\]]*|(["'])(?:(?!\1)[^\\]|\\.)*?\1)\]/;
const LEADING_DOT = /^\./;
/** Groups: 1 = number in brackets, 2 = quote character, 3 = text inside the quotes. */
const PATH_PART = /[^.[\]]+|\[(?:(-?\d+(?:\.\d+)?)|(["'])((?:(?!\2)[^\\]|\\.)*?)\2)\]|(?=(?:\.|\[\])(?:\.|\[\]|$))/g;
const ESCAPE = /\\(\\)?/g;
const UNSIGNED_INTEGER = /^(?:0|[1-9]\d*)$/;

const objectToString = Object.prototype.toString;

/**
 * @param {unknown} value
 * @returns {boolean} True for objects, arrays and functions.
 */
function isObject(value) {
  return Boolean(value) && (typeof value === 'object' || typeof value === 'function');
}

/**
 * @param {unknown} value
 * @returns {boolean} True for symbol primitives and Symbol objects.
 */
function isSymbol(value) {
  return typeof value === 'symbol' || (Boolean(value) && typeof value === 'object' && objectToString.call(value) === '[object Symbol]');
}

/**
 * Turns a path element into a property key. `-0` becomes the string '-0'.
 * @param {unknown} value
 * @returns {string | symbol}
 */
function toKey(value) {
  if (typeof value === 'string' || isSymbol(value)) return /** @type {string | symbol} */ (value);
  const text = value + '';
  return text === '0' && 1 / /** @type {number} */ (value) === -Infinity ? '-0' : text;
}

/**
 * Decides whether `value` names one property (true) or must be parsed as a path (false).
 * A string that looks like a path still counts as one key if `object` has a property of that name.
 * @param {unknown} value
 * @param {object} object
 * @returns {boolean}
 */
function isSingleKey(value, object) {
  if (Array.isArray(value)) return false;
  // Booleans, null and undefined need no check of their own: their text ("true", "null") is a plain key.
  if (typeof value === 'number' || isSymbol(value)) return true;
  return IS_PLAIN_KEY.test(/** @type {string} */ (value)) || !IS_DEEP_PATH.test(/** @type {string} */ (value)) || /** @type {string} */ (value) in Object(object);
}

/**
 * Splits a path string such as `a[0]["b.c"].d` into its keys.
 * @param {unknown} value
 * @returns {string[]}
 */
function parsePath(value) {
  const text = value + '';
  const keys = [];
  if (LEADING_DOT.test(text)) keys.push('');
  for (const match of text.matchAll(PATH_PART)) {
    const [whole, number, quote, quoted] = match;
    // A backslash followed by anything but a backslash is dropped, and a double backslash becomes one.
    keys.push(quote ? quoted.replace(ESCAPE, '$1') : number || whole);
  }
  return keys;
}

/**
 * True if `value` could be an array index. Strings of digits count, and so does `-0`.
 * @param {unknown} value
 * @returns {boolean}
 */
function isArrayIndex(value) {
  const v = /** @type {any} */ (value);
  return (typeof value === 'number' || UNSIGNED_INTEGER.test(v)) && v > -1 && v % 1 === 0 && v < MAX_SAFE_INTEGER;
}

/**
 * Same value test that treats NaN as equal to NaN and -0 as equal to 0.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function sameValueZero(a, b) {
  return a === b || (a !== a && b !== b);
}

/**
 * Assigns unless the property is already an own property with an equal value.
 * That means `set({a: 0}, 'a', -0)` keeps +0. A failed assignment (read-only
 * property, assigning on a primitive) is ignored, as in sloppy-mode code.
 * @param {unknown} target
 * @param {string | symbol} key
 * @param {unknown} value
 */
function assignValue(target, key, value) {
  if (!isObject(target)) return;
  const existing = /** @type {any} */ (target)[key];
  if (Object.hasOwn(/** @type {object} */ (target), key) && sameValueZero(existing, value)) return;
  Reflect.set(/** @type {object} */ (target), key, value);
}

/**
 * Runs JavaScript's own property-key conversion once, so the blocked-key check
 * sees the exact key the assignment will use.
 * @param {unknown} value
 * @returns {string | symbol}
 */
function toPropertyKey(value) {
  return Reflect.ownKeys({ [/** @type {any} */ (value)]: undefined })[0];
}

/**
 * Sets the value at `path` of `object`, creating missing parts: an array where the next key looks
 * like an index, an object otherwise. Changes `object` in place.
 * Paths through `__proto__`, `constructor` or `prototype` stop the walk and change nothing further.
 * @param {any} object The object to change. null, undefined and other non-objects are returned as they are.
 * @param {string | Array<string | number>} path
 * @param {unknown} value
 * @returns {any} `object`
 */
function set(object, path, value) {
  if (!isObject(object)) return object;

  const keys = isSingleKey(path, object) ? [path] : Array.isArray(path) ? path : parsePath(path);
  const lastIndex = keys.length - 1;
  let nested = object;

  for (let index = 0; nested != null && index <= lastIndex; index++) {
    const key = toPropertyKey(toKey(keys[index]));
    if (BLOCKED_KEYS.has(/** @type {string} */ (key))) return object;

    let newValue = value;
    if (index !== lastIndex) {
      const existing = nested[key];
      if (isObject(existing)) newValue = existing;
      else newValue = isArrayIndex(keys[index + 1]) ? [] : {};
    }
    assignValue(nested, key, newValue);
    nested = nested[key];
  }
  return object;
}

module.exports = set;
