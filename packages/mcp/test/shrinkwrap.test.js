'use strict';
// The published package carries npm-shrinkwrap.json, so `npx @cmpose/mcp@<version>` installs exactly the dependency
// versions this repo tested (package-lock.json), not whatever the ranges resolve to on the day.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const MCP = path.join(ROOT, 'packages', 'mcp');
const { buildShrinkwrap } = require(path.join(ROOT, 'scripts', 'mcp-shrinkwrap.js'));
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const CORE = 'node_modules/@cmpose/core';

test('npm-shrinkwrap.json is the production tree of package-lock.json, with the released core', () => {
    const committed = read(path.join(MCP, 'npm-shrinkwrap.json'));
    const core = read(path.join(ROOT, 'packages', 'core', 'package.json'));
    assert.strictEqual(committed.packages[CORE].version, core.version);
    const built = buildShrinkwrap({
        rootLock: read(path.join(ROOT, 'package-lock.json')),
        mcpPkg: read(path.join(MCP, 'package.json')),
        corePkg: core,
        coreIntegrity: committed.packages[CORE].integrity
    });
    assert.deepStrictEqual(committed, built, 'regenerate with: node scripts/mcp-shrinkwrap.js');
});

test('every shrinkwrap entry is a registry tarball with an integrity hash; no link, no dev entry', () => {
    const { packages } = read(path.join(MCP, 'npm-shrinkwrap.json'));
    for (const [loc, entry] of Object.entries(packages)) {
        if (loc === '') continue;
        assert.match(entry.resolved || '', /^https:\/\/registry\.npmjs\.org\//, loc);
        assert.match(entry.integrity || '', /^sha512-/, loc);
        assert.ok(!entry.link && !entry.dev && !entry.devOptional, loc);
    }
});

test('the packed tarball contains npm-shrinkwrap.json', () => {
    const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: MCP, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const files = JSON.parse(r.stdout)[0].files.map((f) => f.path);
    assert.ok(files.includes('npm-shrinkwrap.json'), files.join(', '));
});
