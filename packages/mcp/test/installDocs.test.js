'use strict';
// The install commands in the READMEs and the guide pin the package version, and that version is
// the one in packages/mcp/package.json, so a release updates them together.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..', '..');
const { version } = require('../package.json');
const DOCS = ['README.md', 'packages/mcp/README.md', 'docs/guide.html'];
// `npx -y @cmpose/mcp...` on a command line, or `"-y", "@cmpose/mcp..."` in a JSON args array.
const INSTALL = /-y"?,?\s+"?@cmpose\/mcp(@[^\s"`<]*)?/g;

const installs = (doc) => [...fs.readFileSync(path.join(ROOT, doc), 'utf8').matchAll(INSTALL)].map((m) => m[0]);

for (const doc of DOCS) {
    test(`${doc} pins @cmpose/mcp to the package version in every install command`, () => {
        const found = installs(doc);
        assert.ok(found.length > 0, `${doc} has no install command`);
        for (const install of found) assert.ok(install.endsWith(`@cmpose/mcp@${version}`), `${doc}: ${install}`);
    });
}

for (const doc of ['README.md', 'packages/mcp/README.md']) {
    test(`${doc} asks to pin the version and update it on purpose`, () => {
        assert.match(fs.readFileSync(path.join(ROOT, doc), 'utf8'), /Pin the version and update it on purpose/);
    });
}
