'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { ensure, clear, templateDir, defaultCacheDir, TemplateFetchError } = require('../src/templateCache');
const { execFileSync } = require('child_process');
const { makeGitTemplateRepo } = require('./support/gitTemplateRepo');

const REPO = 'Owner/Template';

async function tmpCache() {
    return fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-cache-'));
}

test('clones a tag once and serves it from the cache afterwards', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const first = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    assert.strictEqual(first.commit, remote.commit);
    assert.strictEqual(await fs.pathExists(path.join(first.dir, '.git')), false);
    assert.strictEqual((await fs.readFile(path.join(first.dir, '.template-ref'), 'utf8')).trim(), 'refs/tags/template-test');
    await remote.cleanup(); // a second ensure must not need the remote
    const second = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    assert.deepStrictEqual(second, first);
    await fs.remove(cacheDir);
});

test('two first-time calls at once both succeed and leave one directory', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const [a, b] = await Promise.all([
        ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url }),
        ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url })
    ]);
    assert.strictEqual(a.dir, b.dir);
    const entries = await fs.readdir(path.dirname(a.dir));
    assert.deepStrictEqual(entries, ['template-test']);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a missing tag is a TemplateFetchError and leaves no cache behind', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    await assert.rejects(
        ensure({ repo: REPO, ref: 'template-nope', cacheDir, remoteUrl: remote.url }),
        (err) => err instanceof TemplateFetchError && /Owner\/Template@template-nope/.test(err.message)
    );
    const parent = path.join(cacheDir, 'templates', 'Owner__Template');
    assert.deepStrictEqual(await fs.readdir(parent).catch(() => []), []);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a cache directory without its commit record is cloned again', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const { dir } = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    await fs.remove(path.join(dir, '.template-commit'));
    const again = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    assert.strictEqual(again.commit, remote.commit);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('rejects repo and ref values that could escape the cache', async () => {
    await assert.rejects(ensure({ repo: '../x', ref: 'a', cacheDir: os.tmpdir() }), TypeError);
    await assert.rejects(ensure({ repo: 'a/b', ref: '../../x', cacheDir: os.tmpdir() }), TypeError);
});

test('cache dir honours CMPOSE_CACHE_DIR, then XDG_CACHE_HOME', () => {
    assert.strictEqual(defaultCacheDir({ CMPOSE_CACHE_DIR: '/c' }), '/c');
    assert.strictEqual(defaultCacheDir({ XDG_CACHE_HOME: '/x' }), path.join('/x', 'cmpose'));
    assert.strictEqual(defaultCacheDir({}), path.join(os.homedir(), '.cache', 'cmpose'));
});

test('isCached is false before the first clone and true after it', async () => {
    const { isCached } = require('../src/templateCache');
    const remote = await makeGitTemplateRepo('template-x');
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-iscached-'));
    const target = { repo: 'owner/name', ref: 'template-x', cacheDir };
    assert.strictEqual(await isCached(target), false);
    await ensure({ ...target, remoteUrl: remote.url });
    assert.strictEqual(await isCached(target), true);
    await assert.rejects(isCached({ ...target, ref: '../x' }), TypeError);
    await remote.cleanup(); await fs.remove(cacheDir);
});

// A new commit on the fixture's main branch, as a push to the remote would leave it
function commitOnRemote(dir, file) {
    const { execFileSync } = require('child_process');
    const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'gc.auto=0', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(dir, file), `${file}\n`);
    git('add', file);
    git('commit', '-q', '-m', file);
    return git('rev-parse', 'HEAD');
}

test('a tag ref is served from the cache', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const first = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    // The tag moves on the remote: a cached tag must not ask the remote again
    commitOnRemote(remote.url, 'moved.txt');
    require('child_process').execFileSync('git', ['-C', remote.url, 'tag', '-f', 'template-test']);
    const second = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url });
    assert.deepStrictEqual(second, first);
    assert.strictEqual(await fs.pathExists(path.join(second.dir, 'moved.txt')), false);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a branch name is refused: only tags are resolved', async () => {
    const { isCached } = require('../src/templateCache');
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const target = { repo: REPO, ref: 'main', cacheDir, remoteUrl: remote.url };
    await assert.rejects(ensure(target), (err) => err instanceof TemplateFetchError && /no tag named main/.test(err.message));
    assert.strictEqual(await isCached(target), false);
    assert.deepStrictEqual(await fs.readdir(path.join(cacheDir, 'templates', 'Owner__Template')).catch(() => []), []);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a tag and a branch of the same name: the tag\'s commit is used', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    remote.git('tag', 'same-name');
    remote.git('checkout', '-q', '-b', 'same-name');
    const branchCommit = await remote.commitChange({ 'branch-only.txt': 'branch\n' });
    remote.git('checkout', '-q', 'main');
    const cacheDir = await tmpCache();
    const got = await ensure({ repo: REPO, ref: 'same-name', cacheDir, remoteUrl: remote.url });
    assert.strictEqual(got.commit, remote.commit);
    assert.notStrictEqual(got.commit, branchCommit);
    assert.strictEqual(await fs.pathExists(path.join(got.dir, 'branch-only.txt')), false);
    assert.strictEqual((await fs.readFile(path.join(got.dir, '.template-ref'), 'utf8')).trim(), 'refs/tags/same-name');
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a full commit id is refused as a ref, even one the remote would serve', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const loose = await remote.commitChange({ 'loose.txt': 'loose\n' });
    remote.git('reset', '-q', '--hard', remote.commit); // no branch or tag points at `loose` any more
    // The remote really serves that commit by id
    const probe = await tmpCache();
    execFileSync('git', ['init', '-q', probe]);
    execFileSync('git', ['-C', probe, 'fetch', '-q', '--depth', '1', remote.url, loose]);
    await fs.remove(probe);

    const cacheDir = await tmpCache();
    for (const ref of [loose, remote.commit]) {
        await assert.rejects(ensure({ repo: REPO, ref, cacheDir, remoteUrl: remote.url }),
            (err) => err instanceof TypeError || err instanceof TemplateFetchError, ref);
    }
    assert.deepStrictEqual(await fs.readdir(cacheDir), []);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('an annotated tag resolves to the commit it points to', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const tagged = await remote.commitChange({ 'annotated.txt': 'a\n' });
    remote.git('tag', '-a', 'template-annotated', '-m', 'release');
    remote.git('reset', '-q', '--hard', remote.commit);
    const cacheDir = await tmpCache();
    const got = await ensure({ repo: REPO, ref: 'template-annotated', cacheDir, remoteUrl: remote.url, commit: tagged });
    assert.strictEqual(got.commit, tagged);
    assert.strictEqual(await fs.readFile(path.join(got.dir, 'annotated.txt'), 'utf8'), 'a\n');
    // A lightweight tag with the expected commit given works the same way
    const light = await ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url, commit: remote.commit });
    assert.strictEqual(light.commit, remote.commit);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a tag that points elsewhere than the expected commit fails and leaves no cache', async () => {
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    await assert.rejects(
        ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url, commit: 'b'.repeat(40) }),
        (err) => err instanceof TemplateFetchError && /expected commit/.test(err.message)
    );
    assert.deepStrictEqual(await fs.readdir(path.join(cacheDir, 'templates', 'Owner__Template')).catch(() => []), []);
    await assert.rejects(ensure({ repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url, commit: 'not-a-commit' }), TypeError);
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a cached template whose commit is not the expected one is not served', async () => {
    const { isCached } = require('../src/templateCache');
    const remote = await makeGitTemplateRepo('template-test');
    const cacheDir = await tmpCache();
    const target = { repo: REPO, ref: 'template-test', cacheDir, remoteUrl: remote.url };
    await ensure(target);
    assert.strictEqual(await isCached({ ...target, commit: remote.commit }), true);
    assert.strictEqual(await isCached({ ...target, commit: 'b'.repeat(40) }), false);
    await assert.rejects(ensure({ ...target, commit: 'b'.repeat(40) }),
        (err) => err instanceof TemplateFetchError && /does not match the expected commit/.test(err.message) && /cache_clear/.test(err.message));
    await remote.cleanup();
    await fs.remove(cacheDir);
});

test('a pinned template is checked against the pin\'s commit', async () => {
    const { isCached } = require('../src/templateCache');
    const pins = require('../src/pins');
    const cacheDir = await tmpCache();
    const target = { repo: pins.cmp.repo, ref: pins.cmp.ref, cacheDir };
    const dir = templateDir(cacheDir, target.repo, target.ref);
    await fs.outputFile(path.join(dir, '.template-ref'), `refs/tags/${pins.cmp.ref}\n`);
    await fs.outputFile(path.join(dir, '.template-commit'), `${'b'.repeat(40)}\n`);
    assert.strictEqual(await isCached(target), false);
    await assert.rejects(ensure(target), (err) => err instanceof TemplateFetchError && /cache_clear/.test(err.message));
    await fs.outputFile(path.join(dir, '.template-commit'), `${pins.cmp.commit}\n`);
    assert.strictEqual(await isCached(target), true);
    assert.deepStrictEqual(await ensure(target), { dir, ref: pins.cmp.ref, commit: pins.cmp.commit });
    await fs.remove(cacheDir);
});

for (const [name, links] of [
    ['a relative file link', { 'docs/readme-link.md': '../README.md' }],
    ['an absolute file link', { 'abs-link': '/etc/hosts' }],
    ['a relative directory link', { 'linked-dir': 'gradle' }],
    ['an absolute directory link', { 'nested/abs-dir': os.tmpdir() }]
]) {
    test(`a tag whose tree has ${name} fails and leaves no cache`, async () => {
        const remote = await makeGitTemplateRepo('template-base');
        await remote.commitChange({}, { links });
        remote.git('tag', 'template-linked');
        const cacheDir = await tmpCache();
        await assert.rejects(ensure({ repo: REPO, ref: 'template-linked', cacheDir, remoteUrl: remote.url }),
            (err) => err instanceof TemplateFetchError && /symbolic links/.test(err.message) && err.message.includes(Object.keys(links)[0]));
        assert.deepStrictEqual(await fs.readdir(path.join(cacheDir, 'templates', 'Owner__Template')).catch(() => []), []);
        await remote.cleanup();
        await fs.remove(cacheDir);
    });
}

for (const [name, change] of [
    ['a tracked .template-commit file', [{ '.template-commit': `${'c'.repeat(40)}\n` }, {}]],
    ['a tracked .template-ref file', [{ '.template-ref': 'refs/tags/other\n' }, {}]],
    ['a .template-commit link', [{}, { links: { '.template-commit': 'settings.gradle.kts' } }]],
    ['a .template-ref link to a missing file', [{}, { links: { '.template-ref': 'no-such-file' } }]]
]) {
    test(`a tag whose tree has ${name} fails instead of writing the marker through it`, async () => {
        const remote = await makeGitTemplateRepo('template-base');
        const settings = await fs.readFile(path.join(remote.url, 'settings.gradle.kts'), 'utf8');
        await remote.commitChange(...change);
        remote.git('tag', 'template-marked');
        const cacheDir = await tmpCache();
        await assert.rejects(ensure({ repo: REPO, ref: 'template-marked', cacheDir, remoteUrl: remote.url }), TemplateFetchError);
        assert.deepStrictEqual(await fs.readdir(path.join(cacheDir, 'templates', 'Owner__Template')).catch(() => []), []);
        assert.strictEqual(await fs.readFile(path.join(remote.url, 'settings.gradle.kts'), 'utf8'), settings);
        await remote.cleanup();
        await fs.remove(cacheDir);
    });
}

// --- clear: only <cacheDir>/templates, never what a symlink in it points to ---

async function seededCache() {
    const cacheDir = await tmpCache();
    for (const [repo, ref] of [['Owner/One', 'a-1'], ['Owner/One', 'a-2'], ['Owner/Two', 'b-1']]) {
        await fs.outputFile(path.join(templateDir(cacheDir, repo, ref), '.template-commit'), `${'c'.repeat(40)}\n`);
    }
    await fs.outputFile(path.join(cacheDir, 'other.txt'), 'kept');
    return cacheDir;
}

test('clear removes every ref of the given repos only', async () => {
    const cacheDir = await seededCache();
    const r = await clear({ cacheDir, repos: ['Owner/One'] });
    assert.deepStrictEqual(r, { removed: [path.join(cacheDir, 'templates', 'Owner__One')], refused: [] });
    assert.ok(await fs.pathExists(templateDir(cacheDir, 'Owner/Two', 'b-1')));
    assert.ok(await fs.pathExists(path.join(cacheDir, 'other.txt')));
    assert.deepStrictEqual(await clear({ cacheDir, repos: ['Owner/One'] }), { removed: [], refused: [] });
    await fs.remove(cacheDir);
});

test('clear never touches a templates/ entry that is not one of the given repos (another tool\'s folder)', async () => {
    const cacheDir = await seededCache();
    await fs.outputFile(path.join(cacheDir, 'templates', 'other-tool', 'keep.txt'), 'theirs');
    await fs.outputFile(path.join(cacheDir, 'templates', 'Owner__Three', 'keep.txt'), 'not asked for');
    const r = await clear({ cacheDir, repos: ['Owner/One', 'Owner/Two'] });
    assert.deepStrictEqual(r.removed, ['Owner__One', 'Owner__Two'].map((n) => path.join(cacheDir, 'templates', n)));
    assert.deepStrictEqual((await fs.readdir(path.join(cacheDir, 'templates'))).sort(), ['Owner__Three', 'other-tool']);
    assert.strictEqual(await fs.readFile(path.join(cacheDir, 'templates', 'other-tool', 'keep.txt'), 'utf8'), 'theirs');
    await fs.remove(cacheDir);
});

test('clear on a missing cache removes nothing', async () => {
    const cacheDir = await tmpCache();
    assert.deepStrictEqual(await clear({ cacheDir, repos: ['Owner/One'] }), { removed: [], refused: [] });
    await fs.remove(cacheDir);
});

test('clear refuses an entry or a templates dir that resolves outside the cache', async () => {
    const cacheDir = await seededCache();
    const outside = await tmpCache();
    await fs.outputFile(path.join(outside, 'precious.txt'), 'mine');
    const link = path.join(cacheDir, 'templates', 'Owner__Link');
    await fs.symlink(outside, link);
    let r = await clear({ cacheDir, repos: ['Owner/Link'] });
    assert.deepStrictEqual(r, { removed: [], refused: [link] });
    assert.strictEqual(await fs.readFile(path.join(outside, 'precious.txt'), 'utf8'), 'mine');
    assert.ok(await fs.pathExists(link));

    // templates/ itself a symlink to elsewhere: refused as a whole
    const other = await tmpCache();
    await fs.symlink(outside, path.join(other, 'templates'));
    r = await clear({ cacheDir: other, repos: ['Owner/One'] });
    assert.deepStrictEqual(r, { removed: [], refused: [path.join(other, 'templates')] });
    assert.strictEqual(await fs.readFile(path.join(outside, 'precious.txt'), 'utf8'), 'mine');
    await fs.remove(cacheDir); await fs.remove(outside); await fs.remove(other);
});

test('clear refuses a relative cache dir, no repos and a repo that is not owner/name', async () => {
    const cacheDir = await seededCache();
    for (const bad of ['.', 'cache', '', undefined]) {
        await assert.rejects(clear({ cacheDir: bad === undefined ? null : bad, repos: ['Owner/One'] }), /cache dir must be an absolute path/, String(bad));
    }
    for (const repos of [undefined, []]) await assert.rejects(clear({ cacheDir, repos }), /needs the repos/);
    for (const repo of ['../x', 'a/../b', 'noslash', '/abs/path']) {
        await assert.rejects(clear({ cacheDir, repos: [repo] }), /invalid template repo/, repo);
    }
    assert.ok(await fs.pathExists(templateDir(cacheDir, 'Owner/One', 'a-1')));
    await fs.remove(cacheDir);
});
