'use strict';
/**
 * Lists the functions a package exports.
 *
 * Run as a child process so that code in the package cannot touch the server:
 *   node list-exports.js <cryptDir>
 * prints one JSON line: { defaultIsFunction, functionKeys }.
 * The `listExports` function starts that child process.
 */
const { execFile } = require('node:child_process');
const path = require('node:path');

const TIMEOUT_MS = 30000;

/**
 * Loads the original in the current process and describes its exports.
 * Only own properties whose value is a function count; getters are not called.
 * @param {string} cryptDir
 * @returns {{ defaultIsFunction: boolean, functionKeys: string[] }}
 */
function describeExports(cryptDir) {
  const mod = require(path.join(cryptDir, 'node_modules', 'original'));
  const isObject = mod !== null && (typeof mod === 'object' || typeof mod === 'function');
  const functionKeys = [];
  if (isObject) {
    for (const key of Object.getOwnPropertyNames(mod)) {
      const descriptor = Object.getOwnPropertyDescriptor(mod, key);
      if (descriptor && typeof descriptor.value === 'function') functionKeys.push(key);
    }
  }
  return { defaultIsFunction: typeof mod === 'function', functionKeys };
}

/**
 * Lists the exports of the original installed in a crypt folder.
 * @param {string} cryptDir
 * @returns {Promise<{ defaultIsFunction: boolean, functionKeys: string[] }>}
 */
function listExports(cryptDir) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [__filename, cryptDir],
      { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const reason = error.killed ? `timed out after ${TIMEOUT_MS / 1000} seconds` : (stderr || error.message).trim();
          reject(new Error(`Could not load the original to list its exports: ${reason}`));
          return;
        }
        // The package may print its own output; the result is the last line.
        const lines = stdout.trim().split(/\r?\n/);
        try {
          resolve(JSON.parse(lines[lines.length - 1]));
        } catch {
          reject(new Error('Could not read the export list printed by the child process.'));
        }
      }
    );
  });
}

if (require.main === module) {
  try {
    process.stdout.write(`\n${JSON.stringify(describeExports(process.argv[2]))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

module.exports = { listExports, describeExports };
