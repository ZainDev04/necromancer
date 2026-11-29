'use strict';

const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;
const DEAD_AFTER_YEARS = 3;
const STATUS_ORDER = { haunted: 0, dead: 1, alive: 2 };

/**
 * Whole years between a release date and now. Never negative.
 * @param {string | Date} releaseDate
 * @param {Date} [now]
 * @returns {number}
 */
function yearsSinceRelease(releaseDate, now = new Date()) {
  const released = new Date(releaseDate).getTime();
  if (Number.isNaN(released)) {
    throw new Error(`Invalid release date: ${releaseDate}`);
  }
  const elapsed = now.getTime() - released;
  return Math.max(0, Math.floor(elapsed / MS_PER_YEAR));
}

/**
 * Haunted if any vulnerability is open. Otherwise dead if deprecated or
 * unreleased for 3 or more years. Otherwise alive.
 * @param {{ vulns: unknown[], deprecated: string | null, yearsSinceRelease: number | null }} record
 * @returns {'haunted' | 'dead' | 'alive'}
 */
function classify(record) {
  if (record.vulns.length > 0) return 'haunted';
  if (typeof record.deprecated === 'string') return 'dead';
  if (record.yearsSinceRelease !== null && record.yearsSinceRelease >= DEAD_AFTER_YEARS) return 'dead';
  return 'alive';
}

/**
 * Returns a new list: haunted first, then dead, then alive; within a status,
 * by weekly downloads, highest first. A missing download count counts as 0.
 * @template {{ status: string, weeklyDownloads?: number | null }} T
 * @param {T[]} records
 * @returns {T[]}
 */
function sortRecords(records) {
  return [...records].sort((a, b) => {
    const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (byStatus !== 0) return byStatus;
    return (b.weeklyDownloads ?? 0) - (a.weeklyDownloads ?? 0);
  });
}

module.exports = { yearsSinceRelease, classify, sortRecords, DEAD_AFTER_YEARS };
