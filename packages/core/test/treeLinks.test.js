'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const core = require('../src');
const { findLinks, assertNoLinks } = require('../src/treeLinks');

async function tree(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-links-'));
    t.after(() => fs.remove(dir));
    await fs.outputFile(path.join(dir, 'a.txt'), 'a');
    await fs.outputFile(path.join(dir, 'sub', 'deep', 'b.txt'), 'b');
    return dir;
}

test('findLinks returns nothing for a tree without links', async (t) => {
    assert.deepStrictEqual(await findLinks(await tree(t)), []);
});

test('findLinks lists file and directory links, relative and absolute, without following them', async (t) => {
    const dir = await tree(t);
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-links-out-'));
    t.after(() => fs.remove(outside));
    await fs.outputFile(path.join(outside, 'inner', 'x.txt'), 'x');
    await fs.symlink('../a.txt', path.join(dir, 'sub', 'rel-file'));
    await fs.symlink(outside, path.join(dir, 'sub', 'deep', 'abs-dir'));
    await fs.symlink('sub', path.join(dir, 'rel-dir'));
    await fs.symlink('/no/such/target', path.join(dir, 'dangling'));
    assert.deepStrictEqual(await findLinks(dir), ['dangling', 'rel-dir', path.join('sub', 'deep', 'abs-dir'), path.join('sub', 'rel-file')]);
});

test('assertNoLinks passes a clean tree and names the links of another', async (t) => {
    const dir = await tree(t);
    await assertNoLinks(dir, 'the template');
    for (let i = 0; i < 8; i++) await fs.symlink('a.txt', path.join(dir, `link-${i}`));
    await assert.rejects(assertNoLinks(dir, 'the template'), (err) =>
        /^the template contains symbolic links, which templates must not have: link-0, link-1, link-2, link-3, link-4/.test(err.message)
        && !err.message.includes('link-7'));
});

test('core exports the link helpers', () => {
    assert.strictEqual(core.findLinks, findLinks);
    assert.strictEqual(core.assertNoLinks, assertNoLinks);
});
