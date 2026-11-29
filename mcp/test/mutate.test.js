'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { mutate, pickEvenly, OPERATORS } = require('../lib/mutate');

const byId = Object.fromEntries(Object.values(OPERATORS).map((op) => [op.id, op]));

const FRAGMENTS = [
  '===', '!==', '==', '!=', '<', '>', '<=', '>=', '<<', '>>', '>>>', '=>', '&&', '||', '&&=', '||=', '??',
  '[]', '[ ]', '[1]', '"a === b"', "'x < y'", "'it\\'s <'", '// a === b\n', '/* x && y */', '`a ${b < c} d < e`',
  '`${`${a > b}`}`', '/re<[>]/g', 'a / b', 'return /x&&/', '{', '}', '(', ')', 'a', 'b1', '1', ' ', '\n', '\r\n', '"', "'", '`', '\\', '/', '*',
];
const sourceArb = fc.oneof(
  fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 40 }).map((parts) => parts.join(' ')),
  fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 40 }).map((parts) => parts.join('')),
  fc.string({ maxLength: 60 })
);

/** P4: every mutant differs from the source at exactly one site and applies the operator its id names. */
test('P4: mutants differ at exactly one site, match their operator and are repeatable', () => {
  fc.assert(
    fc.property(sourceArb, (source) => {
      const mutants = mutate(source);
      assert.deepEqual(mutate(source), mutants, 'second call gave a different list');
      let lastOffset = -1;
      for (const mutant of mutants) {
        const op = byId[mutant.id];
        assert.ok(op, `unknown id ${mutant.id}`);
        assert.equal(mutant.operator, `${op.from} to ${op.to}`);
        assert.ok(mutant.offset > lastOffset, 'sites are not in source order');
        lastOffset = mutant.offset;
        assert.equal(source.startsWith(op.from, mutant.offset), true, 'the site does not hold the operator text');
        assert.equal(
          mutant.source,
          source.slice(0, mutant.offset) + op.to + source.slice(mutant.offset + op.from.length),
          'the mutant differs somewhere else'
        );
        const before = source.slice(0, mutant.offset);
        assert.equal(mutant.line, before.split('\n').length);
        assert.equal(mutant.column, mutant.offset - (before.lastIndexOf('\n') + 1) + 1);
      }
    }),
    { numRuns: 2000 }
  );
});

const ids = (source) => mutate(source).map((m) => m.id);

test('each operator M1 to M7 applies to its token', () => {
  assert.deepEqual(ids('a === b'), ['M1']);
  assert.deepEqual(ids('a !== b'), ['M2']);
  assert.deepEqual(ids('a < b'), ['M3']);
  assert.deepEqual(ids('a > b'), ['M4']);
  assert.deepEqual(ids('a && b'), ['M5']);
  assert.deepEqual(ids('a || b'), ['M6']);
  assert.deepEqual(ids('const x = [];'), ['M7']);
});

test('longer operators that contain a mutable one are left alone', () => {
  for (const source of ['a <= b', 'a >= b', 'a << b', 'a >> b', 'a >>> b', 'f = (x) => x', 'a == b', 'a != b', 'a ||= b', 'a &&= b', 'a ?? b', 'x[1]', 'x[ ]']) {
    assert.deepEqual(ids(source), [], source);
  }
});

test('comments, strings, templates and regular expressions are skipped', () => {
  const source = [
    '// a === b',
    '/* c < d */',
    'const s = "a && b" + \'c || d\' + `e > f`;',
    'const r = /a<[>]b/g;',
    'const t = `${x < y} text > more`;',
  ].join('\n');
  const found = mutate(source);
  assert.deepEqual(found.map((m) => m.id), ['M3']);
  assert.equal(found[0].line, 5);
});

test('division is not mistaken for a regular expression', () => {
  assert.deepEqual(ids('const q = a / b; if (q < 1 && c / d > 2) {}'), ['M3', 'M5', 'M4']);
});

test('line and column start at 1', () => {
  const [m] = mutate('x;\n  if (a < b) {}');
  assert.equal(m.line, 2);
  assert.equal(m.column, 9);
});

test('pickEvenly keeps order, spreads picks and respects the cap', () => {
  const items = Array.from({ length: 30 }, (_, i) => i);
  const picked = pickEvenly(items, 12);
  assert.equal(picked.length, 12);
  assert.deepEqual(picked, [...picked].sort((a, b) => a - b));
  assert.equal(picked[0], 0);
  assert.ok(picked[11] >= 25);
  assert.deepEqual(pickEvenly([1, 2, 3], 12), [1, 2, 3]);
});
