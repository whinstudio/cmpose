'use strict';
const path = require('path');
const fs = require('fs-extra');

const SHOWN_LINKS = 5;

// The symbolic links under dir, as paths relative to it (sorted). Links are listed, never followed.
async function findLinks(dir) {
    const links = [];
    const walk = async (rel) => {
        const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true });
        for (const entry of entries) {
            const child = rel ? path.join(rel, entry.name) : entry.name;
            if (entry.isSymbolicLink()) links.push(child);
            else if (entry.isDirectory()) await walk(child);
        }
    };
    await walk('');
    return links.sort();
}

// Throws when dir holds any symbolic link; label names the tree in the message
async function assertNoLinks(dir, label) {
    const links = await findLinks(dir);
    if (links.length === 0) return;
    const more = links.length > SHOWN_LINKS ? ` (and ${links.length - SHOWN_LINKS} more)` : '';
    throw new Error(`${label} contains symbolic links, which templates must not have: ${links.slice(0, SHOWN_LINKS).join(', ')}${more}`);
}

const isInside = (root, p) => {
    const rel = path.relative(root, p);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

// Whether root/rel stays inside root (never root itself): the real path of its deepest existing ancestor is inside
// root's real path, and the path itself is not a symbolic link
async function insideReal(root, rel) {
    const target = path.resolve(root, rel);
    if (!isInside(path.resolve(root), target)) return false;
    const stat = await fs.lstat(target).catch((err) => {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
        throw err;
    });
    if (stat && stat.isSymbolicLink()) return false;
    const realRoot = await fs.realpath(root);
    for (let probe = target; ; probe = path.dirname(probe)) {
        try {
            const real = await fs.realpath(probe);
            return probe === target ? isInside(realRoot, real) : real === realRoot || isInside(realRoot, real);
        } catch (err) {
            if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
        }
    }
}

module.exports = { findLinks, assertNoLinks, insideReal };
