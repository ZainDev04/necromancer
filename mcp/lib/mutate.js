'use strict';
/**
 * Mutation operators for the proof step. Each operator changes one small piece
 * of source text. Comments, string literals, template text and regular
 * expression literals are never changed.
 *
 * | Id | Change                                   |
 * | M1 | `===` to `!==`                           |
 * | M2 | `!==` to `===`                           |
 * | M3 | `<` to `<=` (not `<=`, `<<`)             |
 * | M4 | `>` to `>=` (not `>=`, `>>`, `=>`)       |
 * | M5 | `&&` to `||`                             |
 * | M6 | `||` to `&&`                             |
 * | M7 | empty array literal `[]` to `{}`         |
 */

/** @type {Record<string, { id: string, from: string, to: string }>} */
const OPERATORS = {
  '===': { id: 'M1', from: '===', to: '!==' },
  '!==': { id: 'M2', from: '!==', to: '===' },
  '<': { id: 'M3', from: '<', to: '<=' },
  '>': { id: 'M4', from: '>', to: '>=' },
  '&&': { id: 'M5', from: '&&', to: '||' },
  '||': { id: 'M6', from: '||', to: '&&' },
  '[]': { id: 'M7', from: '[]', to: '{}' },
};

/** Operators that contain a mutable operator as a prefix. They are read first so that `<=` is not read as `<`. */
const LONG_PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '<<', '>>', '**',
];

/** After these words a `/` starts a regular expression, not a division. */
const REGEX_AFTER_WORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);

const isWordChar = (ch) => /[A-Za-z0-9_$\u0080-\uffff]/.test(ch);

/**
 * Finds every place in the source where an operator applies.
 * @param {string} source
 * @returns {{ id: string, from: string, to: string, offset: number }[]} In source order.
 */
function findSites(source) {
  const sites = [];
  const n = source.length;
  /** `{` and `${` currently open, so that `}` can tell whether a template continues. */
  const stack = [];
  /** What the last code token was, to tell a regex from a division. */
  let previous = null;
  let i = 0;

  const readTemplateText = () => {
    while (i < n) {
      const ch = source[i];
      if (ch === '\\') i += 2;
      else if (ch === '`') {
        i += 1;
        return;
      } else if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        stack.push('template');
        return;
      } else i += 1;
    }
  };

  const regexAllowed = () => {
    if (previous === null) return true;
    if (previous.type === 'word') return REGEX_AFTER_WORDS.has(previous.text);
    if (previous.type === 'value') return false;
    return ![')', ']'].includes(previous.text);
  };

  /** Returns the index after a regex literal starting at `start`, or -1 if it is not one. */
  const regexEnd = (start) => {
    let j = start + 1;
    let inClass = false;
    while (j < n) {
      const ch = source[j];
      if (ch === '\n' || ch === '\r') return -1;
      if (ch === '\\') j += 2;
      else if (ch === '[') {
        inClass = true;
        j += 1;
      } else if (ch === ']') {
        inClass = false;
        j += 1;
      } else if (ch === '/' && !inClass) {
        j += 1;
        while (j < n && isWordChar(source[j])) j += 1;
        return j;
      } else j += 1;
    }
    return -1;
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n' && source[i] !== '\r') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
    } else if (ch === '"' || ch === "'") {
      i += 1;
      while (i < n && source[i] !== ch && source[i] !== '\n') i += source[i] === '\\' ? 2 : 1;
      i += 1;
      previous = { type: 'value' };
    } else if (ch === '`') {
      i += 1;
      readTemplateText();
      previous = { type: 'value' };
    } else if (ch === '{') {
      stack.push('block');
      i += 1;
      previous = { type: 'punct', text: ch };
    } else if (ch === '}') {
      const top = stack.pop();
      i += 1;
      if (top === 'template') {
        readTemplateText();
        previous = { type: 'value' };
      } else {
        previous = { type: 'punct', text: ch };
      }
    } else if (ch === '/' && regexAllowed() && regexEnd(i) !== -1) {
      i = regexEnd(i);
      previous = { type: 'value' };
    } else if (isWordChar(ch)) {
      const start = i;
      while (i < n && isWordChar(source[i])) i += 1;
      previous = { type: 'word', text: source.slice(start, i) };
    } else if (ch === '[' && next === ']') {
      sites.push({ ...OPERATORS['[]'], offset: i });
      i += 2;
      previous = { type: 'punct', text: ']' };
    } else {
      const long = LONG_PUNCTUATORS.find((text) => source.startsWith(text, i));
      const text = long ?? ch;
      if (OPERATORS[text] && text !== '[]') sites.push({ ...OPERATORS[text], offset: i });
      i += text.length;
      previous = { type: 'punct', text };
    }
  }
  return sites;
}

/**
 * Creates one mutant per site. Each mutant differs from the source at exactly
 * that site. The result is the same every time for the same source.
 * `line` and `column` start at 1; `offset` starts at 0.
 * @param {string} source
 * @returns {{ id: string, operator: string, line: number, column: number, offset: number, source: string }[]}
 */
function mutate(source) {
  let line = 1;
  let lineStart = 0;
  let scanned = 0;
  return findSites(source).map((site) => {
    for (; scanned < site.offset; scanned += 1) {
      if (source[scanned] === '\n') {
        line += 1;
        lineStart = scanned + 1;
      }
    }
    return {
      id: site.id,
      operator: `${site.from} to ${site.to}`,
      line,
      column: site.offset - lineStart + 1,
      offset: site.offset,
      source: source.slice(0, site.offset) + site.to + source.slice(site.offset + site.from.length),
    };
  });
}

/**
 * Picks at most `max` items spread evenly over the list, keeping order.
 * @template T
 * @param {T[]} items
 * @param {number} max
 * @returns {T[]}
 */
function pickEvenly(items, max) {
  if (items.length <= max) return items.slice();
  return Array.from({ length: max }, (_, index) => items[Math.floor((index * items.length) / max)]);
}

module.exports = { mutate, pickEvenly, OPERATORS };
