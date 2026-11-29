'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { isValidPackageName, toFolderName, fromFolderName } = require('../lib/crypt-name');

const part = fc.stringMatching(/^[a-z0-9~-][a-z0-9._~-]{0,20}$/);
const scope = part.filter((s) => !s.includes('__') && !s.endsWith('_'));
const plainName = part;
const scopedName = fc.tuple(scope, part).map(([s, n]) => `@${s}/${n}`);
const anyName = fc.oneof(plainName, scopedName);

// P3: Crypt folder names
test('P3: folder name round-trips and has no slash', () => {
  fc.assert(
    fc.property(anyName, (name) => {
      const folder = toFolderName(name);
      assert.ok(!folder.includes('/'));
      assert.equal(fromFolderName(folder), name);
    }),
    { numRuns: 1000 }
  );
});

test('scoped name becomes @scope__name', () => {
  assert.equal(toFolderName('@babel/core'), '@babel__core');
  assert.equal(fromFolderName('@babel__core'), '@babel/core');
  assert.equal(toFolderName('lodash.set'), 'lodash.set');
});

test('invalid names are rejected', () => {
  for (const bad of ['', 'Upper', '.hidden', '_private', '../x', 'a/b', '@scope', '@s/', 'a b', 'x'.repeat(215), 42, null]) {
    assert.equal(isValidPackageName(bad), false, String(bad));
    assert.throws(() => toFolderName(bad));
  }
});

test('a scope containing "__" is refused because it could not be reversed', () => {
  assert.throws(() => toFolderName('@a__b/c'), /could not be turned back/);
  assert.throws(() => toFolderName('@a_/c'), /could not be turned back/);
});
