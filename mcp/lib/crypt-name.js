'use strict';

/**
 * Conversion between npm package names and crypt folder names.
 * A scoped name `@scope/name` becomes the folder name `@scope__name`.
 */

const SEPARATOR = '__';
const PART = '[a-z0-9~-][a-z0-9._~-]*';
const NAME_PATTERN = new RegExp(`^(?:@${PART}/)?${PART}$`);

/**
 * Checks a package name against npm's naming rules (lowercase, URL safe,
 * at most 214 characters, no leading dot or underscore, optional scope).
 * @param {unknown} name
 * @returns {boolean}
 */
function isValidPackageName(name) {
  return typeof name === 'string' && name.length <= 214 && NAME_PATTERN.test(name);
}

/**
 * Converts an npm package name to its crypt folder name.
 * @param {string} name A valid npm package name.
 * @returns {string}
 */
function toFolderName(name) {
  if (!isValidPackageName(name)) {
    throw new Error(`"${name}" is not a valid npm package name.`);
  }
  if (name.startsWith('@')) {
    const [scope] = name.split('/');
    if (scope.includes(SEPARATOR) || scope.endsWith('_')) {
      throw new Error(
        `"${name}" has "${SEPARATOR}" in or at the end of its scope, so its folder name could not be turned back into the package name.`
      );
    }
  }
  return name.replace('/', SEPARATOR);
}

/**
 * Converts a crypt folder name back to the npm package name.
 * @param {string} folder
 * @returns {string}
 */
function fromFolderName(folder) {
  if (folder.startsWith('@')) {
    return folder.replace(SEPARATOR, '/');
  }
  return folder;
}

module.exports = { isValidPackageName, toFolderName, fromFolderName };
