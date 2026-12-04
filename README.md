# Necromancer

[![Tests](https://github.com/ZainDev04/necromancer/actions/workflows/test.yml/badge.svg)](https://github.com/ZainDev04/necromancer/actions/workflows/test.yml)

Raise abandoned npm packages from the dead with Kiro, and test with 10,000 random inputs that they still behave the same, minus the security hole.

Built for Kiroween 2026 (Resurrection category).

## Live page, video and submission

- Graveyard page: https://zaindev04.github.io/necromancer/
- Demo video (1:44): https://youtu.be/5JH--3fxxaw
- Devpost: https://devpost.com/software/necromancer-mn62zc

## Result: lodash.set 4.3.2

`lodash.set` 4.3.2 has 1,956,262 downloads a week. Its last release was 10 years ago. The numbers below come from `site/data/graveyard.json` and `site/data/proofs/lodash.set.json`.

- Equivalence: tested with 10,000 random inputs. All 10,000 gave the same result and the same changes to the arguments as the original.
- One difference, on purpose: the risen version behaves the same except that it blocks the keys `__proto__`, `constructor` and `prototype`, as upstream lodash's own fix does. So `set({}, 'constructor', 1)` changes nothing, while the original sets the property.
- Exploits: 4 of 4 attacks for CVE-2020-8203 work on the original and are blocked on the risen version.
- Mutation: there are 38 possible broken copies (mutants) of the risen code, and the tests catch all 38 (2,000 runs per mutant, seed 42). `prove` samples 12 of them on each run, and catches 12 of 12.

## The problem

Many projects depend on npm packages that nobody maintains any more. Some have known security holes that will never get a fix. Rewriting one by hand is risky, because other code depends on its exact behaviour, including the odd edge cases.

Our first target is `lodash.set` 4.3.2, last released in August 2016, with an open prototype pollution hole (CVE-2020-8203). One call changes every object in the program:

```js
const set = require('lodash.set'); // 4.3.2
set({}, '__proto__.isAdmin', true);
console.log({}.isAdmin); // true
```

## How it works

Necromancer is an MCP server with three tools that Kiro's agent calls:

- `graveyard_scan` reads a project's dependencies and looks each one up in the npm registry, the npm download counts and the OSV vulnerability database. A package with a known hole is haunted. A package that is deprecated, or has had no release for three years, is dead.
- `autopsy` installs the original package into a crypt folder, lists what it exports, and writes a starter spec and a test harness.
- `prove` checks the rebuilt package against the original and writes a proof report.

Kiro's agent reads the original code, completes the spec and writes the new version. A hook runs `prove` each time that code is saved.

## What the proof checks

A package counts as risen only if it passes all three checks:

1. Equivalence: for every exported function, 10,000 random inputs give the same result and the same changes to the arguments as the original. The inputs come from fast-check.
2. Exploits: each known attack works on the original and is blocked on the new version. Attacks run in separate child processes.
3. Mutation: we break the new code on purpose, and the tests must catch at least 80% of the broken copies.

## Requirements

- Node.js 22 or newer
- Kiro
- No API keys: the npm and OSV endpoints are public

## Run it

```bash
git clone https://github.com/ZainDev04/necromancer.git
cd necromancer
npm install
npm install --prefix crypt/lodash.set
npm test
```

The second install puts the original lodash.set 4.3.2 into `crypt/lodash.set/node_modules/`, which `prove` compares the risen code against. Running `autopsy` on lodash.set does the same.

Open the folder in Kiro. It reads `.kiro/settings/mcp.json` and starts the server:

```json
{
  "mcpServers": {
    "necromancer": {
      "command": "node",
      "args": ["mcp/server.js"],
      "disabled": false,
      "autoApprove": ["graveyard_scan", "prove"]
    }
  }
}
```

`autopsy` is not auto-approved, because it installs a package and writes files. Kiro asks before each call. If the server does not show up in Kiro's MCP panel, reload the window (Ctrl+Shift+P, "Reload Window"). Do the same after changing the server code, so Kiro starts the new version.

Then ask Kiro's agent:

1. "Run graveyard_scan on demo/haunted-app/package.json."
2. "Run autopsy on lodash.set 4.3.2." This installs the original into `crypt/lodash.set/` and writes the starter spec and test harness.
3. "Raise lodash.set, following its spec and the necromancy rules." Kiro reads the original, completes the spec and writes `crypt/lodash.set/risen/index.js`.
4. "Run prove on lodash.set."

Results are written to `site/data/`, and the Graveyard page in `site/` shows them.

### Hooks

Both hooks are in `.kiro/hooks/` and run when a file is saved.

- `prove-on-save.json` fires when a `.js` file under `crypt/<package>/risen/` is saved. It asks the agent to run `prove` for that package and report the equivalence runs, the exploits blocked, the mutants caught and the verdict. If a property fails, it explains the counterexample.
- `rescan-graveyard.json` fires when `demo/haunted-app/package.json` is saved. It asks the agent to run `graveyard_scan`, write `site/data/graveyard.json` and list any package whose status changed.

## Install as a Kiro Power

We also ship Necromancer as a Kiro Power. See [power/README.md](power/README.md) for the install steps. The power starts the server from the `v1.0.0` tag, so it runs exactly the submitted code.

## Repository layout

- `.kiro/`: steering files, specs, hooks and MCP settings
- `mcp/`: the MCP server, its tools and its tests
- `crypt/`: one folder per package, with the original as the test reference, the risen version and its tests
- `demo/haunted-app/`: a sample `package.json` with dead and living dependencies
- `site/`: the Graveyard page

## How we used Kiro

- Specs: we wrote requirements, design and tasks for Necromancer in `.kiro/specs/necromancer/` before any code, and Kiro built one task at a time. `autopsy` started `.kiro/specs/resurrect-lodash.set/`, where Kiro listed every export and edge case of the original before it wrote the new code.
- Steering: four files in `.kiro/steering/`. `necromancy-rules.md` is the contract for every resurrection. `product.md`, `tech.md` and `structure.md` describe the product, the tech and the repository.
- Hooks: one runs `prove` when risen code is saved, and one runs `graveyard_scan` when the demo project's dependencies change.
- MCP: the server does the work that needs exact, repeatable answers, and Kiro's agent does the work that needs judgement.
- Property-based tests: fast-check generates the inputs. The same generators drive the equivalence check and the mutation step.

### What the mutation step found

The equivalence property passed with 10,000 runs on the first full proof. The mutants then showed gaps in the tests, not in the code. From "Behaviours found by testing" in the resurrect spec:

- Symbol checks were untested. No generated path contained a symbol, or an object tagged as one, so mutants of `isSymbol` and `toKey` survived. We added both to the generators.
- NaN equality was untested. A mutant that treated an existing number as equal to a stored `NaN` survived. We added a value generator in which `NaN`, `-0` and `undefined` are common.
- Two redundant branches in the original could not be told apart from the new code by any input. We removed them from the risen code and did not weaken a test.
- Read-only properties. The original is sloppy-mode code, so a strict-mode rewrite would throw where the original does not. We generate read-only properties, and the risen code uses `Reflect.set` to match.
- Keys that look like something else. After the submission we ran all 38 mutants instead of the sample of 12. One survived: it only changed the result for a path key that is an object whose `valueOf()` and `toString()` give different strings. We added such keys to the generators, and now all 38 are caught. The same review found that an object posing as a symbol, with `toString()` returning `__proto__`, got past the blocked-key check. The risen code now converts every key the way JavaScript's own assignment does before it checks it, and the bypass is closed.

## What's next

- Raise `lodash.pick` 4.4.0. It is already in the graveyard with the same CVE (CVE-2020-8203) listed in OSV. The lodash.set attack does not reproduce on it, because `pick` cannot follow deep paths, so its proof needs its own exploits.
- Raise `xmldom`, which has 16 known vulnerabilities.
## Team

- Shaikh Muhammad Zain ([ZainDev04](https://github.com/ZainDev04))
- Syed Mohammad Huzaifa ([huzaifaguru](https://github.com/huzaifaguru))
- Maaz Rehman ([maazrehman99](https://github.com/maazrehman99))

## Licence

Necromancer is MIT, see [LICENSE](LICENSE). Original packages are used only as test references, under their own licences. The risen `lodash.set` keeps lodash's MIT licence and copyright notice in `crypt/lodash.set/risen/LICENSE`, with a line saying the code was rewritten for Necromancer in 2026.
