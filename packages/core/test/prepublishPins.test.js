'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { pendingPins, pinProblems } = require('../scripts/check-pins');

test('a PENDING pin is reported, real tags pass', () => {
    assert.deepStrictEqual(pendingPins({ cmp: { ref: 'template-2026.10.14' }, game: { ref: 'game-template-2026.10.13.2' } }), []);
    assert.deepStrictEqual(pendingPins({ cmp: { ref: 'template-2026.10.14' }, game: { ref: 'game-template-PENDING' } }),
        ['game: game-template-PENDING']);
    assert.deepStrictEqual(pendingPins({ cmp: { ref: 'template-2026.10.14' }, backend: { ref: 'backend-template-PENDING' } }),
        ['backend: backend-template-PENDING']);
});

test('the backend pin names the backend template repo', () => {
    const pins = require('../src/pins');
    assert.strictEqual(pins.backend.repo, 'whinstudio/cmpose-backend-template');
    assert.match(pins.backend.ref, /^backend-template-/);
    assert.ok(Object.isFrozen(pins.backend));
});

test('prepublishOnly runs the pin check', () => {
    const pkg = require('../package.json');
    assert.strictEqual(pkg.scripts.prepublishOnly, 'node scripts/check-pins.js');
    const r = runCheckPins();
    const pending = pendingPins(require('../src/pins')).length > 0;
    assert.strictEqual(r.status, pending ? 1 : 0, r.stderr);
    assert.strictEqual(r.stdout, '');
    if (pending) assert.match(r.stderr, /PENDING/);
});

// The script with git ls-remote answered locally (test/fixtures/fake-ls-remote.js); no network access
function runCheckPins(answer = 'pins') {
    const fake = path.join(__dirname, 'fixtures', 'fake-ls-remote.js');
    return spawnSync(process.execPath, ['--require', fake, path.join(__dirname, '..', 'scripts', 'check-pins.js')], {
        encoding: 'utf8',
        env: { ...process.env, CMPOSE_FAKE_LS_REMOTE: answer }
    });
}

test('the pin check fails when a pinned tag names another commit on the remote', () => {
    const r = runCheckPins('other');
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.stdout, '');
    assert.match(r.stderr, /refusing to publish/);
    assert.match(r.stderr, /cmp: template-[^ ]+ is [0-9a-f]{40} on whinstudio\/cmpose-template, pinned [0-9a-f]{40}/);
});

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);
const pin = (fields) => ({ cmp: { repo: 'whinstudio/cmpose-template', ref: 'template-2026.10.14', commit: SHA_A, ...fields } });
const remote = (lines) => {
    const calls = [];
    const lsRemote = async (repo, ref) => { calls.push([repo, ref]); return typeof lines === 'function' ? lines(ref) : lines; };
    return { calls, lsRemote };
};

test('a pin whose tag names the pinned commit passes', async () => {
    const { calls, lsRemote } = remote(`${SHA_A}\trefs/tags/template-2026.10.14\n`);
    assert.deepStrictEqual(await pinProblems(pin({}), { lsRemote }), []);
    assert.deepStrictEqual(calls, [['whinstudio/cmpose-template', 'template-2026.10.14']]);
});

test('an annotated tag is compared by the commit it peels to', async () => {
    const peeled = `${SHA_B}\trefs/tags/template-2026.10.14\n${SHA_A}\trefs/tags/template-2026.10.14^{}\n`;
    assert.deepStrictEqual(await pinProblems(pin({}), remote(peeled)), []);
    const other = `${SHA_A}\trefs/tags/template-2026.10.14\n${SHA_C}\trefs/tags/template-2026.10.14^{}\n`;
    assert.deepStrictEqual(await pinProblems(pin({}), remote(other)),
        [`cmp: template-2026.10.14 is ${SHA_C} on whinstudio/cmpose-template, pinned ${SHA_A}`]);
});

test('a tag that names another commit is refused', async () => {
    assert.deepStrictEqual(await pinProblems(pin({}), remote(`${SHA_B}\trefs/tags/template-2026.10.14\n`)),
        [`cmp: template-2026.10.14 is ${SHA_B} on whinstudio/cmpose-template, pinned ${SHA_A}`]);
});

test('a tag missing on the remote is refused', async () => {
    assert.deepStrictEqual(await pinProblems(pin({}), remote('')),
        ['cmp: tag template-2026.10.14 not found on whinstudio/cmpose-template']);
    // a line for another ref does not count as the tag
    assert.deepStrictEqual(await pinProblems(pin({}), remote(`${SHA_A}\trefs/tags/template-2026.10.14-rc\n`)),
        ['cmp: tag template-2026.10.14 not found on whinstudio/cmpose-template']);
});

test('a remote that cannot be read is refused', async () => {
    const lsRemote = async () => { throw new Error('could not resolve host'); };
    assert.deepStrictEqual(await pinProblems(pin({}), { lsRemote }),
        ['cmp: could not read tag template-2026.10.14 of whinstudio/cmpose-template: could not resolve host']);
});

test('a pin whose commit is missing or not 40 hex characters is refused without asking the remote', async () => {
    for (const commit of [undefined, null, '', 'abc1234', SHA_A.toUpperCase(), `${SHA_A}0`, 'g'.repeat(40)]) {
        const { calls, lsRemote } = remote(`${SHA_A}\trefs/tags/template-2026.10.14\n`);
        assert.deepStrictEqual(await pinProblems(pin({ commit }), { lsRemote }),
            ['cmp: commit must be a full 40-character lowercase hex commit id'], String(commit));
        assert.deepStrictEqual(calls, []);
    }
});

test('a PENDING pin is left to pendingPins and not looked up', async () => {
    const { calls, lsRemote } = remote((ref) => `${SHA_A}\trefs/tags/${ref}\n`);
    const pins = { ...pin({}), game: { repo: 'whinstudio/cmpose-game-template', ref: 'game-template-PENDING', commit: null } };
    assert.deepStrictEqual(await pinProblems(pins, { lsRemote }), []);
    assert.deepStrictEqual(calls, [['whinstudio/cmpose-template', 'template-2026.10.14']]);
});

test('every problem is listed, one per pin', async () => {
    const pins = {
        cmp: { repo: 'whinstudio/cmpose-template', ref: 'template-2026.10.14', commit: SHA_A },
        game: { repo: 'whinstudio/cmpose-game-template', ref: 'game-template-2026.10.13', commit: 'short' },
        backend: { repo: 'whinstudio/cmpose-backend-template', ref: 'backend-template-2026.10.13', commit: SHA_C }
    };
    const { lsRemote } = remote((ref) => (ref.startsWith('template-') ? `${SHA_B}\trefs/tags/${ref}\n` : ''));
    assert.deepStrictEqual(await pinProblems(pins, { lsRemote }), [
        `cmp: template-2026.10.14 is ${SHA_B} on whinstudio/cmpose-template, pinned ${SHA_A}`,
        'game: commit must be a full 40-character lowercase hex commit id',
        'backend: tag backend-template-2026.10.13 not found on whinstudio/cmpose-backend-template'
    ]);
});

test('the shipped pins each carry a full commit id', async () => {
    const pins = require('../src/pins');
    const lsRemote = async (repo, ref) => `${Object.values(pins).find((p) => p.ref === ref).commit}\trefs/tags/${ref}\n`;
    assert.deepStrictEqual(await pinProblems(pins, { lsRemote }), []);
});
