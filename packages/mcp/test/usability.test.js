'use strict';
// Agent-facing behaviour shared by the tools: structured refusals, the *_validate dry runs, the describe tools'
// cache facts, ~ in outputDir, the generate results' extras, cache_clear and the progress step counts
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const core = require('@cmpose/core');
const { createServer } = require('../src/server');
const { expandHome } = require('../src/paths');
const { runValidate, runGenerate } = require('../src/generate');
const { runGameValidate } = require('../src/gameGenerate');
const { runBackendValidate, runBackendGenerate } = require('../src/backendGenerate');
const { makeGitTemplateRepo } = require('../../core/test/support/gitTemplateRepo');
const { fixtureCopy } = require('../../core/test/backend-helpers');
const { settingsModules } = require('../../core/src/readmeService');
const { seedGameTemplate } = require('../../core/test/support/seedGameTemplate');

const CMP = { projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo' };
const GAME = { projectName: 'SkyHopper', appName: 'Sky Hopper', packageName: 'com.acme.skyhopper' };
const BACKEND = { projectName: 'NotesBackend', appName: 'notes-api', packageName: 'com.acme.notes' };

// Replaces the backend pin with a PENDING one (not released yet) for the test
function withPendingBackendPin(t) {
    const original = core.pins;
    core.pins = { ...original, backend: { ...original.backend, ref: 'backend-template-2026.12.01-PENDING', commit: null } };
    t.after(() => { core.pins = original; });
}

const tmp = (t, prefix) => fs.mkdtemp(path.join(os.tmpdir(), prefix)).then((dir) => { t.after(() => fs.remove(dir)); return dir; });

async function connect(t, options) {
    const server = createServer(options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientTransport);
    t.after(() => client.close());
    return client;
}

// A refusal: isError, the problems as structuredContent and as the second (JSON) text block, each with a hint
function problems(r) {
    assert.strictEqual(r.isError, true, r.content?.[0]?.text);
    assert.strictEqual(r.structuredContent.ok, false);
    assert.deepStrictEqual(JSON.parse(r.content[1].text), r.structuredContent);
    assert.match(r.content[0].text, /^Invalid input:\n- /);
    for (const e of r.structuredContent.errors) {
        assert.deepStrictEqual(Object.keys(e).sort(), ['code', 'field', 'hint', 'message']);
        assert.ok(Object.hasOwn(core.VALIDATION_CODES, e.code), e.code);
        assert.ok(e.hint.length > 0, `${e.field} has a hint`);
        assert.ok(r.content[0].text.includes(`- ${e.field}: ${e.message}`), r.content[0].text);
    }
    return r.structuredContent.errors.map((e) => [e.field, e.code]);
}

// Runs fn with HOME (os.homedir()) pointing at dir
async function withHome(dir, fn) {
    const saved = process.env.HOME;
    process.env.HOME = dir;
    try {
        return await fn();
    } finally {
        process.env.HOME = saved;
    }
}

// --- 1. structured refusals ---

test('cmp_generate refusals name the field, a code and a hint', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const client = await connect(t, { cacheDir });
    const call = (args) => client.callTool({ name: 'cmp_generate', arguments: { ...CMP, outputDir, ...args } });
    assert.deepStrictEqual(problems(await call({ projectName: 'Bad Name' })), [['projectName', 'has_spaces']]);
    assert.deepStrictEqual(problems(await call({ outputDir: 'rel' })), [['outputDir', 'not_absolute']]);
    assert.deepStrictEqual(problems(await call({ templateType: 'blank', featuresConfig: { netwrk: true } })), [['featuresConfig', 'unknown_field']]);
    assert.deepStrictEqual(problems(await call({ templateType: 'blank', featuresConfig: { room: 'yes' } })), [['featuresConfig.room', 'invalid_type']]);
    assert.deepStrictEqual(problems(await call({ templateRef: '../x' })), [['templateRef', 'invalid_format']]);
    assert.deepStrictEqual(problems(await call({ minSdk: 10 })), [['minSdk', 'out_of_range']]);
    await fs.outputFile(path.join(outputDir, 'Demo', 'keep.txt'), 'mine');
    assert.deepStrictEqual(problems(await call({})), [['outputDir', 'target_exists']]);
    assert.strictEqual(await fs.pathExists(path.join(cacheDir, 'templates')), false);
});

test('game_generate and backend_generate refusals carry the same shape', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const client = await connect(t, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    let r = await client.callTool({ name: 'game_generate', arguments: { ...GAME, outputDir, features: ['shop'] } });
    assert.deepStrictEqual(problems(r), [['features', 'not_applicable']]);
    r = await client.callTool({ name: 'backend_generate', arguments: { ...BACKEND, outputDir: 'rel', appName: 'api', sharing: true } });
    assert.deepStrictEqual(problems(r), [['appName', 'reserved'], ['outputDir', 'not_absolute']]);
    assert.deepStrictEqual(await fs.readdir(outputDir), []);
});

// --- 2. the *_validate dry runs ---

test('cmp_validate answers ok with the normalised settings, downloading and writing nothing', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const r = await runValidate({ ...CMP, outputDir, templateType: 'blank', featuresConfig: { networkInspector: true }, minSdk: 26 }, { cacheDir });
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    const s = r.structuredContent;
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.projectDir, path.join(outputDir, 'Demo'));
    assert.deepStrictEqual(s.template, { repo: core.pins.cmp.repo, ref: core.pins.cmp.ref });
    assert.strictEqual(s.templateChecked, false);
    assert.strictEqual(s.settings.minSdk, '26');
    assert.strictEqual(s.settings.featuresConfig.network, true);
    assert.deepStrictEqual(JSON.parse(r.content[1].text), s);
    assert.deepStrictEqual(await fs.readdir(outputDir), []);
    assert.deepStrictEqual(await fs.readdir(cacheDir), []);
});

test('cmp_validate refuses exactly what cmp_generate refuses', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const client = await connect(t, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    for (const args of [{ projectName: 'Bad Name' }, { packageName: 'com.example' }, { features: ['a', 'a'] }, { outputDir: 'rel' }]) {
        const input = { ...CMP, outputDir, ...args };
        const checked = await client.callTool({ name: 'cmp_validate', arguments: input });
        const generated = await client.callTool({ name: 'cmp_generate', arguments: input });
        problems(checked);
        assert.deepStrictEqual(checked.structuredContent, generated.structuredContent, JSON.stringify(args));
    }
});

test('cmp_validate checks minSdk against a cached template\'s target SDK', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const dir = core.templateCache.templateDir(cacheDir, core.pins.cmp.repo, core.pins.cmp.ref);
    await fs.outputFile(path.join(dir, '.template-commit'), `${core.pins.cmp.commit}\n`);
    await fs.outputFile(path.join(dir, '.template-ref'), `refs/tags/${core.pins.cmp.ref}\n`);
    await fs.outputFile(path.join(dir, 'build-logic/src/main/kotlin/config/AppConfig.kt'), 'const val targetSdkVersion = 35\n');
    const r = await runValidate({ ...CMP, outputDir, minSdk: '36' }, { cacheDir });
    assert.deepStrictEqual(problems(r), [['minSdk', 'out_of_range']]);
    assert.match(r.structuredContent.errors[0].message, /target SDK \(35\)/);
    const ok = await runValidate({ ...CMP, outputDir, minSdk: '30' }, { cacheDir });
    assert.strictEqual(ok.structuredContent.templateChecked, true);
});

test('cmp_validate refuses a cached template it cannot read, by field and code', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const dir = core.templateCache.templateDir(cacheDir, core.pins.cmp.repo, core.pins.cmp.ref);
    await fs.outputFile(path.join(dir, '.template-commit'), `${core.pins.cmp.commit}\n`);
    await fs.outputFile(path.join(dir, '.template-ref'), `refs/tags/${core.pins.cmp.ref}\n`);
    const original = core.readTemplateVersions;
    core.readTemplateVersions = async () => { throw new Error('EACCES: permission denied'); };
    let r;
    try {
        r = await runValidate({ ...CMP, outputDir }, { cacheDir });
    } finally {
        core.readTemplateVersions = original;
    }
    assert.deepStrictEqual(problems(r), [['templateRef', 'template_unreadable']]);
    assert.match(r.structuredContent.errors[0].message, /cannot be read: EACCES/);
    assert.match(r.structuredContent.errors[0].hint, /cache_clear/);
});

test('cmp_validate with the backend names the backend template, and refuses a PENDING ref', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const blank = { ...CMP, outputDir, templateType: 'blank', featuresConfig: { backend: true } };
    let r = await runValidate(blank, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    assert.deepStrictEqual(r.structuredContent.backendTemplate, { repo: core.pins.backend.repo, ref: core.pins.backend.ref });
    r = await runValidate({ ...blank, backendTemplateRef: 'backend-template-PENDING' }, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    assert.deepStrictEqual(problems(r), [['backendTemplateRef', 'invalid_format']]);
    withPendingBackendPin(t);
    r = await runValidate(blank, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    assert.deepStrictEqual(problems(r), [['backendTemplateRef', 'not_released']]);
    r = await runValidate(blank, { cacheDir: await tmp(t, 'cmpose-u-cache-'), backendTemplateDir: outputDir });
    assert.deepStrictEqual(r.structuredContent.backendTemplate, { repo: core.pins.backend.repo, ref: 'local' });
});

test('game_validate checks the theme against the families only once the template is cached', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const input = { ...GAME, outputDir, theme: { family: 'retro' } };
    let r = await runGameValidate(input, { cacheDir });
    assert.strictEqual(r.structuredContent.ok, true);
    assert.strictEqual(r.structuredContent.templateChecked, false);
    assert.strictEqual(r.structuredContent.settings.companyName, 'Acme');

    const dir = core.templateCache.templateDir(cacheDir, core.pins.game.repo, core.pins.game.ref);
    await seedGameTemplate(dir, { full: true, themes: true });
    await fs.outputFile(path.join(dir, '.template-commit'), `${core.pins.game.commit}\n`);
    await fs.outputFile(path.join(dir, '.template-ref'), `refs/tags/${core.pins.game.ref}\n`);
    r = await runGameValidate(input, { cacheDir });
    assert.deepStrictEqual(problems(r), [['theme.family', 'invalid_value']]);
    assert.ok(!r.content[0].text.includes('retro'), r.content[0].text);
    r = await runGameValidate({ ...input, theme: { family: 'neon' } }, { cacheDir });
    assert.strictEqual(r.structuredContent.templateChecked, true);
    assert.deepStrictEqual(await fs.readdir(outputDir), []);
});

test('backend_validate answers ok or every problem, and refuses a PENDING ref unless a local checkout is used', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    let r = await runBackendValidate({ ...BACKEND, outputDir, sharing: true });
    assert.deepStrictEqual(r.structuredContent, {
        ok: true, projectDir: path.join(outputDir, 'NotesBackend'), template: { repo: core.pins.backend.repo, ref: core.pins.backend.ref },
        settings: { ...BACKEND, outputDir, sharing: true, sample: true }
    });
    r = await runBackendValidate({ ...BACKEND, outputDir, projectName: 'Notes 1', sample: 'no' });
    assert.deepStrictEqual(problems(r), [['projectName', 'invalid_format'], ['sample', 'invalid_type']]);
    r = await runBackendValidate({ ...BACKEND, outputDir, templateRef: 'backend-template-PENDING' });
    assert.deepStrictEqual(problems(r), [['templateRef', 'invalid_format']]);
    withPendingBackendPin(t);
    r = await runBackendValidate({ ...BACKEND, outputDir });
    assert.deepStrictEqual(problems(r), [['templateRef', 'not_released']]);
    r = await runBackendValidate({ ...BACKEND, outputDir }, { templateDir: outputDir });
    assert.strictEqual(r.structuredContent.template.ref, 'local');
    assert.deepStrictEqual(await fs.readdir(outputDir), []);
});

// --- 3. describe: the cache, the backend pin, the appName rules ---

test('the describe tools report the cache state, the pins and the appName pattern', async (t) => {
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const client = await connect(t, { cacheDir, remoteUrl: path.join(cacheDir, 'no-such-remote') });
    const cmp = (await client.callTool({ name: 'cmp_describe', arguments: {} })).structuredContent;
    assert.deepStrictEqual(cmp.backendTemplate, { ...core.pins.backend });
    assert.strictEqual(cmp.cache.dir, cacheDir);
    assert.deepStrictEqual(cmp.cache.templates.map((x) => [x.kind, x.repo, x.ref, x.cached]),
        [['cmp', core.pins.cmp.repo, core.pins.cmp.ref, false], ['backend', core.pins.backend.repo, core.pins.backend.ref, false]]);
    assert.strictEqual(cmp.cache.templates[0].path, core.templateCache.templateDir(cacheDir, core.pins.cmp.repo, core.pins.cmp.ref));
    const re = new RegExp(cmp.appNameRules.pattern, cmp.appNameRules.flags);
    assert.ok(re.test('Démo App 2') && !re.test('Demo<App>'));
    assert.strictEqual(cmp.appNameRules.maxLength, 30);

    const backend = (await client.callTool({ name: 'backend_describe', arguments: {} })).structuredContent;
    assert.deepStrictEqual(backend.cache.templates.map((x) => x.kind), ['backend']);
    assert.ok(new RegExp(backend.appNameRules.pattern).test('notes-api'));

    // game_describe tries the download (here it fails) and still reports the cache
    const game = (await client.callTool({ name: 'game_describe', arguments: {} })).structuredContent;
    assert.deepStrictEqual(game.cache.templates.map((x) => [x.kind, x.cached]), [['game', false]]);
    assert.strictEqual(game.appNameRules.maxLength, 30);
});

// --- 4. ~ in outputDir ---

test('expandHome expands only a leading ~ or ~/', () => {
    const home = path.join(path.sep, 'home-dir');
    assert.strictEqual(expandHome('~', home), home);
    assert.strictEqual(expandHome('~/Projects/x', home), path.join(home, 'Projects', 'x'));
    for (const p of ['~other/x', '/a/~/b', 'rel/~', '~x', '', undefined, 5]) assert.strictEqual(expandHome(p, home), p);
});

test('every tool reads a leading ~ in outputDir as the home folder', async (t) => {
    const home = await tmp(t, 'cmpose-u-home-');
    await withHome(home, async () => {
        let r = await runValidate({ ...CMP, outputDir: '~/Projects' }, { cacheDir: path.join(home, 'cache') });
        assert.strictEqual(r.structuredContent.projectDir, path.join(home, 'Projects', 'Demo'));
        r = await runGameValidate({ ...GAME, outputDir: '~' }, { cacheDir: path.join(home, 'cache') });
        assert.strictEqual(r.structuredContent.projectDir, path.join(home, 'SkyHopper'));
        r = await runBackendValidate({ ...BACKEND, outputDir: '~/Projects' });
        assert.strictEqual(r.structuredContent.projectDir, path.join(home, 'Projects', 'NotesBackend'));
        assert.strictEqual(r.structuredContent.settings.outputDir, path.join(home, 'Projects'));
        r = await runValidate({ ...CMP, outputDir: '~other/Projects' }, { cacheDir: path.join(home, 'cache') });
        assert.deepStrictEqual(problems(r), [['outputDir', 'not_absolute']]);
    });

    const remote = await makeGitTemplateRepo(core.pins.cmp.ref);
    t.after(remote.cleanup);
    const r = await withHome(home, () => runGenerate({ ...CMP, outputDir: '~/Projects' }, { cacheDir: path.join(home, 'cache'), remoteUrl: remote.url }));
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    assert.ok(await fs.pathExists(path.join(home, 'Projects', 'Demo', 'settings.gradle.kts')));
});

// --- 4b. outputDir under a hidden folder of the home directory ---

test('outputDirProblem refuses a hidden folder of the home directory and passes others', async (t) => {
    const { outputDirProblem } = require('../src/results');
    const home = path.join(path.sep, 'home-dir');
    for (const [dir, segment] of [
        [path.join(home, '.claude', 'skills'), '.claude'],
        [path.join(home, '.config', 'nvim', 'pack', 'x', 'start'), '.config'],
        [path.join(home, '.vim', 'pack', 'a', 'start'), '.vim'],
        [path.join(home, 'Projects', '.hidden', 'x'), '.hidden']
    ]) {
        const e = outputDirProblem(dir, { home });
        assert.strictEqual(e?.code, 'hidden_dir', dir);
        assert.strictEqual(e.field, 'outputDir');
        assert.ok(e.message.includes(`(${segment})`), e.message);
        assert.strictEqual(e.hint, 'Use a normal projects folder such as ~/Projects.');
    }
    for (const dir of [path.join(home, 'Projects', 'app'), path.join(path.sep, 'tmp', 'x'), path.join(path.sep, '.x', 'y'), home]) {
        assert.strictEqual(outputDirProblem(dir, { home }), null, dir);
    }
    assert.strictEqual(outputDirProblem(path.join(home, 'Projects', '..', '.claude'), { home })?.code, 'hidden_dir');
});

test('outputDirProblem follows a link in the existing part of outputDir', async (t) => {
    const { outputDirProblem } = require('../src/results');
    const home = await tmp(t, 'cmpose-u-home-');
    await fs.ensureDir(path.join(home, '.claude'));
    await fs.ensureDir(path.join(home, 'Projects'));
    await fs.symlink(path.join(home, '.claude'), path.join(home, 'Projects', 'linked'));
    const e = outputDirProblem(path.join(home, 'Projects', 'linked', 'skills'), { home });
    assert.strictEqual(e?.code, 'hidden_dir');
    assert.ok(e.message.includes('(.claude)'), e.message);
    assert.strictEqual(outputDirProblem(path.join(home, 'Projects', 'app'), { home }), null);
});

test('every tool refuses an outputDir inside a hidden folder of the home directory before writing', async (t) => {
    const home = await tmp(t, 'cmpose-u-home-');
    const cacheDir = path.join(home, 'cache');
    const dirs = ['~/.claude/skills', '~/.config/nvim/pack/x/start', '~/.vim/pack/a/start', '~/Projects/.hidden/x'];
    await withHome(home, async () => {
        const client = await connect(t, { cacheDir });
        for (const outputDir of dirs) {
            for (const [name, base] of [['cmp_generate', CMP], ['cmp_validate', CMP], ['game_generate', GAME], ['game_validate', GAME],
                ['backend_generate', BACKEND], ['backend_validate', BACKEND]]) {
                const r = await client.callTool({ name, arguments: { ...base, outputDir } });
                assert.deepStrictEqual(problems(r), [['outputDir', 'hidden_dir']], `${name} ${outputDir}`);
            }
        }
        let r = await runValidate({ ...CMP, outputDir: '~/Projects/app' }, { cacheDir });
        assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
        r = await runGameValidate({ ...GAME, outputDir: '~/Projects/app' }, { cacheDir });
        assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
        r = await runBackendValidate({ ...BACKEND, outputDir: '~/Projects/app' });
        assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    });
    assert.deepStrictEqual(await fs.readdir(home), []);
});

// --- 5. generate results: modules, deep link scheme, record path ---

test('cmp_generate and backend_generate return the modules, the deep link scheme and the record path', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const remote = await makeGitTemplateRepo(core.pins.cmp.ref);
    t.after(remote.cleanup);
    let r = await runGenerate({ ...CMP, outputDir }, { cacheDir, remoteUrl: remote.url });
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    let s = r.structuredContent;
    const settings = await fs.readFile(path.join(s.projectDir, 'settings.gradle.kts'), 'utf8');
    assert.deepStrictEqual(s.modules, settingsModules(settings));
    assert.strictEqual(s.deepLinkScheme, null); // the seed template has no core/navigation DeepLinkHandler
    assert.strictEqual(s.recordPath, path.join(outputDir, 'Demo', '.cmpose', 'generation.json'));
    assert.ok(await fs.pathExists(s.recordPath));
    assert.match(r.content[0].text, new RegExp(`^Modules: ${s.modules.join(', ')}$`, 'm'));
    assert.match(r.content[0].text, new RegExp(`^Record: ${s.recordPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));

    const template = await fixtureCopy(t);
    r = await runBackendGenerate({ ...BACKEND, outputDir, sharing: true },
        { cacheDir, cacheEnsure: async (req) => ({ dir: template, ref: req.ref, commit: 'a'.repeat(40) }) });
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    s = r.structuredContent;
    assert.ok(s.modules.includes('sharing') && s.modules.includes('feature/sample'), s.modules.join(', '));
    assert.strictEqual(s.deepLinkScheme, null);
    assert.strictEqual(s.recordPath, path.join(outputDir, 'NotesBackend', '.cmpose', 'generation.json'));
    assert.ok(await fs.pathExists(s.recordPath));
});

// --- 6. cache_clear ---

test('cache_clear removes one kind or every cached template, inside the cache only', async (t) => {
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    for (const kind of ['cmp', 'game', 'backend']) {
        await fs.outputFile(path.join(core.templateCache.templateDir(cacheDir, core.pins[kind].repo, core.pins[kind].ref), '.template-commit'), 'x\n');
    }
    await fs.outputFile(path.join(cacheDir, 'keep.txt'), 'mine');
    // Another tool's folder beside ours, and another repo's templates: never cmpose's to delete
    await fs.outputFile(path.join(cacheDir, 'templates', 'other-tool', 'keep.txt'), 'theirs');
    await fs.outputFile(path.join(cacheDir, 'templates', 'someone__else', 'keep.txt'), 'theirs');
    const client = await connect(t, { cacheDir });
    let r = await client.callTool({ name: 'cache_clear', arguments: { kind: 'game' } });
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    assert.deepStrictEqual(r.structuredContent, {
        dir: cacheDir, kind: 'game', refused: [],
        removed: [path.join(cacheDir, 'templates', core.pins.game.repo.replace('/', '__'))]
    });
    assert.ok(await fs.pathExists(core.templateCache.templateDir(cacheDir, core.pins.cmp.repo, core.pins.cmp.ref)));
    r = await client.callTool({ name: 'cache_clear', arguments: {} });
    assert.strictEqual(r.structuredContent.kind, 'all');
    assert.strictEqual(r.structuredContent.removed.length, 2);
    assert.deepStrictEqual((await fs.readdir(path.join(cacheDir, 'templates'))).sort(), ['other-tool', 'someone__else']);
    assert.strictEqual(await fs.readFile(path.join(cacheDir, 'templates', 'other-tool', 'keep.txt'), 'utf8'), 'theirs');
    assert.ok(await fs.pathExists(path.join(cacheDir, 'keep.txt')));
    r = await client.callTool({ name: 'cache_clear', arguments: {} });
    assert.match(r.content[0].text, /^Nothing cached to remove/);
    // A relative cache dir (CMPOSE_CACHE_DIR=.) is refused, nothing deleted
    const here = await tmp(t, 'cmpose-u-cwd-');
    await fs.outputFile(path.join(here, 'templates', core.pins.cmp.repo.replace('/', '__'), 'keep.txt'), 'project file');
    const cwd = process.cwd();
    process.chdir(here);
    let relative;
    try {
        relative = await (await connect(t, { cacheDir: '.' })).callTool({ name: 'cache_clear', arguments: {} });
    } finally {
        process.chdir(cwd);
    }
    assert.deepStrictEqual(problems(relative), [['CMPOSE_CACHE_DIR', 'invalid_setting']]);
    assert.ok(await fs.pathExists(path.join(here, 'templates', core.pins.cmp.repo.replace('/', '__'), 'keep.txt')));
    const refused = await client.callTool({ name: 'cache_clear', arguments: { kind: 'other' } }).catch((err) => ({ isError: true, content: [{ text: err.message }] }));
    assert.strictEqual(refused.isError, true);
});

// --- 7. progress: each notification carries this run's own step count ---

test('progress notifications count the run\'s own steps and end at the total', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const remote = await makeGitTemplateRepo(core.pins.cmp.ref);
    t.after(remote.cleanup);
    const client = await connect(t, { cacheDir, remoteUrl: remote.url });
    const seen = [];
    const r = await client.callTool({ name: 'cmp_generate', arguments: { ...CMP, outputDir } }, undefined,
        { onprogress: (p) => seen.push(p) });
    assert.notStrictEqual(r.isError, true, r.content?.[0]?.text);
    assert.deepStrictEqual(seen.map((p) => [p.progress, p.total]), [[1, 2], [2, 2]]);
    assert.match(seen[0].message, /Downloading the template/);

    const template = await fixtureCopy(t);
    const steps = [];
    const b = await runBackendGenerate({ ...BACKEND, outputDir }, {
        cacheDir, cacheEnsure: async (req) => ({ dir: template, ref: req.ref, commit: 'a'.repeat(40) }),
        onProgress: (message, step, total) => steps.push([step, total])
    });
    assert.notStrictEqual(b.isError, true, b.content?.[0]?.text);
    assert.deepStrictEqual(steps, [[1, 2], [2, 2]]);
});

test('the README lists every validation code', async () => {
    const readme = await fs.readFile(path.join(__dirname, '..', 'README.md'), 'utf8');
    for (const code of Object.keys(core.VALIDATION_CODES)) assert.ok(readme.includes(`\`${code}\``), code);
});

// --- every problem at once, and the local backend template setting ---

test('cmp, game and backend refusals list every problem, in validate and generate alike', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const client = await connect(t, { cacheDir: await tmp(t, 'cmpose-u-cache-') });
    const both = async (kind, args) => {
        const checked = await client.callTool({ name: `${kind}_validate`, arguments: args });
        const generated = await client.callTool({ name: `${kind}_generate`, arguments: args });
        assert.deepStrictEqual(checked.structuredContent, generated.structuredContent, kind);
        return problems(checked);
    };
    assert.deepStrictEqual(await both('cmp', { ...CMP, outputDir: 'rel', projectName: 'Bad Name', packageName: 'com.example', templateRef: '../x' }),
        [['outputDir', 'not_absolute'], ['templateRef', 'invalid_format'], ['projectName', 'has_spaces'], ['packageName', 'invalid_format']]);
    assert.deepStrictEqual(await both('game', { ...GAME, outputDir, projectName: 'class', minSdk: '1', theme: { primary: 'red' } }),
        [['projectName', 'keyword'], ['minSdk', 'out_of_range'], ['theme.primary', 'invalid_format']]);
    // (a wrongly typed field is refused by the tool's input schema before these checks)
    assert.deepStrictEqual(await both('backend', { ...BACKEND, outputDir, projectName: 'Notes 1', appName: 'Notes' }),
        [['projectName', 'invalid_format'], ['appName', 'invalid_format']]);
    assert.deepStrictEqual(await fs.readdir(outputDir), []);
});

test('the validate tools check CMPOSE_BACKEND_TEMPLATE_DIR as generation does, without writing', async (t) => {
    const outputDir = await tmp(t, 'cmpose-u-out-');
    const cacheDir = await tmp(t, 'cmpose-u-cache-');
    const file = path.join(outputDir, 'not-a-dir.txt');
    await fs.outputFile(file, 'x');
    for (const backendTemplateDir of ['relative/checkout', path.join(outputDir, 'missing'), file]) {
        const client = await connect(t, { cacheDir, backendTemplateDir });
        const blank = { ...CMP, outputDir, templateType: 'blank', featuresConfig: { backend: true } };
        for (const [name, args] of [['cmp_validate', blank], ['cmp_generate', blank], ['backend_validate', { ...BACKEND, outputDir }],
            ['backend_generate', { ...BACKEND, outputDir }]]) {
            const r = await client.callTool({ name, arguments: args });
            assert.deepStrictEqual(problems(r), [['CMPOSE_BACKEND_TEMPLATE_DIR', 'invalid_setting']], `${name} ${backendTemplateDir}`);
            assert.match(r.structuredContent.errors[0].message, /CMPOSE_BACKEND_TEMPLATE_DIR must be the absolute path of a backend template checkout/);
        }
        // With the setting wrong, other problems still come with it
        const r = await client.callTool({ name: 'backend_validate', arguments: { ...BACKEND, outputDir, appName: 'api' } });
        assert.deepStrictEqual(problems(r), [['appName', 'reserved'], ['CMPOSE_BACKEND_TEMPLATE_DIR', 'invalid_setting']]);
        // Off for a showcase project: the setting does not matter
        const showcase = await client.callTool({ name: 'cmp_validate', arguments: { ...CMP, outputDir } });
        assert.strictEqual(showcase.structuredContent.ok, true);
    }
    assert.deepStrictEqual((await fs.readdir(outputDir)).sort(), ['not-a-dir.txt']);
    assert.deepStrictEqual(await fs.readdir(cacheDir), []);
});
