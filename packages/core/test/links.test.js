'use strict';
// Generation never follows symbolic links: a template copy holding one is refused, and the file operations that take a
// path from template content stay inside the project
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { seedTemplate } = require('./support/seedTemplate');
const { seedGameTemplate } = require('./support/seedGameTemplate');
const { writeMiniProject } = require('./support/gameFixtures');
const { fixtureCopy } = require('./backend-helpers');
const { validate } = require('../src/validate');
const { generateCmpProject } = require('../src/generate');
const { validateBackend } = require('../src/backend/validate');
const { generateBackend } = require('../src/backend/generate');
const { applyMarkerOption } = require('../src/backend/options');
const { validateGame } = require('../src/game/validate');
const { generateGame } = require('../src/game/generate');
const { applyFlags } = require('../src/game/flags');
const { cleanImlFiles, cleanEmptyDirs, processAllFiles } = require('../src/fileService');
const { insideReal } = require('../src/treeLinks');

const LINKS_ERROR = /The template copy contains symbolic links, which templates must not have: /;
const SENTINEL = 'keep me\n';

async function tmp(t, prefix) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    t.after(() => fs.remove(dir));
    return dir;
}

// A sibling folder outside the project with a sentinel file that must survive untouched
async function outsideDir(t) {
    const dir = await tmp(t, 'cmpose-outside-');
    await fs.outputFile(path.join(dir, 'victim', 'sentinel.txt'), SENTINEL);
    return dir;
}

async function assertSentinel(outside) {
    assert.equal(await fs.readFile(path.join(outside, 'victim', 'sentinel.txt'), 'utf8'), SENTINEL);
}

test('generateCmpProject refuses a template copy holding a symbolic link before changing anything', async (t) => {
    const projectDir = await tmp(t, 'cmpose-gen-links-');
    await seedTemplate(projectDir);
    const outside = await outsideDir(t);
    await fs.symlink(outside, path.join(projectDir, 'composeApp', 'shared-res'));
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0' });
    await assert.rejects(generateCmpProject(value, { projectDir }), (err) => LINKS_ERROR.test(err.message) && err.message.endsWith(': composeApp/shared-res'));
    for (const kept of ['.template-ref', 'LICENSE', 'Multiplatform.iml']) assert.ok(await fs.pathExists(path.join(projectDir, kept)), kept);
    await assertSentinel(outside);
});

test('generateCmpProject refuses a backend template copy holding a symbolic link before changing anything', async (t) => {
    const projectDir = await tmp(t, 'cmpose-gen-links-');
    await seedTemplate(projectDir);
    const backendDir = await fixtureCopy(t);
    const outside = await outsideDir(t);
    await fs.symlink(outside, path.join(backendDir, 'docs-link'));
    const { value } = validate({
        projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { backend: true }
    });
    await assert.rejects(generateCmpProject(value, { projectDir, backendTemplate: { dir: backendDir } }),
        /The backend template copy contains symbolic links, which templates must not have: docs-link$/);
    assert.ok(await fs.pathExists(path.join(projectDir, '.template-ref')));
    assert.ok(await fs.pathExists(path.join(backendDir, 'docs-link')));
    await assertSentinel(outside);
});

test('generateBackend refuses a template copy holding a symbolic link before changing anything', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, 'LICENSE'), 'MIT License\n');
    await fs.symlink('../README.md', path.join(projectDir, 'tools', 'readme-link'));
    const { ok, value, errors } = validateBackend({
        projectName: 'MyApp', appName: 'my-app', packageName: 'com.example.myapp', outputDir: path.resolve('/out')
    });
    assert.ok(ok, JSON.stringify(errors));
    await assert.rejects(generateBackend(value, { projectDir }), LINKS_ERROR);
    for (const kept of ['LICENSE', 'tools/sharing-paths.txt', 'tools/gate.sh']) assert.ok(await fs.pathExists(path.join(projectDir, kept)), kept);
});

test('generateGame refuses a template copy holding a symbolic link before changing anything', async (t) => {
    const projectDir = await tmp(t, 'cmpose-game-links-');
    await seedGameTemplate(projectDir, { full: true });
    await fs.outputFile(path.join(projectDir, 'LICENSE'), 'MIT License\n');
    const outside = await outsideDir(t);
    await fs.symlink(path.join(outside, 'victim'), path.join(projectDir, 'Assets', 'Linked'));
    const r = validateGame({ projectName: 'SkyHopper', appName: 'Sky Hopper', packageName: 'com.acme.skyhopper' });
    assert.ok(r.ok, r.error);
    await assert.rejects(generateGame(r.value, { projectDir }), LINKS_ERROR);
    assert.ok(await fs.pathExists(path.join(projectDir, 'LICENSE')));
    await assertSentinel(outside);
});

test('insideReal keeps a path inside the real project and refuses one through a link or a link itself', async (t) => {
    const root = await tmp(t, 'cmpose-inside-');
    const outside = await outsideDir(t);
    await fs.outputFile(path.join(root, 'a', 'b.txt'), 'b');
    await fs.symlink(outside, path.join(root, 'out'));
    await fs.symlink(path.join(outside, 'victim', 'sentinel.txt'), path.join(root, 'a', 'file-link'));
    for (const rel of ['a', 'a/b.txt', 'a/missing/deeper.txt', 'new.txt']) assert.equal(await insideReal(root, rel), true, rel);
    for (const rel of ['out', 'out/victim', 'out/victim/sentinel.txt', 'out/missing.txt', 'a/file-link', '..', '../x', '', '.']) {
        assert.equal(await insideReal(root, rel), false, rel);
    }
});

test('applyMarkerOption off refuses a paths-file line under a directory link to outside the project', async (t) => {
    const dir = await fixtureCopy(t);
    const outside = await outsideDir(t);
    await fs.symlink(outside, path.join(dir, 'linked'));
    await fs.appendFile(path.join(dir, 'tools', 'sample-paths.txt'), 'linked/victim\n');
    await assert.rejects(applyMarkerOption(dir, 'sample', false),
        /tools\/sample-paths\.txt: 'linked\/victim' must be a relative path inside the project/);
    await assertSentinel(outside);
});

// A flag project whose only flag removes paths (applyFlags refuses a path before anything is removed)
async function flagProject(t, paths, renders = { '3d': null }) {
    const dir = await tmp(t, 'cmpose-flags-links-');
    await writeMiniProject(dir);
    await fs.outputJson(path.join(dir, '.cmpose', 'flags.json'), {
        flags: { alpha: { define: 'CMPOSE_ALPHA', paths } },
        renders
    });
    return dir;
}

test('applyFlags refuses a removal under a directory link to outside the project', async (t) => {
    const dir = await flagProject(t, ['Assets/Linked/victim']);
    const outside = await outsideDir(t);
    await fs.symlink(outside, path.join(dir, 'Assets', 'Linked'));
    await assert.rejects(applyFlags(dir, { off: ['alpha'] }), /alpha: 'Assets\/Linked\/victim' must be a path inside the project/);
    await assertSentinel(outside);
});

test('applyFlags refuses a removal whose .meta is a link to outside the project', async (t) => {
    const dir = await flagProject(t, ['Assets/Gone']);
    const outside = await outsideDir(t);
    await fs.outputFile(path.join(dir, 'Assets', 'Gone', 'x.txt'), 'x');
    await fs.symlink(path.join(outside, 'victim', 'sentinel.txt'), path.join(dir, 'Assets', 'Gone.meta'));
    await assert.rejects(applyFlags(dir, { off: ['alpha'] }), /alpha: 'Assets\/Gone\.meta' must be a path inside the project/);
    assert.ok(await fs.pathExists(path.join(dir, 'Assets', 'Gone', 'x.txt')));
    await assertSentinel(outside);
});

test('applyFlags refuses a render layer that is a link to outside the project', async (t) => {
    const dir = await flagProject(t, [], { '3d': null, '2d': '.cmpose/layers/render-2d' });
    const outside = await outsideDir(t);
    await fs.ensureDir(path.join(dir, '.cmpose', 'layers'));
    await fs.symlink(outside, path.join(dir, '.cmpose', 'layers', 'render-2d'));
    await assert.rejects(applyFlags(dir, { render: '2d' }), /render 2d: '\.cmpose\/layers\/render-2d' must be a path inside the project/);
    await assertSentinel(outside);
});

test('cleanImlFiles and cleanEmptyDirs do not descend into a directory link', async (t) => {
    const dir = await tmp(t, 'cmpose-clean-links-');
    const outside = await tmp(t, 'cmpose-outside-');
    await fs.outputFile(path.join(outside, 'Other.iml'), '<module />\n');
    await fs.ensureDir(path.join(outside, 'empty', 'deeper'));
    await fs.outputFile(path.join(dir, 'Own.iml'), '<module />\n');
    await fs.ensureDir(path.join(dir, 'own-empty'));
    await fs.symlink(outside, path.join(dir, 'linked'));

    await cleanImlFiles(dir);
    assert.equal(await fs.pathExists(path.join(dir, 'Own.iml')), false);
    assert.ok(await fs.pathExists(path.join(outside, 'Other.iml')));

    await cleanEmptyDirs(dir);
    assert.equal(await fs.pathExists(path.join(dir, 'own-empty')), false);
    assert.ok(await fs.pathExists(path.join(outside, 'empty', 'deeper')));
});

test('processAllFiles does not rewrite a file through a file link', async (t) => {
    const dir = await tmp(t, 'cmpose-process-links-');
    const outside = await tmp(t, 'cmpose-outside-');
    const target = path.join(outside, 'Other.kt');
    const content = 'package io.example.old\n';
    await fs.outputFile(target, content);
    await fs.outputFile(path.join(dir, 'Own.kt'), content);
    await fs.symlink(target, path.join(dir, 'Linked.kt'));
    await processAllFiles(dir, 'io.example.old', 'com.acme.renamed', 'Old', 'New', 'New App', { minSdk: '24', iosVersion: '15.0' });
    assert.equal(await fs.readFile(path.join(dir, 'Own.kt'), 'utf8'), 'package com.acme.renamed\n');
    assert.equal(await fs.readFile(target, 'utf8'), content);
});

test('applyFlags does not rewrite a C# file link', async (t) => {
    const dir = await flagProject(t, []);
    const outside = await tmp(t, 'cmpose-outside-');
    const target = path.join(outside, 'Other.cs');
    const content = '// cmpose:alpha\nclass Other { }\n// /cmpose:alpha\n';
    await fs.outputFile(target, content);
    await fs.symlink(target, path.join(dir, 'Assets', 'Linked.cs'));
    await applyFlags(dir);
    assert.equal(await fs.readFile(target, 'utf8'), content);
});
