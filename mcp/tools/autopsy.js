'use strict';
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const { isValidPackageName, toFolderName } = require('../lib/crypt-name');
const { listExports } = require('../lib/list-exports');
const { fetchPackument } = require('../lib/npm-client');
const { queryVulns } = require('../lib/osv-client');

const TEMPLATES = path.join(__dirname, '..', 'templates');
const INSTALL_TIMEOUT_MS = 120000;
const FAST_CHECK_RANGE = '^4.11.0';
const LICENSE_FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'LICENCE.md', 'LICENSE-MIT'];
const MAX_LICENSE_CHARS = 6000;

/**
 * Picks the version to download: the given exact version if it exists on npm,
 * otherwise the latest.
 * @param {any} packument
 * @param {string | undefined} version
 * @returns {string}
 */
function chooseVersion(packument, version) {
  if (version === undefined || version === '') {
    const latest = packument['dist-tags']?.latest;
    if (!latest) throw new Error(`${packument.name} has no "latest" version on npm.`);
    return latest;
  }
  if (semver.valid(version) !== version) {
    throw new Error(`"${version}" is not an exact version such as 4.3.2.`);
  }
  if (!packument.versions?.[version]) {
    throw new Error(`${packument.name} has no version ${version} on npm.`);
  }
  return version;
}

/**
 * Returns a copy of an environment without npm's own variables (npm_config_*, npm_lifecycle_*, ...).
 * npx sets them, and they would change how the child `npm install` behaves.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
function cleanNpmEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.toLowerCase().startsWith('npm_')));
}
/**
 * Runs `npm install` in a folder.
 * @param {string} cwd
 * @returns {Promise<void>}
 */
function npmInstall(cwd) {
  return new Promise((resolve, reject) => {
    // On Windows npm is a .cmd file, which only cmd.exe can start. The arguments are fixed text.
    const installArgs = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
    const [command, args] =
      process.platform === 'win32'
        ? ['cmd.exe', ['/d', '/s', '/c', `npm.cmd ${installArgs.join(' ')}`]]
        : ['npm', installArgs];
    execFile(
      command,
      args,
      { cwd, env: cleanNpmEnv(process.env), timeout: INSTALL_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve();
        const reason = error.killed
          ? `timed out after ${INSTALL_TIMEOUT_MS / 1000} seconds`
          : (stderr || error.message).trim().slice(-800);
        reject(new Error(`npm install failed in ${cwd}: ${reason}`));
      }
    );
  });
}

/**
 * Reads the licence name and text of the installed original.
 * @param {string} cryptDir
 * @returns {{ license: string, licenseFile: string | null, licenseText: string | null }}
 */
function readLicense(cryptDir) {
  const root = path.join(cryptDir, 'node_modules', 'original');
  let license = 'not stated in package.json';
  try {
    const field = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).license;
    if (typeof field === 'string') license = field;
    else if (field && typeof field.type === 'string') license = field.type;
  } catch {
    // The licence file below may still exist.
  }
  for (const file of LICENSE_FILES) {
    const full = path.join(root, file);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { license, licenseFile: file, licenseText: fs.readFileSync(full, 'utf8') };
    }
  }
  return { license, licenseFile: null, licenseText: null };
}

/** The CVE id of an OSV record if it has one, otherwise its own id. */
function cveId(vuln) {
  return vuln.aliases.find((alias) => alias.startsWith('CVE-')) ?? vuln.id;
}

/** Names of the functions to test: `default` first, then the keys. */
function exportNames({ defaultIsFunction, functionKeys }) {
  const keys = functionKeys.filter((key) => key !== 'default');
  return defaultIsFunction ? ['default', ...keys] : keys;
}

/** Collapses text to one line, so OSV text cannot break the markup around it. */
const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();

/**
 * Reads a template and replaces its `{{NAME}}` markers.
 * @param {string} file
 * @param {Record<string, string>} values
 */
function renderTemplate(file, values) {
  const text = fs.readFileSync(path.join(TEMPLATES, file), 'utf8');
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => (key in values ? values[key] : match));
}

/** Writes a file unless it exists. Returns true if it was written. */
function writeIfMissing(file, text) {
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return true;
}

/** Replaces the // {{ENTRIES}} line of a template with the given lines. */
function fillEntries(file, entries) {
  const text = fs.readFileSync(path.join(TEMPLATES, file), 'utf8');
  const block = entries.length ? `${entries.join('\n')}\n` : '';
  return text.replace(/ {2}\/\/ \{\{ENTRIES\}\}\r?\n/, () => block);
}

function arbitrariesSource(names) {
  const entries = names.map((name) => `  ${JSON.stringify(name)}: todo(${JSON.stringify(name)}),`);
  return fillEntries('arbitraries.js', entries);
}

function exploitsSource(vulns) {
  const entries = vulns.map((vuln, index) => {
    const id = cveId(vuln);
    const note = `TODO: Kiro writes the exploit for ${id}`;
    return [
      '  {',
      `    id: ${JSON.stringify(`exploit-${index + 1}`)},`,
      `    cve: ${JSON.stringify(id)},`,
      `    description: ${JSON.stringify(oneLine(vuln.summary) || note)},`,
      '    run: () => {',
      `      throw new Error(${JSON.stringify(note)});`,
      '    },',
      '    succeeded: () => false,',
      '  },',
    ].join('\n');
  });
  return fillEntries('exploits.js', entries);
}

function specSource({ name, folder, version, licenseInfo, names, vulns }) {
  const licenseText = licenseInfo.licenseText
    ? `From \`${licenseInfo.licenseFile}\` in the original:\n\n\`\`\`text\n${licenseInfo.licenseText.trim().slice(0, MAX_LICENSE_CHARS)}\n\`\`\``
    : 'The original ships no licence file. Check its repository before publishing the risen version.';
  const exportsText = names.length
    ? names.map((n) => `- \`${n}\`${n === 'default' ? ' (the module itself)' : ''}`).join('\n')
    : 'No exported functions were found.';
  const cvesText = vulns.length
    ? vulns.map((v) => `- ${cveId(v)} (${v.id}): ${oneLine(v.summary) || 'no summary'}`).join('\n')
    : 'OSV lists no vulnerabilities for this version.';
  return renderTemplate('requirements.md', {
    NAME: name,
    FOLDER: folder,
    VERSION: version,
    LICENSE: licenseInfo.license,
    LICENSE_TEXT: licenseText,
    EXPORTS: exportsText,
    CVES: cvesText,
  });
}

/**
 * Tool handler for `autopsy`. Plain async function so it can be tested without MCP.
 *
 * If the crypt folder already exists, `risen/`, `test/arbitraries.js`,
 * `test/exploits.js` and the spec stay as they are. Only `package.json`, the
 * installed original and `test/equivalence.test.js` are refreshed. The
 * `refresh` input therefore needs no separate code path.
 *
 * `context.fetch`, `context.install`, `context.retryDelayMs` and
 * `context.timeoutMs` exist for tests.
 * @param {{ name: string, version?: string, refresh?: boolean }} input
 * @param {{ repoRoot: string, fetch?: typeof fetch, install?: (cwd: string) => Promise<void>, retryDelayMs?: number, timeoutMs?: number }} context
 * @returns {Promise<string>} Text for the tool result. Throw an Error to return an error result.
 */
async function autopsy(input, context) {
  const { repoRoot } = context;
  const name = input?.name;
  if (!isValidPackageName(name)) throw new Error(`"${name}" is not a valid npm package name.`);
  const folder = toFolderName(name);
  const http = { fetch: context.fetch, retryDelayMs: context.retryDelayMs, timeoutMs: context.timeoutMs };

  const packument = await fetchPackument(name, http);
  const version = chooseVersion(packument, input.version);

  const cryptDir = path.join(repoRoot, 'crypt', folder);
  const existed = fs.existsSync(cryptDir);
  fs.mkdirSync(cryptDir, { recursive: true });

  const manifest = {
    name: `crypt-${folder.replace(/^@/, '')}`,
    private: true,
    scripts: { test: 'node --test test/equivalence.test.js' },
    dependencies: { original: `npm:${name}@${version}` },
    devDependencies: { 'fast-check': FAST_CHECK_RANGE },
  };
  fs.writeFileSync(path.join(cryptDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  await (context.install ?? npmInstall)(cryptDir);

  const exportInfo = await listExports(cryptDir);
  const names = exportNames(exportInfo);
  const licenseInfo = readLicense(cryptDir);
  const vulns = await queryVulns(name, version, http);

  // The harness is always refreshed; everything Kiro writes is left alone.
  fs.mkdirSync(path.join(cryptDir, 'test'), { recursive: true });
  fs.copyFileSync(path.join(TEMPLATES, 'equivalence.test.js'), path.join(cryptDir, 'test', 'equivalence.test.js'));
  const created = [];
  const create = (file, text) => {
    if (writeIfMissing(path.join(cryptDir, file), text)) created.push(file);
  };
  create(path.join('test', 'arbitraries.js'), arbitrariesSource(names));
  create(path.join('test', 'exploits.js'), exploitsSource(vulns));
  create(path.join('risen', '.gitkeep'), '');

  const specDir = path.join(repoRoot, '.kiro', 'specs', `resurrect-${folder}`);
  if (writeIfMissing(path.join(specDir, 'requirements.md'), specSource({ name, folder, version, licenseInfo, names, vulns }))) {
    created.push(path.join('.kiro', 'specs', `resurrect-${folder}`, 'requirements.md'));
  }
  const specConfig = JSON.stringify({ specId: crypto.randomUUID(), workflowType: 'requirements-first', specType: 'feature' });
  if (writeIfMissing(path.join(specDir, '.config.kiro'), `${specConfig}\n`)) {
    created.push(path.join('.kiro', 'specs', `resurrect-${folder}`, '.config.kiro'));
  }

  const relative = path.relative(repoRoot, cryptDir);
  const cves = vulns.map(cveId);
  const lines = [
    existed
      ? `Refreshed ${relative} (risen code, arbitraries, exploits and spec were left unchanged).`
      : `Created ${relative} for ${name}@${version}.`,
    `Exports: ${names.length ? names.join(', ') : 'none found'}`,
    `CVEs: ${cves.length ? cves.join(', ') : 'none found'}`,
    `Licence: ${licenseInfo.license}`,
    `Files written: ${created.length ? created.join(', ') : 'none besides package.json and test/equivalence.test.js'}`,
    '',
    'Next steps:',
    `1. Read ${path.join(relative, 'node_modules', 'original')} completely and fill in "Behaviours of the original" and "Security change" in .kiro/specs/resurrect-${folder}/requirements.md.`,
    `2. Replace the TODO generators in ${path.join(relative, 'test', 'arbitraries.js')}.`,
    `3. Replace the TODO exploits in ${path.join(relative, 'test', 'exploits.js')}.`,
    `4. Write ${path.join(relative, 'risen', 'index.js')} and ${path.join(relative, 'risen', 'LICENSE')} following the necromancy rules.`,
    `5. Run prove for ${name} and fix the risen code until it passes.`,
  ];
  return lines.join('\n');
}

module.exports = { autopsy, cleanNpmEnv };
