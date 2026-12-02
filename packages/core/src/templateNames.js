'use strict';
const path = require('path');
const fs = require('fs-extra');

// The public template snapshots publish the files under .github/ as <name>.template (ci.yml.template,
// dependabot.yml.template); the project gets them back under their real names. Only the project's own .github/ is
// read: a server/ subtree is restored by its own generation.
const GITHUB_DIR = '.github';
const SUFFIX = '.template';

// The files under projectDir/.github named <name>.template, as paths relative to projectDir (sorted). Links are
// never followed.
async function templateNamedFiles(projectDir) {
    const found = [];
    const walk = async (rel) => {
        const entries = await fs.readdir(path.join(projectDir, rel), { withFileTypes: true }).catch((err) => {
            if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
            throw err;
        });
        for (const entry of entries) {
            const child = path.join(rel, entry.name);
            if (entry.isDirectory()) await walk(child);
            else if (entry.isFile() && entry.name.endsWith(SUFFIX) && entry.name.length > SUFFIX.length) found.push(child);
        }
    };
    await walk(GITHUB_DIR);
    return found.sort();
}

const posix = (rel) => rel.split(path.sep).join('/');

/** Renames every .github/**\/<name>.template under projectDir to <name>. Throws, before anything is renamed, when a
 * <name> already exists. Returns the restored paths (relative, with /). */
async function restoreTemplateNames(projectDir) {
    const files = await templateNamedFiles(projectDir);
    const moves = files.map((from) => ({ from, to: from.slice(0, -SUFFIX.length) }));
    for (const { from, to } of moves) {
        if (await fs.pathExists(path.join(projectDir, to))) {
            throw new Error(`The template has both ${posix(to)} and ${posix(from)}`);
        }
    }
    for (const { from, to } of moves) await fs.move(path.join(projectDir, from), path.join(projectDir, to));
    return moves.map(({ to }) => posix(to));
}

module.exports = { restoreTemplateNames };
