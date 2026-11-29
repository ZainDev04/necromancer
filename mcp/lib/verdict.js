'use strict';

const REQUIRED_RUNS = 10000;
const MIN_MUTATION_SCORE = 0.8;

/**
 * Decides whether a package is risen.
 *
 * `passed` is true if and only if every property passed with at least 10,000
 * runs, every exploit is "attacked" on the original and "blocked" on the risen
 * (anything else, including "not reproduced", fails), and caught / total is at
 * least 0.8 with total above 0.
 * @param {{ passed: boolean, runs: number }[]} properties
 * @param {{ original: string, risen: string }[]} exploits
 * @param {{ total: number, caught: number }} mutation
 * @returns {boolean}
 */
function computeVerdict(properties, exploits, mutation) {
  const propertiesOk = properties.every((p) => p.passed === true && p.runs >= REQUIRED_RUNS);
  const exploitsOk = exploits.every((e) => e.original === 'attacked' && e.risen === 'blocked');
  const mutationOk = mutation.total > 0 && mutation.caught / mutation.total >= MIN_MUTATION_SCORE;
  return propertiesOk && exploitsOk && mutationOk;
}

module.exports = { computeVerdict, REQUIRED_RUNS, MIN_MUTATION_SCORE };
