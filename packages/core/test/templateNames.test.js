'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');

const { restoreTemplateNames } = require('../src/templateNames');

async function project(t, files) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'template-names-'));
    t.after(() => fs.remove(dir));
    for (const [rel, content] of Object.entries(files)) await fs.outputFile(path.join(dir, rel), content);
    return dir;
}

const read = (dir, rel) => fs.readFile(path.join(dir, rel), 'utf8');
const exists = (dir, rel) => fs.pathExists(path.join(dir, rel));

test('every .template file under .github/ gets its real name back', async (t) => {
    const dir = await project(t, {
        '.github/workflows/ci.yml.template': 'name: ci\n',
        '.github/workflows/release.yaml.template': 'name: release\n',
        '.github/dependabot.yml.template': 'version: 2\n'
    });
    const restored = await restoreTemplateNames(dir);
    assert.deepEqual(restored, ['.github/dependabot.yml', '.github/workflows/ci.yml', '.github/workflows/release.yaml']);
    assert.equal(await read(dir, '.github/workflows/ci.yml'), 'name: ci\n');
    assert.equal(await read(dir, '.github/workflows/release.yaml'), 'name: release\n');
    assert.equal(await read(dir, '.github/dependabot.yml'), 'version: 2\n');
    for (const rel of ['.github/workflows/ci.yml.template', '.github/workflows/release.yaml.template', '.github/dependabot.yml.template']) {
        assert.equal(await exists(dir, rel), false, rel);
    }
});

test('a project without .template names is left as it is', async (t) => {
    const dir = await project(t, { '.github/workflows/ci.yml': 'name: ci\n', 'README.md': '# App\n' });
    assert.deepEqual(await restoreTemplateNames(dir), []);
    assert.equal(await read(dir, '.github/workflows/ci.yml'), 'name: ci\n');
});

test('a project without .github/ is left as it is', async (t) => {
    const dir = await project(t, { 'README.md': '# App\n' });
    assert.deepEqual(await restoreTemplateNames(dir), []);
    assert.equal(await exists(dir, '.github'), false);
});

test('.template files outside .github/ keep their names', async (t) => {
    const dir = await project(t, {
        'gradle/config.yml.template': 'x\n',
        'server/.github/workflows/ci.yml.template': 'name: server\n'
    });
    assert.deepEqual(await restoreTemplateNames(dir), []);
    assert.ok(await exists(dir, 'gradle/config.yml.template'));
    assert.ok(await exists(dir, 'server/.github/workflows/ci.yml.template'));
    assert.equal(await exists(dir, 'server/.github/workflows/ci.yml'), false);
});

test('a file named only .template keeps its name', async (t) => {
    const dir = await project(t, { '.github/.template': 'x\n' });
    assert.deepEqual(await restoreTemplateNames(dir), []);
    assert.ok(await exists(dir, '.github/.template'));
});

test('a .template file whose real name already exists is refused before anything is renamed', async (t) => {
    const dir = await project(t, {
        '.github/dependabot.yml.template': 'version: 2 # hidden\n',
        '.github/workflows/ci.yml': 'name: plain\n',
        '.github/workflows/ci.yml.template': 'name: hidden\n'
    });
    await assert.rejects(restoreTemplateNames(dir),
        { message: 'The template has both .github/workflows/ci.yml and .github/workflows/ci.yml.template' });
    assert.equal(await read(dir, '.github/workflows/ci.yml'), 'name: plain\n');
    assert.ok(await exists(dir, '.github/workflows/ci.yml.template'));
    assert.ok(await exists(dir, '.github/dependabot.yml.template'));
    assert.equal(await exists(dir, '.github/dependabot.yml'), false);
});
