---
name: raise-a-package
description: Raise an abandoned or vulnerable npm dependency from the dead. Scans a project for dead packages, writes a spec, rewrites the package as clean modern code, and proves with property-based tests that it behaves the same except for its known security hole. Use when a dependency is unmaintained, deprecated or has an open CVE.
---

# Raise a package

This skill uses the three tools of the necromancer MCP server: `graveyard_scan`, `autopsy` and `prove`. **Always pass `projectRoot` in every tool call, set to the absolute path of the workspace folder open in Kiro.** Without it the server cannot tell which project to write `crypt/` and `site/` into, and it refuses to guess.

## Workflow

1. **Scan the project.** Call `graveyard_scan` with `manifestPath` set to the project's own manifest, usually `"package.json"` (the default points at Necromancer's demo app). It reads that package.json, checks every dependency against the npm registry and OSV, and writes `site/data/graveyard.json`. Dead packages with known holes are marked as haunted.
2. **Pick a haunted package.** Choose one with a high download count and an open CVE. Tell the user which one and why.
3. **Do the autopsy.** Call `autopsy` with the package name (and a version if needed). It downloads the original into `crypt/<package>/node_modules/original/` and writes the starter spec at `.kiro/specs/resurrect-<package>/requirements.md` and the test harness in `crypt/<package>/test/`.
4. **Raise it.** Read the original source completely. Fill in the spec, then write `crypt/<package>/risen/index.js` following the rules below. Fill in `test/arbitraries.js` (generators for every exported function) and `test/exploits.js` (attack inputs for each CVE).
5. **Prove it.** Call `prove` with the package name. Fix the risen code, not the tests, until it passes. Save the "Prove on save" hook below so `prove` runs on every save.
6. **Read the proof report.** `prove` writes `site/data/proofs/<package>.json` and prints the headline numbers: equivalence runs passed, exploits blocked, mutants caught, and the verdict. Report those numbers as they are. A package counts as risen only when `prove` passes.

## Rules for raising a package

These rules apply whenever you write or change code under `crypt/<package>/risen/`.

1. **Read the original first.** Read the original package's source in `crypt/<package>/node_modules/original/` completely before writing anything. List every exported function and every behaviour you find, including odd edge cases, in the package's spec (`.kiro/specs/resurrect-<package>/requirements.md`).
2. **Same behaviour, one exception.** For every input that is not an attack, the risen version must return the same value and make the same changes to its arguments as the original. The only allowed difference is closing the package's known security holes, and that difference must be written down in the spec with the CVE id.
3. **Rewrite, do not copy.** Write modern, readable JavaScript: `const` and `let`, small named functions, JSDoc types, clear names, comments only where the behaviour is surprising. Do not paste the original's code. The proof tests are what make a rewrite safe.
4. **No new dependencies.** A risen package has zero runtime dependencies.
5. **Keep the licence.** Copy the original's licence text and copyright notice into `risen/LICENSE`, and add a line saying the code was rewritten for Necromancer in 2026.
6. **Prove it.** A package is risen only when `prove` reports: every property passes 10,000 runs, every exploit works on the original and fails on the risen version, and at least 80% of mutants are caught. Look at every surviving mutant: if it behaves exactly like the original it is harmless, otherwise add a property that catches it. If a property fails, read the counterexample, fix the risen code (not the test), and run `prove` again.
7. **Never weaken a test to make it pass.** Do not lower the run count, narrow the generators to avoid a failing case, or delete an exploit. If a test itself is wrong, say why in the chat before changing it.
8. **Record what the tests found.** When a property fails and leads to a fix, add a short note to the package's spec under "Behaviours found by testing". These notes go into the Kiro write-up.

## Hook: Prove on save

Save this as `.kiro/hooks/prove-on-save.json` in your own project.

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "Prove on save",
      "trigger": "PostFileSave",
      "action": {
        "type": "agent",
        "prompt": "A file in a risen package was saved. Run the necromancer prove tool for that package (the folder name under crypt/). Report the headline numbers: equivalence runs passed, exploits blocked, mutants caught, and the verdict. If there is a counterexample, explain in plain words what input breaks it and why."
      },
      "description": "Runs prove whenever risen code is saved.",
      "matcher": "crypt[\\\\/][^\\\\/]+[\\\\/]risen[\\\\/].*\\.js$",
      "enabled": true
    }
  ]
}
```
