#!/usr/bin/env node
'use strict';
// Writes packages/mcp/npm-shrinkwrap.json: the @cmpose/mcp production dependency tree taken from the workspace
// package-lock.json (same versions and integrity hashes the tests ran with), with @cmpose/core as the registry
// release of packages/core's version. Run after `npm version` and once that core version is on the registry
// (its integrity comes from `npm view`, or --core-integrity <sha512-...>).
// Usage: node scripts/mcp-shrinkwrap.js [--core-integrity <sri>]
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CORE_NAME = '@cmpose/core';
const CORE_AT = `node_modules/${CORE_NAME}`;

// Where Node finds `name` when required from lockfile location `from` (nearest node_modules up the tree)
function resolveIn(packages, from, name) {
    let loc = from;
    for (;;) {
        const candidate = loc ? `${loc}/node_modules/${name}` : `node_modules/${name}`;
        if (packages[candidate]) return candidate;
        if (!loc) return null;
        const i = loc.lastIndexOf('/node_modules/');
        loc = i >= 0 ? loc.slice(0, i) : '';
    }
}

// The location an installed @cmpose/mcp would see for a workspace lockfile location
function target(loc) {
    if (loc === 'packages/core') return CORE_AT;
    if (loc.startsWith('packages/core/')) return `${CORE_AT}/${loc.slice('packages/core/'.length)}`;
    if (loc.startsWith('packages/mcp/')) return loc.slice('packages/mcp/'.length);
    return loc;
}

function requiredDeps(entry) {
    const optionalPeers = entry.peerDependenciesMeta || {};
    return [
        ...Object.keys(entry.dependencies || {}),
        ...Object.keys(entry.optionalDependencies || {}),
        ...Object.keys(entry.peerDependencies || {}).filter((n) => !(optionalPeers[n] && optionalPeers[n].optional))
    ];
}

function buildShrinkwrap({ rootLock, mcpPkg, corePkg, coreIntegrity }) {
    const packages = rootLock.packages;
    const out = {};
    const seen = new Set();
    const visit = (from, entry) => {
        for (const name of requiredDeps(entry)) {
            const found = resolveIn(packages, from, name);
            if (!found) {
                if (entry.optionalDependencies && name in entry.optionalDependencies) continue;
                throw new Error(`${name} (needed by ${from || 'root'}) is not in package-lock.json`);
            }
            let source = found;
            let dep = packages[found];
            if (dep.link) { source = dep.resolved; dep = packages[source]; }
            if (seen.has(source)) continue;
            seen.add(source);
            const at = target(source);
            if (out[at]) throw new Error(`two lockfile entries map to ${at}`);
            if (source === 'packages/core') {
                out[at] = {
                    version: corePkg.version,
                    resolved: `https://registry.npmjs.org/${CORE_NAME}/-/core-${corePkg.version}.tgz`,
                    integrity: coreIntegrity,
                    license: corePkg.license,
                    dependencies: corePkg.dependencies,
                    engines: corePkg.engines
                };
            } else {
                const { dev, devOptional, ...kept } = dep;
                out[at] = kept;
            }
            visit(source, dep);
        }
    };
    visit('packages/mcp', mcpPkg);
    const sorted = {};
    for (const key of Object.keys(out).sort()) sorted[key] = out[key];
    return {
        name: mcpPkg.name,
        version: mcpPkg.version,
        lockfileVersion: 3,
        requires: true,
        packages: {
            '': {
                name: mcpPkg.name,
                version: mcpPkg.version,
                license: mcpPkg.license,
                dependencies: mcpPkg.dependencies,
                bin: mcpPkg.bin,
                engines: mcpPkg.engines
            },
            ...sorted
        }
    };
}

module.exports = { buildShrinkwrap };

if (require.main === module) {
    const root = path.join(__dirname, '..');
    const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
    const corePkg = read('packages/core/package.json');
    const flag = process.argv.indexOf('--core-integrity');
    const coreIntegrity = flag >= 0 ? process.argv[flag + 1]
        : execFileSync('npm', ['view', `${CORE_NAME}@${corePkg.version}`, 'dist.integrity'], { encoding: 'utf8' }).trim();
    if (!/^sha512-/.test(coreIntegrity || '')) {
        console.error(`no integrity for ${CORE_NAME}@${corePkg.version} (not on the registry yet?)`);
        process.exit(1);
    }
    const shrinkwrap = buildShrinkwrap({ rootLock: read('package-lock.json'), mcpPkg: read('packages/mcp/package.json'), corePkg, coreIntegrity });
    fs.writeFileSync(path.join(root, 'packages/mcp/npm-shrinkwrap.json'), `${JSON.stringify(shrinkwrap, null, 2)}\n`);
    console.log(`wrote packages/mcp/npm-shrinkwrap.json (${Object.keys(shrinkwrap.packages).length - 1} packages, ${CORE_NAME}@${corePkg.version})`);
}
