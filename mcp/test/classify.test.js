'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const { yearsSinceRelease, classify, sortRecords } = require('../lib/classify');

const NOW = new Date('2026-11-24T10:00:00.000Z');
const pastDate = fc.date({ min: new Date('1990-01-01'), max: NOW, noInvalidDate: true });

// P1: Classification
test('P1: status follows vulns, then deprecation, then age', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ id: fc.string() }), { maxLength: 4 }),
      fc.option(fc.string(), { nil: null }),
      fc.integer({ min: 0, max: 40 }),
      (vulns, deprecated, years) => {
        const status = classify({ vulns, deprecated, yearsSinceRelease: years });
        assert.equal(status === 'haunted', vulns.length > 0);
        if (vulns.length === 0) {
          assert.equal(status === 'dead', typeof deprecated === 'string' || years >= 3);
        }
        assert.ok(['haunted', 'dead', 'alive'].includes(status));
      }
    ),
    { numRuns: 1000 }
  );
});

test('classify treats unknown age as not old', () => {
  assert.equal(classify({ vulns: [], deprecated: null, yearsSinceRelease: null }), 'alive');
});

// P2: Years since release
test('P2: years are a non-negative integer and never grow for a later release', () => {
  fc.assert(
    fc.property(pastDate, pastDate, (a, b) => {
      const [earlier, later] = a <= b ? [a, b] : [b, a];
      const yearsEarlier = yearsSinceRelease(earlier, NOW);
      const yearsLater = yearsSinceRelease(later, NOW);
      assert.ok(Number.isInteger(yearsEarlier) && yearsEarlier >= 0);
      assert.ok(Number.isInteger(yearsLater) && yearsLater >= 0);
      assert.ok(yearsLater <= yearsEarlier);
    }),
    { numRuns: 1000 }
  );
});

test('years since release: known values and bad input', () => {
  assert.equal(yearsSinceRelease('2016-08-13T00:00:00.000Z', NOW), 10);
  assert.equal(yearsSinceRelease('2026-01-01T00:00:00.000Z', NOW), 0);
  assert.equal(yearsSinceRelease('2030-01-01T00:00:00.000Z', NOW), 0);
  assert.throws(() => yearsSinceRelease('not a date', NOW), /Invalid release date/);
});

// P6: Sorting
test('P6: haunted, then dead, then alive, downloads never increase within a status', () => {
  const order = { haunted: 0, dead: 1, alive: 2 };
  const record = fc.record({
    name: fc.string(),
    status: fc.constantFrom('haunted', 'dead', 'alive'),
    weeklyDownloads: fc.option(fc.nat(), { nil: null }),
  });
  fc.assert(
    fc.property(fc.array(record, { maxLength: 30 }), (records) => {
      const copy = [...records];
      const sorted = sortRecords(records);
      assert.deepEqual(records, copy, 'input must not change');
      assert.equal(sorted.length, records.length);
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        assert.ok(order[prev.status] <= order[cur.status]);
        if (prev.status === cur.status) {
          assert.ok((prev.weeklyDownloads ?? 0) >= (cur.weeklyDownloads ?? 0));
        }
      }
    }),
    { numRuns: 1000 }
  );
});
