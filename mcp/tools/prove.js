'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { isValidPackageName, toFolderName } = require('../lib/crypt-name');
const { mutate, pickEvenly } = require('../lib/mutate');
const { computeVerdict, REQUIRED_RUNS } = require('../lib/verdict');

const EXPLOIT_RUNNER = path.join(__dirname, '..', 'lib', 'exploit-runner.js');
const HARNESS_TIMEOUT_MS = 10 * 60 * 1000;
const EXPLOIT_TIMEOUT_MS = 30 * 1000;
const MUTANT_TIMEOUT_MS = 60 * 1000;
const MUTANT_RUNS = 2000;
/** Fixed so that the same code always gives the same mutation result. */
const MUTANT_SEED = 42;
const MAX_MUTANTS = 12;
const MUTANT_CONCURRENCY = 4;
const MAX_COUNTEREXAMPLE_CHARS = 3000;
/** Lets a crypt folder without its own node_modules (a test fixture) find fast-check. */
const OWN_NODE_MODULES = path.join(__dirname, '..', '..', 'node_modules');

/**
 * Stops a process and everything it started. `node --test` starts a child per
 * test file, and a mutant with an endless loop must not be left running.
 * @param {import('node:child_process').ChildProcess} child
 */
function killTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

/**
 * Runs a process with a timeout.
 * @param {string[]} args Arguments for node.
 * @param {{ cwd: string, env?: Record<string, string>, timeoutMs: number }} options
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean }>}
 */
function runNode(args, { cwd, env = {}, timeoutMs }) {
  return new Promise((resolve) => {
    const childEnv = { ...process.env, ...env };
    // Inside a node:test run this variable would make the child `node --test` skip its files.
    delete childEnv.NODE_TEST_CONTEXT;
    for (const key of Object.keys(childEnv)) if (childEnv[key] === undefined) delete childEnv[key];
    childEnv.NODE_PATH = [childEnv.NODE_PATH, OWN_NODE_MODULES].filter(Boolean).join(path.delimiter);
    const child = spawn(process.execPath, args, {
      cwd,
      env: childEnv,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    const finish = (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    };
    child.on('error', (error) => {
      stderr += error.message;
      finish(null);
    });
    child.on('close', finish);
  });
}

/**
 * Reads the TAP output of `node --test` into one result per top-level test.
 * @param {string} tap
 * @returns {{ name: string, passed: boolean, details: string }[]}
 */
function parseTap(tap) {
  const results = [];
  let current = null;
  for (const line of tap.split(/\r?\n/)) {
    const match = /^(not )?ok \d+ - (.*?)(?: # (?:SKIP|TODO).*)?$/.exec(line);
    if (match) {
      current = { name: match[2], passed: !match[1], details: [] };
      results.push(current);
    } else if (current && /^\s/.test(line)) {
      current.details.push(line);
    } else if (!line.startsWith('# Subtest')) {
      current = null;
    }
  }
  return results.map((r) => ({ name: r.name, passed: r.passed, details: dedent(r.details).slice(0, MAX_COUNTEREXAMPLE_CHARS) }));
}

/** Removes the indentation shared by all non-empty lines. */
function dedent(lines) {
  const indents = lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(cut)).join('\n').trim();
}

/** Runs the equivalence harness and returns the per-property results. */
async function runHarness(cryptDir, { runs, impl, seed, timeoutMs }) {
  const env = { NECRO_RUNS: String(runs) };
  if (impl) env.NECRO_IMPL = impl;
  if (seed !== undefined) env.NECRO_SEED = String(seed);
  // A seed or implementation left over in the caller's environment must not change the proof.
  const clean = { NECRO_IMPL: undefined, NECRO_SEED: undefined, ...env };
  const run = await runNode(['--test', '--test-reporter=tap', path.join('test', 'equivalence.test.js')], {
    cwd: cryptDir,
    env: clean,
    timeoutMs,
  });
  return { ...run, tests: parseTap(run.stdout) };
}

/** Turns harness output into Property results for the report. */
function toProperties(run, runs) {
  if (run.timedOut) {
    return [{ name: 'harness', runs: 0, passed: false, counterexample: `timed out after ${HARNESS_TIMEOUT_MS / 1000} seconds` }];
  }
  if (run.tests.length === 0) {
    const reason = (run.stderr || run.stdout).trim().slice(-MAX_COUNTEREXAMPLE_CHARS) || 'the harness printed no test results';
    return [{ name: 'harness', runs: 0, passed: false, counterexample: reason }];
  }
  return run.tests.map((test) => {
    if (test.passed) return { name: test.name, runs, passed: true, counterexample: null };
    const failedAfter = /failed after (\d+) tests?/.exec(test.details);
    return {
      name: test.name,
      runs: failedAfter ? Math.max(0, Number(failedAfter[1]) - 1) : 0,
      passed: false,
      counterexample: test.details || 'the property failed without a message',
    };
  });
}

/** Runs one exploit in a child process. */
async function runExploitOnce(cryptDir, target, index) {
  const run = await runNode([EXPLOIT_RUNNER, cryptDir, target, String(index)], { cwd: cryptDir, timeoutMs: EXPLOIT_TIMEOUT_MS });
  if (run.timedOut) return { failed: true, error: `timed out after ${EXPLOIT_TIMEOUT_MS / 1000} seconds` };
  const last = run.stdout.trim().split(/\r?\n/).pop();
  try {
    if (run.code !== 0) throw new Error('exit');
    return { failed: false, ...JSON.parse(last) };
  } catch {
    return { failed: true, error: run.stderr.trim() || `the runner exited with code ${run.code}` };
  }
}

async function runExploits(cryptDir) {
  const exploitsFile = path.join(cryptDir, 'test', 'exploits.js');
  const exploits = fs.existsSync(exploitsFile) ? require(exploitsFile) : [];
  const results = [];
  for (let index = 0; index < exploits.length; index++) {
    const original = await runExploitOnce(cryptDir, 'original', index);
    const risen = await runExploitOnce(cryptDir, 'risen', index);
    const entry = {
      id: exploits[index].id,
      cve: exploits[index].cve,
      original: !original.failed && original.attacked ? 'attacked' : 'not reproduced',
      risen: risen.failed ? 'error' : risen.attacked ? 'attacked' : 'blocked',
    };
    const errors = [original.failed && `original: ${original.error}`, risen.failed && `risen: ${risen.error}`].filter(Boolean);
    if (errors.length) entry.error = errors.join('; ');
    results.push(entry);
  }
  return results;
}

/** True if the source has no syntax errors when loaded as a CommonJS module. */
function isValidModuleSource(source) {
  try {
    new vm.Script(`(function (exports, require, module, __filename, __dirname) {${source}\n})`);
    return true;
  } catch {
    return false;
  }
}

/** Runs async work over a list, a few at a time, keeping the order of results. */
async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runMutation(cryptDir, folder, tmpRoot) {
  const risenFile = path.join(cryptDir, 'risen', 'index.js');
  if (!fs.existsSync(risenFile)) return { total: 0, caught: 0, score: 0, runs: MUTANT_RUNS, seed: MUTANT_SEED, survivors: [] };
  const mutants = pickEvenly(
    mutate(fs.readFileSync(risenFile, 'utf8')).filter((m) => isValidModuleSource(m.source)),
    MAX_MUTANTS
  );
  const base = path.join(tmpRoot, 'necromancer', folder);
  fs.rmSync(base, { recursive: true, force: true });
  try {
    const outcomes = await mapLimit(mutants, MUTANT_CONCURRENCY, async (mutant, index) => {
      const dir = path.join(base, `m${index}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.js'), mutant.source);
      const run = await runHarness(cryptDir, { runs: MUTANT_RUNS, impl: dir, seed: MUTANT_SEED, timeoutMs: MUTANT_TIMEOUT_MS });
      return run.timedOut || run.code !== 0;
    });
    const survivors = mutants.filter((_, i) => !outcomes[i]).map((m) => ({ operator: m.id, line: m.line }));
    const caught = mutants.length - survivors.length;
    return {
      total: mutants.length,
      caught,
      score: mutants.length ? Math.round((caught / mutants.length) * 10000) / 10000 : 0,
      runs: MUTANT_RUNS,
      seed: MUTANT_SEED,
      survivors,
    };
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/** Adds the folder to site/data/proofs/index.json if it is not listed. */
function updateIndex(proofsDir, folder) {
  const file = path.join(proofsDir, 'index.json');
  let packages = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(parsed.packages)) packages = parsed.packages;
  } catch {
    // A missing or unreadable index starts again from an empty list.
  }
  if (!packages.includes(folder)) packages.push(folder);
  packages.sort();
  fs.writeFileSync(file, `${JSON.stringify({ packages }, null, 2)}\n`);
}

function summarise(report, file) {
  const properties = report.properties;
  const passedProps = properties.filter((p) => p.passed).length;
  const lines = [
    `${report.name}@${report.version}: ${report.passed ? 'RISEN' : 'NOT RISEN'}`,
    `Equivalence: ${passedProps} of ${properties.length} properties passed${properties.every((p) => p.passed) ? ` (${properties.map((p) => p.runs).join(', ')} runs each)` : ''}.`,
  ];
  for (const p of properties.filter((x) => !x.passed)) lines.push(`  FAILED ${p.name} after ${p.runs} runs:\n${indent(p.counterexample)}`);
  if (report.exploits.length === 0) lines.push('Exploits: none defined.');
  for (const e of report.exploits) {
    lines.push(`Exploit ${e.id} (${e.cve}): original ${e.original}, risen ${e.risen}${e.error ? ` [${e.error}]` : ''}`);
  }
  const m = report.mutation;
  lines.push(`Mutants caught: ${m.caught} of ${m.total}${m.total ? ` (score ${m.score}, ${m.runs} runs each, seed ${m.seed})` : ''}.`);
  if (m.survivors.length) lines.push(`  Survivors: ${m.survivors.map((s) => `${s.operator} at line ${s.line}`).join(', ')}`);
  lines.push(`Report written to ${file}`);
  return lines.join('\n');
}

const indent = (text) => String(text).split('\n').map((l) => `    ${l}`).join('\n');

/**
 * Tool handler for `prove`. Plain async function so it can be tested without MCP.
 *
 * `context.tmpDir` exists for tests.
 * @param {{ name: string }} input
 * @param {{ repoRoot: string, tmpDir?: string }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function prove(input, context) {
  const name = input?.name;
  if (!isValidPackageName(name)) throw new Error(`"${name}" is not a valid npm package name.`);
  const folder = toFolderName(name);
  const cryptDir = path.join(context.repoRoot, 'crypt', folder);
  if (!fs.existsSync(path.join(cryptDir, 'node_modules', 'original'))) {
    throw new Error(`crypt/${folder} has no installed original. Run autopsy for ${name} first.`);
  }
  if (!fs.existsSync(path.join(cryptDir, 'risen'))) {
    throw new Error(`crypt/${folder}/risen does not exist yet. Write the risen package first.`);
  }

  const harness = await runHarness(cryptDir, { runs: REQUIRED_RUNS, timeoutMs: HARNESS_TIMEOUT_MS });
  const properties = toProperties(harness, REQUIRED_RUNS);
  const exploits = await runExploits(cryptDir);
  const mutation = await runMutation(cryptDir, folder, context.tmpDir ?? os.tmpdir());

  let version = 'unknown';
  try {
    version = JSON.parse(fs.readFileSync(path.join(cryptDir, 'node_modules', 'original', 'package.json'), 'utf8')).version ?? version;
  } catch {
    // The version stays "unknown".
  }
  const report = {
    name,
    version,
    provedAt: new Date().toISOString(),
    properties,
    exploits,
    mutation,
    passed: computeVerdict(properties, exploits, mutation),
  };

  const proofsDir = path.join(context.repoRoot, 'site', 'data', 'proofs');
  fs.mkdirSync(proofsDir, { recursive: true });
  const file = path.join(proofsDir, `${folder}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  updateIndex(proofsDir, folder);
  return summarise(report, path.relative(context.repoRoot, file));
}

module.exports = { prove, parseTap };
