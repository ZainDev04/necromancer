# Necromancer power

This power gives Kiro three tools that raise abandoned npm packages from the dead: `graveyard_scan`, `autopsy` and `prove`. It also adds the skill `raise-a-package`, which holds the full workflow and the rules for rewriting a package.

## Install

In Kiro, open the Powers panel and choose **Add Custom Power**. Then use one of these:

- **Import power from a repository URL**, and enter `https://github.com/ZainDev04/necromancer/tree/main/power`.
- **Import power from a folder**, and pick the `power/` folder of a local clone.

## Requirements

- Node.js 22 or newer. The MCP server starts with `npx -y github:ZainDev04/necromancer#v1.0.0`, the tagged release.
- A project folder open in Kiro that contains a `.kiro` directory. The server writes `crypt/` and `site/data/` there.

## Use

Ask Kiro to raise a dead package, for example "scan this project and raise the worst haunted dependency". Kiro follows the `raise-a-package` skill. The skill also contains the "Prove on save" hook to save in your project.

More: https://zaindev04.github.io/necromancer/
