'use strict';
/**
 * One fast-check arbitrary per export. Each arbitrary generates the tuple of
 * arguments for one call, for example fc.tuple(targetArb, pathArb, valueArb).
 * The key `default` means the module itself is the function.
 *
 * Safety: the original lodash.set is vulnerable to prototype pollution, and the
 * equivalence harness calls it in the main process. Every key and path piece
 * below is therefore built from a small alphabet that cannot spell
 * `__proto__`, `constructor` or `prototype`, even after escapes are removed or
 * pieces are joined. Attack inputs live only in exploits.js.
 */
const fc = require('fast-check');

const MAX_DEPTH = 4;

/** Property names that targets and paths share, so that paths often hit existing data. */
const KEYS = [
  'a', 'b', 'c', 'd', '0', '1', '2', '10', '-1', '1.5', '01', 'x y', '',
  'a.b', 'a[0]', 'length', 'toString', 'valueOf',
];
const keyArb = fc.oneof({ weight: 12, arbitrary: fc.constantFrom('a', 'b', 'c', '0', '1') }, { weight: 4, arbitrary: fc.constantFrom(...KEYS) });

/** Values that are stored at the end of a path, or sit inside the target. */
const leafArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constant(NaN),
  fc.constant(-0),
  fc.constant(0),
  fc.constant(true),
  fc.integer({ min: -3, max: 3 }),
  fc.constantFrom('', 'a', 'x y', '1'),
  fc.double({ noNaN: true })
);

/**
 * A nested object or array of at most `depth` levels. About one property in
 * eight is read-only, which makes assignments fail silently in the original.
 * @param {number} depth
 * @returns {import('fast-check').Arbitrary<unknown>}
 */
function container(depth) {
  const child = depth <= 1 ? leafArb : fc.oneof({ weight: 2, arbitrary: leafArb }, { weight: 3, arbitrary: container(depth - 1) });
  const objectArb = fc
    .array(fc.tuple(keyArb, child, fc.integer({ min: 0, max: 7 })), { maxLength: 4 })
    .map((entries) => {
      const object = {};
      for (const [key, value, flag] of entries) {
        Object.defineProperty(object, key, { value, writable: flag !== 0, enumerable: true, configurable: true });
      }
      return object;
    });
  const arrayArb = fc.array(child, { maxLength: 3 });
  return fc.oneof(objectArb, arrayArb);
}

/** The value to store. NaN, -0 and undefined are common because the original treats them specially. */
const valueArb = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(NaN, -0, undefined, 0) },
  { weight: 4, arbitrary: leafArb }
);

const targetArb = fc.oneof(
  { weight: 30, arbitrary: container(MAX_DEPTH) },
  { weight: 1, arbitrary: fc.constantFrom(null, undefined, 0, 5, 'text', true) }
);

/** Pieces of a quoted bracket segment, including escapes and path punctuation. */
const quotedPieceArb = fc.constantFrom('a', 'b', '0', ' ', '.', '[', ']', '\\', '\\\\', '\\"', "\\'", '"', "'", 'x');

const quotedSegmentArb = fc
  .tuple(fc.constantFrom('"', "'"), fc.array(quotedPieceArb, { maxLength: 4 }), fc.constantFrom('"', "'", ''))
  .map(([open, pieces, close]) => `[${open}${pieces.join('')}${close || open}]`);

const bracketNumberArb = fc.constantFrom('0', '1', '2', '10', '-1', '1.5', '-2.25', '01', '1e3', ' 1', '');

const tokenArb = fc.oneof(
  { weight: 4, arbitrary: keyArb },
  { weight: 4, arbitrary: keyArb.map((key) => `.${key}`) },
  { weight: 3, arbitrary: bracketNumberArb.map((n) => `[${n}]`) },
  { weight: 3, arbitrary: quotedSegmentArb },
  { weight: 1, arbitrary: fc.constantFrom('[]', '.', '..', '[', ']', '.[0]', '[0].', '"', '\\') }
);

/** Strings built from tokens, so that dots, brackets, quotes, escapes and numbers all appear. */
const structuredPathArb = fc.array(tokenArb, { maxLength: 6 }).map((tokens) => tokens.join(''));

/** Strings of raw punctuation. The letters are limited to `a` and `b`. */
const rawPathArb = fc
  .array(fc.constantFrom('a', 'b', '0', '1', '.', '[', ']', '"', "'", '\\', ' ', '-'), { maxLength: 8 })
  .map((chars) => chars.join(''));

const stringPathArb = fc.oneof({ weight: 4, arbitrary: structuredPathArb }, { weight: 1, arbitrary: rawPathArb }, { weight: 2, arbitrary: keyArb });

/** Values on both sides of Number.MAX_SAFE_INTEGER, as numbers and as digit strings. They decide whether a key counts as an array index. */
const BOUNDARY_NUMBERS = [9007199254740990, 9007199254740991, 9007199254740992];
const boundaryArb = fc.constantFrom(...BOUNDARY_NUMBERS, ...BOUNDARY_NUMBERS.map(String));

const pathNumberArb = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(0, -0, 1, 2, 3, 10, -1, 1.5, NaN, Infinity, 9007199254740991) },
  { weight: 1, arbitrary: fc.integer({ min: -3, max: 12 }) },
  { weight: 3, arbitrary: boundaryArb }
);

/** Symbols are valid path elements. The tagged object looks like a symbol to Object.prototype.toString. */
const taggedArb = fc.constant({ [Symbol.toStringTag]: 'Symbol' });
const symbolLikeArb = fc.oneof(fc.constantFrom(Symbol('s'), Symbol.for('t')), taggedArb);

/**
 * Objects whose valueOf and toString give different safe keys. The original turns a
 * path element into a key with `value + ''`, which calls valueOf first, so the risen
 * code must do the same.
 */
const twoFacedArb = fc
  .tuple(fc.constantFrom('a', 'b', '0'), fc.constantFrom('c', 'd', '1'))
  .map(([fromValueOf, fromToString]) => ({ valueOf: () => fromValueOf, toString: () => fromToString }));

const pathElementArb = fc.oneof(
  { weight: 6, arbitrary: keyArb },
  { weight: 4, arbitrary: pathNumberArb },
  { weight: 1, arbitrary: symbolLikeArb },
  { weight: 1, arbitrary: twoFacedArb }
);

const arrayPathArb = fc.array(pathElementArb, { maxLength: 5 });

/** Paths that are not strings or arrays: numbers, symbols, booleans, null and undefined. */
const otherPathArb = fc.oneof(pathNumberArb, symbolLikeArb, fc.constantFrom(true, false, null, undefined));

const pathArb = fc.oneof(
  { weight: 8, arbitrary: stringPathArb },
  { weight: 5, arbitrary: arrayPathArb },
  { weight: 1, arbitrary: otherPathArb },
  { weight: 1, arbitrary: taggedArb.map((tagged) => [tagged]) },
  { weight: 1, arbitrary: taggedArb }
);

module.exports = {
  default: fc.tuple(targetArb, pathArb, valueArb),
};
