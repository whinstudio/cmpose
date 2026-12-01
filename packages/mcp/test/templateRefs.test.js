'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const core = require('@cmpose/core');
const { runGenerate, runValidate } = require('../src/generate');
const { runGameGenerate, runGameValidate } = require('../src/gameGenerate');
const { runBackendGenerate, runBackendValidate } = require('../src/backendGenerate');

// Template refs the tools take: only the product's release tags, checked before anything is downloaded

const CMP = { projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo' };
const GAME = { projectName: 'SkyHopper', appName: 'Sky Hopper', packageName: 'com.acme.skyhopper' };
const BACKEND = { projectName: 'NotesBackend', appName: 'notes-api', packageName: 'com.acme.notes' };
const BACKEND_ON = { templateType: 'blank', featuresConfig: { backend: true } };
const NOT_TAGS = ['a'.repeat(40), 'develop', 'main', 'feature-x'];

const tmp = (t, prefix) => fs.mkdtemp(path.join(os.tmpdir(), prefix)).then((dir) => { t.after(() => fs.remove(dir)); return dir; });
const problems = (r) => (r.structuredContent && r.structuredContent.errors ? r.structuredContent.errors.map((e) => [e.field, e.code]) : []);

// Runs a tool with each ref and checks the refusal: one invalid_format error on field, nothing fetched or written
async function assertRefused(t, { tool, input, field, refs, hintRef }) {
    for (const ref of refs) {
        const outputDir = await tmp(t, 'cmpose-ref-out-');
        const cacheDir = await tmp(t, 'cmpose-ref-cache-');
        const calls = [];
        const cacheEnsure = async (req) => { calls.push(req); throw new Error('not expected'); };
        const r = await tool({ ...input, outputDir, [field]: ref }, { cacheDir, cacheEnsure, templateDir: null });
        assert.strictEqual(r.isError, true, `${field} ${ref}`);
        assert.deepStrictEqual(problems(r), [[field, 'invalid_format']], `${field} ${ref}`);
        assert.ok(r.structuredContent.errors[0].hint.includes(hintRef), r.structuredContent.errors[0].hint);
        assert.deepStrictEqual(calls, [], `${field} ${ref}`);
        assert.deepStrictEqual(await fs.readdir(outputDir), [], `${field} ${ref}`);
        assert.strictEqual(await fs.pathExists(path.join(cacheDir, 'templates')), false, `${field} ${ref}`);
    }
}

test('cmp_generate and cmp_validate refuse a commit id, a branch and another template\'s tag as templateRef', async (t) => {
    const refs = [...NOT_TAGS, 'game-template-2026.12.01', 'backend-template-2026.12.01'];
    for (const tool of [runGenerate, runValidate]) {
        await assertRefused(t, { tool, input: CMP, field: 'templateRef', refs, hintRef: core.pins.cmp.ref });
    }
});

test('cmp_generate and cmp_validate refuse a backendTemplateRef that is not a backend release tag', async (t) => {
    const refs = [...NOT_TAGS, 'template-2026.12.01', 'game-template-2026.12.01'];
    for (const tool of [runGenerate, runValidate]) {
        await assertRefused(t, { tool, input: { ...CMP, ...BACKEND_ON }, field: 'backendTemplateRef', refs, hintRef: core.pins.backend.ref });
    }
});

test('game_generate and game_validate refuse a templateRef that is not a game release tag', async (t) => {
    const refs = [...NOT_TAGS, 'template-2026.12.01', 'backend-template-2026.12.01'];
    for (const tool of [runGameGenerate, runGameValidate]) {
        await assertRefused(t, { tool, input: GAME, field: 'templateRef', refs, hintRef: core.pins.game.ref });
    }
});

test('backend_generate and backend_validate refuse a templateRef that is not a backend release tag', async (t) => {
    const refs = [...NOT_TAGS, 'template-2026.12.01', 'game-template-2026.12.01'];
    for (const tool of [runBackendGenerate, runBackendValidate]) {
        await assertRefused(t, { tool, input: BACKEND, field: 'templateRef', refs, hintRef: core.pins.backend.ref });
    }
});

test('the validate tools accept a release tag and warn when it is not the pinned one', async (t) => {
    const outputDir = await tmp(t, 'cmpose-ref-out-');
    const cacheDir = await tmp(t, 'cmpose-ref-cache-');
    const notPinned = (field, ref, pinned) => `${field} ${ref} is not the template this cmpose version pins (${pinned}); its commit is not verified.`;

    let r = await runValidate({ ...CMP, outputDir, templateRef: 'template-2026.11.30' }, { cacheDir });
    assert.strictEqual(r.structuredContent.ok, true, r.content[0].text);
    assert.deepStrictEqual(r.structuredContent.warnings, [notPinned('templateRef', 'template-2026.11.30', core.pins.cmp.ref)]);
    assert.match(r.content[0].text, /^Warning: templateRef template-2026\.11\.30 is not the template this cmpose version pins/m);

    r = await runValidate({ ...CMP, ...BACKEND_ON, outputDir, backendTemplateRef: 'backend-template-2026.11.30.1' }, { cacheDir });
    assert.strictEqual(r.structuredContent.ok, true, r.content[0].text);
    assert.deepStrictEqual(r.structuredContent.warnings,
        [notPinned('backendTemplateRef', 'backend-template-2026.11.30.1', core.pins.backend.ref)]);

    r = await runGameValidate({ ...GAME, outputDir, templateRef: 'game-template-2026.11.30' }, { cacheDir });
    assert.strictEqual(r.structuredContent.ok, true, r.content[0].text);
    assert.deepStrictEqual(r.structuredContent.warnings, [notPinned('templateRef', 'game-template-2026.11.30', core.pins.game.ref)]);

    r = await runBackendValidate({ ...BACKEND, outputDir, templateRef: 'backend-template-2026.11.30' });
    assert.strictEqual(r.structuredContent.ok, true, r.content[0].text);
    assert.deepStrictEqual(r.structuredContent.warnings, [notPinned('templateRef', 'backend-template-2026.11.30', core.pins.backend.ref)]);
});

test('the validate tools add no warning for the pinned tag, given or left out', async (t) => {
    const outputDir = await tmp(t, 'cmpose-ref-out-');
    const cacheDir = await tmp(t, 'cmpose-ref-cache-');
    const results = [
        await runValidate({ ...CMP, outputDir }, { cacheDir }),
        await runValidate({ ...CMP, ...BACKEND_ON, outputDir, templateRef: core.pins.cmp.ref, backendTemplateRef: core.pins.backend.ref }, { cacheDir }),
        await runGameValidate({ ...GAME, outputDir, templateRef: core.pins.game.ref }, { cacheDir }),
        await runBackendValidate({ ...BACKEND, outputDir, templateRef: core.pins.backend.ref })
    ];
    for (const r of results) {
        assert.strictEqual(r.structuredContent.ok, true, r.content[0].text);
        assert.strictEqual(r.structuredContent.warnings, undefined, r.content[0].text);
        assert.doesNotMatch(r.content[0].text, /Warning:/);
    }
});
