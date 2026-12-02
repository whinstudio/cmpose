'use strict';
// The publish workflow: manual trigger, an OIDC token and read-only contents, actions pinned to a commit, the test
// suite and the privacy scan before publishing, then both packages published with provenance (core before mcp,
// which depends on it) through npm trusted publishing, without a token secret.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..', '..');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'publish.yml');

const read = () => fs.readFileSync(WORKFLOW, 'utf8');
const lines = () => read().split('\n');
// `run:` commands in file order, one entry per single-line run step
const runs = () => lines().map((l) => l.match(/^\s*(?:-\s+)?run:\s*(.+?)\s*$/)).filter(Boolean).map((m) => m[1]);
// `uses:` references in file order, with the trailing comment
const uses = () => lines().map((l) => l.match(/^\s*(?:-\s+)?uses:\s*(\S+)\s*(#.*)?$/)).filter(Boolean)
    .map((m) => ({ ref: m[1], comment: m[2] || '' }));

test('publish workflow runs only when started by hand', () => {
    const text = read();
    const on = text.match(/^on:\s*\n((?:[ \t]+.*\n?)+)/m);
    assert.ok(on, 'no on: block');
    const triggers = on[1].split('\n').filter((l) => /^ {2}\S/.test(l)).map((l) => l.trim().replace(/:.*$/, ''));
    assert.deepStrictEqual(triggers, ['workflow_dispatch']);
});

test('publish workflow grants only contents: read and id-token: write', () => {
    const text = read();
    const perms = text.match(/^permissions:\s*\n((?:[ \t]+.*\n?)+)/m);
    assert.ok(perms, 'no top-level permissions block');
    const entries = perms[1].split('\n').map((l) => l.trim()).filter(Boolean).sort();
    assert.deepStrictEqual(entries, ['contents: read', 'id-token: write']);
    assert.doesNotMatch(text, /^[ \t]+permissions:/m, 'a job widens the permissions');
});

test('publish workflow pins every action to a full commit with its version in a comment', () => {
    const found = uses();
    assert.ok(found.length > 0, 'no actions');
    for (const { ref, comment } of found) {
        assert.match(ref, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `not pinned to a commit: ${ref}`);
        assert.match(comment, /^# v\d+\.\d+\.\d+$/, `no version comment: ${ref}`);
    }
    assert.ok(found.some(({ ref }) => ref.startsWith('actions/checkout@')), 'no actions/checkout');
});

test('publish workflow sets up Node 24 (npm 11, needed by trusted publishing) with a pinned actions/setup-node', () => {
    assert.ok(uses().some(({ ref }) => /^actions\/setup-node@[0-9a-f]{40}$/.test(ref)), 'no pinned actions/setup-node');
    assert.match(read(), /node-version:\s*24\b/);
    assert.doesNotMatch(read(), /^\s*registry-url:/m);
});

test('publish workflow publishes only from develop', () => {
    assert.match(read(), /^\s*if:\s*github\.ref == 'refs\/heads\/develop'\s*$/m);
});

test('publish workflow keeps the checkout token out of the working tree', () => {
    assert.match(read(), /persist-credentials:\s*false/);
});

test('publish workflow installs, tests and scans before publishing core, then mcp, with provenance', () => {
    assert.deepStrictEqual(runs(), [
        'npm ci',
        'npm test',
        'npm run scan',
        'npm publish --provenance --access public -w packages/core',
        'npm publish --provenance --access public -w packages/mcp'
    ]);
});

test('publish workflow uses trusted publishing, not a token secret', () => {
    const text = read();
    assert.doesNotMatch(text, /secrets\./);
    assert.doesNotMatch(text, /NODE_AUTH_TOKEN|NPM_TOKEN/);
});
