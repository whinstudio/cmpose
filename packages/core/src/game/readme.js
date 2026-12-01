'use strict';
const path = require('path');
const fs = require('fs-extra');
const { removeMarkedBlock } = require('../readmeService');
const { GAME_SCHEMA } = require('./contract');

// The generated README keeps the <!-- cmpose:<flag> --> sections of the flags that are on; an older template's
// <!-- cmpose:ci --> section always goes (GameCI is not offered for games). A section goes with its flag when the flag
// is not a chosen public one or is in `off`: the flags applyFlags turned off, which include the internal ones (a flag
// that requires a public flag that is off, a kind's own). Returns false when the project has no README.
async function applyGameReadme(projectDir, { flags }, off = []) {
    const file = path.join(projectDir, 'README.md');
    if (!(await fs.pathExists(file))) return false;
    const on = new Set(flags);
    const before = await fs.readFile(file, 'utf8');
    let text = before;
    const gone = new Set([...GAME_SCHEMA.flags.filter((flag) => !on.has(flag)), ...off]);
    for (const flag of gone) text = removeMarkedBlock(text, `cmpose:${flag}`);
    text = removeMarkedBlock(text, 'cmpose:ci');
    if (text !== before) await fs.writeFile(file, text);
    return true;
}

module.exports = { applyGameReadme };
