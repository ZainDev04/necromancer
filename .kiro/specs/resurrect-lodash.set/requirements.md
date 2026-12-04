# Requirements: resurrect lodash.set

## Original

- Package: `lodash.set`
- Version: 4.3.2
- Licence: MIT

### Licence text

From `LICENSE` in the original:

```text
Copyright jQuery Foundation and other contributors <https://jquery.org/>

Based on Underscore.js, copyright Jeremy Ashkenas,
DocumentCloud and Investigative Reporters & Editors <http://underscorejs.org/>

This software consists of voluntary contributions made by many
individuals. For exact contribution history, see the revision history
available at https://github.com/lodash/lodash

The following license applies to all parts of this software except as
documented below:

====

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

====

Copyright and related rights for sample code are waived via CC0. Sample
code is defined as all source code displayed within the prose of the
documentation.

CC0: http://creativecommons.org/publicdomain/zero/1.0/

====

Files located in the node_modules and vendor directories are externally
maintained libraries used by this software which have their own
licenses; we recommend you read them, as their terms may differ from the
terms above.
```

## Exported functions

- `default` (the module itself)

## Known vulnerabilities

- CVE-2020-8203 (GHSA-p6mc-m468-83gw): Prototype Pollution in lodash

## Behaviours of the original

`lodash.set` 4.3.2 is one file of lodash helpers. It exports one function, `set(object, path, value)`, as `module.exports`. The file has no `'use strict'`, so assignments that fail (read-only property, primitive target) are ignored and never throw. The risen version keeps that.

1. **Nullish and non-object targets.** If `object` is `null` or `undefined`, `set` returns it. If `object` is any other non-object (number, string, boolean), `set` returns it unchanged. Functions count as objects.
2. **Return value.** `set` returns `object` itself, also when the path is empty or the walk stops early.
3. **One key or a path.** The path is one key (not parsed) when it is: a number, a symbol or Symbol object (anything whose `Object.prototype.toString` tag is `Symbol`), a boolean, `null` or `undefined`; a string made only of word characters (`/^\w*$/`); a string with no dot and no valid bracket part; or a string that is already a property name of `object`, own or inherited (`'a.b'` when `object` has a key `'a.b'`). Arrays are never one key.
4. **Parsing a string path.** Any other value is turned into text with `value + ''`, then split:
   - dots separate keys; brackets `[...]` hold a key too;
   - a leading dot adds an empty first key (`'.a'` gives `['', 'a']`);
   - `[0]`, `[-1]` and `[1.5]` give the number text as a key; `["a.b"]` and `['a.b']` give the text between the quotes;
   - inside quotes, `\\` becomes one backslash, and a backslash before any other character is removed (`'["a\b"]'` gives `ab`);
   - empty keys appear between double dots (`'a..b'`), before a trailing dot and for `[]` next to a dot or at the end;
   - a bracket that is not a number or a closed quote (`'a[b]'`) is not special: the brackets are dropped and `b` is a key. A non-string, non-array path such as `{}` is parsed from its text (`'[object Object]'` gives `['object Object']`).
5. **Array paths.** An array path is used as it is, with no parsing. Its elements are turned into keys: strings and symbols stay as they are, everything else becomes `value + ''`, and `-0` becomes `'-0'`. An empty array changes nothing. `undefined` becomes `'undefined'`.
6. **Walking.** For every key except the last, the existing value is used if it is an object (including arrays and functions). Otherwise it is replaced by a new array if the next path element is an array index, or a new object if not. The last key receives `value`.
7. **Array index test.** The next element is an index when it is a number, or text matching `0` or a number without leading zeros, and it is greater than -1, a whole number and less than `Number.MAX_SAFE_INTEGER`. `-0` and `'0'` count as indexes; `1.5`, `'01'`, `NaN`, `Infinity` and `'-1'` do not. A symbol in this position makes the regular expression test throw a `TypeError`; the risen version throws the same error.
8. **Assigning.** A key is not assigned if the object already has it as an own property with an equal value (equal means `===`, or both `NaN`). So `set({a: 0}, 'a', -0)` keeps `0`, and an existing own `undefined` stays. A failed assignment is silent, and the walk goes on with whatever value is read back from the key (a number, or `undefined`, which ends the walk).
9. **Errors.** Errors from the language are passed on: an invalid array `length` (`set([], 'length.x', 1)` throws `RangeError`), a `toString` that throws, and getters and setters that throw.
10. **Path cache.** The original caches parsed paths in a memoize cache. The cache cannot be observed, so the risen version has none.
11. **Dead code in the original.** `assignValue` also assigns when `value === undefined && !(key in object)`. That case always already passed the first test, so the risen version leaves it out. `isKey` checks for booleans, `null`, `undefined` and symbol primitives that its later tests already cover. The risen version keeps only the number and Symbol-object checks. The original also accepts a `customizer` argument inside the unexported `baseSet`; `set` never passes one, so it is gone.
12. **Not carried over.** Host-object and native-function detection, which the original uses only to find a native `Map` for its cache.

## Security change

CVE-2020-8203 (GHSA-p6mc-m468-83gw): `set({}, '__proto__.polluted', 'yes')` adds `polluted` to every object in the program. `constructor.prototype.x` does the same. Arrays such as `['__proto__', 'x']` and brackets such as `'["__proto__"].x'` reach the same place.

The only difference in the risen version: while walking a path, if a key (after conversion to text) is exactly `__proto__`, `constructor` or `prototype`, `set` stops at once and returns `object`. Keys before it have already been created or kept, as in the lodash fix. The test is on the converted key, so objects whose `toString` returns `'__proto__'` are blocked too, and the text is converted only once.

This also blocks harmless uses of those three keys (`set({}, 'constructor', 1)`). Every other input behaves as in the original. The equivalence generators never produce those three keys; `test/exploits.js` holds four attacks (string path, array path, bracket path and `constructor.prototype` path), each tried in its own child process.

## Behaviours found by testing

The equivalence property passed with 10,000 runs on the first full proof. The mutation step then found gaps in the tests, not in the code. Each note below led to a change.

- **Symbol checks were untested.** Mutants of the `isSymbol` test and of `toKey` survived. No generated path contained a symbol or an object that looks like a symbol (`{[Symbol.toStringTag]: 'Symbol'}`). Such an object is used as one key by the original, but is parsed as text (`'[object Symbol]'` gives `['object Symbol']`) if it is not treated as a symbol. We added symbols and tagged objects to the path generators and gave tagged objects extra weight, because the mutant run uses only 300 inputs.
- **NaN equality was untested.** A mutant that treated an existing number as equal to a stored `NaN` survived, because `NaN`, `-0` and `undefined` were rare as stored values. We added a dedicated value generator in which they are common.
- **Redundant branches.** Mutants of two clauses survived because no input can tell them apart from the original: the boolean, `null`, `undefined` and symbol-primitive checks in `isKey`, and the string check before `value + ''`. We removed the clauses from the risen code instead of weakening a test.
- **Read-only properties.** While reading the original we saw it is sloppy-mode code. A strict-mode rewrite would throw on an assignment to a read-only property, and on an assignment to a primitive reached through a read-only property. The generators make about one property in eight read-only, and the risen code uses `Reflect.set` and skips primitives to match.
- **Keys whose `valueOf` and `toString` disagree (added 4 Dec 2026).** Running all 38 mutants instead of the sample of 12 left one survivor (M5, line 38, in `isSymbol`). It treated every truthy object as a symbol, so an object key was converted with `toString()` instead of the original's `value + ''`, which calls `valueOf()` first. No generated key could show the difference. We added path elements whose `valueOf` and `toString` give different safe keys; all 38 mutants are now caught.
- **Blocked-key bypass (fixed 4 Dec 2026).** An object tagged as a symbol, whose `toString()` returns `'__proto__'`, passed the blocked-key check, because the check ran before JavaScript turned the key into a property name. The risen code now runs that conversion once (`toPropertyKey`, using `Reflect.ownKeys`) and checks the exact key the assignment will use. Equivalence still passes 10,000 of 10,000 and all 4 exploits are still blocked.