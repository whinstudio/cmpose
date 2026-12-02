'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { seedTemplate, OLD_PACKAGE_PATH } = require('./support/seedTemplate');
const { OLD_PACKAGE_NAME } = require('../src/templateIdentity');
const { BACKEND_PATHS } = require('../src/backendOption');
const { TEST_SOURCE_SET_REGEX, BLANK_KEPT_TEST_DIRS } = require('../src/featureModules');
const { validate } = require('../src/validate');
const { generateCmpProject } = require('../src/generate');
const { settingsModules } = require('../src/readmeService');
const { fixtureCopy } = require('./backend-helpers');

const BACKEND_TEMPLATE = { repo: 'https://example.invalid/backend-template.git', ref: 'backend-template-test', commit: 'c'.repeat(40) };
// The fixture has no Dockerfile: the server image check is the verifier's own test
const NO_DOCKER = async () => ({ status: 'SKIP', detail: 'test' });

async function freshCopy() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-gen-'));
    await seedTemplate(dir, { commit: 'a'.repeat(40), ref: 'refs/tags/template-test' });
    return dir;
}

test('generates a showcase project in place and reports what it did', async () => {
    const projectDir = await freshCopy();
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0' });
    const summary = await generateCmpProject(value, { projectDir, generatorVersion: 'test@1' });

    assert.strictEqual(summary.templateCommit, 'a'.repeat(40));
    assert.strictEqual(summary.templateRef, 'refs/tags/template-test');
    assert.strictEqual(summary.warnings.length, 2);
    for (const leftover of ['.git', '.idea', 'local.properties', '.template-commit', '.template-ref', 'Multiplatform.iml', 'LICENSE']) {
        assert.strictEqual(await fs.pathExists(path.join(projectDir, leftover)), false, leftover);
    }
    const record = await fs.readJson(path.join(projectDir, '.cmpose', 'generation.json'));
    assert.strictEqual(record.backend.revision, 'test@1');
    assert.strictEqual(record.template.commit, 'a'.repeat(40));
    const settings = await fs.readFile(path.join(projectDir, 'settings.gradle.kts'), 'utf8');
    assert.match(settings, /rootProject\.name = "Demo"/);
    // The modules settings.gradle.kts includes; the seed has no core/navigation DeepLinkHandler, so no scheme
    assert.deepStrictEqual(summary.modules, settingsModules(settings));
    assert.ok(summary.modules.length > 0 && summary.modules.every((m) => m.startsWith(':')), summary.modules.join(', '));
    assert.strictEqual(summary.deepLinkScheme, null);
    await fs.remove(projectDir);
});

test('showcase features naming a template module are reported, not generated', async () => {
    const projectDir = await freshCopy();
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0', features: ['home'] });
    const summary = await generateCmpProject(value, { projectDir });
    assert.deepStrictEqual(summary.features, []);
    assert.ok(summary.warnings.includes("features home were not generated: they are the template's own modules (already in the project)."),
        summary.warnings.join(' | '));
    await fs.remove(projectDir);
});

test('a broken copy fails instead of returning a project', async () => {
    const projectDir = await freshCopy();
    await fs.remove(path.join(projectDir, 'iosApp'));
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0' });
    await assert.rejects(generateCmpProject(value, { projectDir }));
    await fs.remove(projectDir);
});

test('blank purchases=true, ads=false keeps the purchases block of MainScreen and drops the ads block', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    const mainScreen = [`package ${OLD_PACKAGE_NAME}`, '', 'fun mainScreen() {',
        '    LocalStringResources provides strings', '    setSystemLanguage()', '    // cmpose:purchases', '    paywallOnFirstLaunch()',
        '    // /cmpose:purchases', '', '    // cmpose:ads', '    interstitialPacer()', '    // /cmpose:ads', '}', ''].join('\n');
    for (const shell of ['blank/shared', 'blank/layers/multilang/shared']) {
        await fs.outputFile(path.join(projectDir, shell, 'src/commonMain/kotlin', OLD_PACKAGE_PATH, 'MainScreen.kt'), mainScreen);
    }
    // Purchases on: the modules it keeps, wired as the verifier expects
    for (const module of ['core/purchases', 'feature/monetization/presentation']) {
        await fs.outputFile(path.join(projectDir, module, 'build.gradle.kts'), 'plugins { }\n');
    }
    await fs.outputFile(path.join(projectDir, 'shared/src/commonMain/kotlin', OLD_PACKAGE_PATH, 'di/initKoin.kt'),
        `package ${OLD_PACKAGE_NAME}.di\n\nfun modules() {\n    add(PurchasesModule().module)\n    add(MonetizationPresentationModule().module)\n}\n`);
    const { value, error } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { multiLang: true, purchases: true, ads: false } });
    assert.ok(value, error);
    await generateCmpProject(value, { projectDir });
    const generated = await fs.readFile(path.join(projectDir, 'shared/src/commonMain/kotlin/com/example/demo/MainScreen.kt'), 'utf8');
    assert.match(generated, /^    paywallOnFirstLaunch\(\)$/m);
    assert.doesNotMatch(generated, /interstitialPacer/);
    assert.doesNotMatch(generated, /cmpose:/);
});

test('blank purchases=false: a purchases block naming a residue token goes before the residue check', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    // The multilang layer's strings: the paywall's text names PurchasesKeys, a purchases residue token
    const strings = [`package ${OLD_PACKAGE_NAME}.core.multilang.resource.res`, '', 'val resourceEN = Strings(',
        '    // cmpose:purchases', '    paywallPurchasesDisabled = "Set the keys in PurchasesKeys",', '    // /cmpose:purchases',
        '    updateRestart = "Restart"', ')', ''].join('\n');
    await fs.outputFile(path.join(projectDir, 'blank/layers/multilang/core/multilang/src/commonMain/kotlin', OLD_PACKAGE_PATH,
        'core/multilang/resource/res/ResourcesEN.kt'), strings);
    // The multilang shell the verifier expects
    await fs.outputFile(path.join(projectDir, 'blank/layers/multilang/shared/src/commonMain/kotlin', OLD_PACKAGE_PATH, 'MainScreen.kt'),
        [`package ${OLD_PACKAGE_NAME}`, '', 'fun mainScreen() {', '    LocalStringResources provides strings', '    setSystemLanguage()', '}', ''].join('\n'));
    const { value, error } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { multiLang: true, purchases: false, ads: false } });
    assert.ok(value, error);
    await generateCmpProject(value, { projectDir });
    const generated = await fs.readFile(path.join(projectDir,
        'core/multilang/src/commonMain/kotlin/com/example/demo/core/multilang/resource/res/ResourcesEN.kt'), 'utf8');
    assert.doesNotMatch(generated, /PurchasesKeys|cmpose:/);
    assert.match(generated, /updateRestart = "Restart"/);
});

// The seeded slice plus the backend's parts, marked as the template marks them (MAINTAINING.md → Backend markers)
async function seedBackendSlice(dir) {
    const block = (open, lines, close) => [open, ...lines, close].join('\n');
    const slash = (...lines) => block('// cmpose:backend', lines, '// /cmpose:backend');
    const files = {};
    // server/ is not the CMP template's: it comes from the backend template
    for (const rel of BACKEND_PATHS.filter((p) => p !== 'server')) {
        if (/\.\w+$/.test(rel)) files[rel] = rel.endsWith('.kt') ? `package ${OLD_PACKAGE_NAME}\n` : '\n';
        else files[`${rel}/build.gradle.kts`] = 'plugins { }\n';
    }
    for (const feature of ['account', 'sharing']) {
        for (const layer of ['contract', 'presentation']) files[`feature/${feature}/${layer}/build.gradle.kts`] = 'plugins { }\n';
    }
    // core/api's tests: the contract test against server/ (Android host) and the models' common tests
    for (const [sourceSet, name] of [['androidHostTest', 'ApiContractTest'], ['commonTest', 'ApiModelsTest']]) {
        files[`core/api/src/${sourceSet}/kotlin/${OLD_PACKAGE_PATH}/core/api/${name}.kt`] = `package ${OLD_PACKAGE_NAME}.core.api\n`;
    }
    files['settings.gradle.kts'] = `rootProject.name = "Multiplatform"\ninclude(":composeApp")\n${slash(
        'include(":core:api")', 'include(":core:auth")', 'include(":feature:account:contract")', 'include(":feature:account:presentation")',
        'include(":feature:sharing:contract")', 'include(":feature:sharing:presentation")',
        '// server/ is generated from the cmpose backend template (an included build)',
        'if (file("server/settings.gradle.kts").exists()) includeBuild("server")')}\n`;
    files['README.md'] = '# Multiplatform\n\n<!-- cmpose:modules -->\nold\n<!-- /cmpose:modules -->\n';
    files['shared/build.gradle.kts'] = `plugins { }\n${slash('implementation(projects.core.auth)',
        'implementation(projects.feature.account.presentation)', 'implementation(projects.feature.sharing.presentation)')}\n`;
    files[`shared/src/commonMain/kotlin/${OLD_PACKAGE_PATH}/di/initKoin.kt`] = `package ${OLD_PACKAGE_NAME}.di\n\nfun modules() {\n${slash(
        '    add(AuthModule().module)', '    add(AccountModule().module)', '    add(SharingModule().module)')}\n}\n`;
    const mainScreen = `package ${OLD_PACKAGE_NAME}\n\nfun mainScreen() {\n    LocalStringResources provides strings\n    setSystemLanguage()\n`
        + '    // cmpose:backend-off: val start = Home\n    val start = rememberSessionStart(home = Home) ?: return\n}\n';
    files[`blank/shared/src/commonMain/kotlin/${OLD_PACKAGE_PATH}/MainScreen.kt`] = mainScreen;
    files[`blank/layers/multilang/shared/src/commonMain/kotlin/${OLD_PACKAGE_PATH}/MainScreen.kt`] = mainScreen;
    files['iosApp/iosApp/Info.plist'] = ['<plist>', '<key>CFBundleURLTypes</key>', '<array>', '<dict>',
        '<key>CFBundleURLSchemes</key>', '<array>', '<string>multiplatform</string>', '</array>', '</dict>',
        '<!-- cmpose:backend -->', '<dict>', '<key>CFBundleURLSchemes</key>', '<array>', '<string>$(GOOGLE_REVERSED_CLIENT_ID)</string>',
        '</array>', '</dict>', '<!-- /cmpose:backend -->', '</array>', '</plist>', ''].join('\n');
    files['gradle/libs.versions.toml'] = `[versions]\nandroid-minSdk = "24"\n${block('# cmpose:backend', ['googleServices = "4.4.4"'], '# /cmpose:backend')}\n`;
    for (const [rel, content] of Object.entries(files)) await fs.outputFile(path.join(dir, rel), content);
}

async function listAll(root) {
    const out = [];
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
        const full = path.join(root, entry.name);
        if (entry.isDirectory()) out.push(...await listAll(full)); else out.push(full);
    }
    return out;
}

// A BACKEND_PATHS entry where the generated project has it: the template package renamed
const generatedPath = (rel, packageName) => rel.split(OLD_PACKAGE_PATH).join(packageName.replace(/\./g, '/'));

async function generateBackendSlice(t, input) {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await seedBackendSlice(projectDir);
    const { value, error } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0', ...input });
    assert.ok(value, error);
    const backendOn = input.templateType === 'blank' && input.featuresConfig.backend === true;
    const backendTemplate = backendOn ? { dir: await fixtureCopy(t), ...BACKEND_TEMPLATE } : null;
    const summary = await generateCmpProject(value, { projectDir, generatorVersion: 'test@1', backendTemplate, serverImageCheck: NO_DOCKER });
    return { projectDir, summary, backendTemplate };
}

for (const [name, input] of [
    ['blank backend=false', { templateType: 'blank', featuresConfig: { backend: false } }],
    ['showcase', { templateType: 'showcase' }]
]) {
    test(`${name} leaves none of the backend's paths (backend)`, async (t) => {
        const { projectDir, summary } = await generateBackendSlice(t, input);
        assert.strictEqual(summary.serverTemplate, null);
        for (const rel of BACKEND_PATHS) {
            const generated = generatedPath(rel, 'com.example.demo');
            assert.strictEqual(await fs.pathExists(path.join(projectDir, generated)), false, generated);
        }
    });
}

test('blank backend=true keeps the backend\'s paths and leaves no cmpose:backend text anywhere (backend)', async (t) => {
    const { projectDir } = await generateBackendSlice(t, { templateType: 'blank', featuresConfig: { backend: true } });
    for (const rel of BACKEND_PATHS) {
        // Blank ships no template tests (but its Android-host checks), and blank/ itself goes
        if (rel.startsWith('blank/') || (TEST_SOURCE_SET_REGEX.test(rel) && !BLANK_KEPT_TEST_DIRS.some((dir) => rel.startsWith(dir)))) continue;
        const generated = generatedPath(rel, 'com.example.demo');
        assert.strictEqual(await fs.pathExists(path.join(projectDir, generated)), true, generated);
    }
    // The contract test checks the app against server/, so blank keeps it; core/api's common tests go
    assert.ok(await fs.pathExists(path.join(projectDir, 'core/api/src/androidHostTest/kotlin/com/example/demo/core/api/ApiContractTest.kt')));
    assert.strictEqual(await fs.pathExists(path.join(projectDir, 'core/api/src/commonTest')), false);
    for (const file of await listAll(projectDir)) {
        assert.ok(!(await fs.readFile(file, 'utf8')).includes('cmpose:backend'), path.relative(projectDir, file));
    }
    const plist = await fs.readFile(path.join(projectDir, 'iosApp/iosApp/Info.plist'), 'utf8');
    assert.ok(plist.includes('<string>demo</string>'));
    assert.ok(plist.includes('<string>$(GOOGLE_REVERSED_CLIENT_ID)</string>'));
});

test('backendOnWithoutBackendTemplateThrows', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await seedBackendSlice(projectDir);
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { backend: true } });
    await assert.rejects(generateCmpProject(value, { projectDir }), { message: 'backend: the backend template is required (backendTemplate)' });
    // nothing was touched
    assert.ok(await fs.pathExists(path.join(projectDir, '.template-commit')));
});

test('backendOnPlacesServerAndRecordsItsTemplate', async (t) => {
    const { projectDir, summary, backendTemplate } = await generateBackendSlice(t, { templateType: 'blank', featuresConfig: { backend: true } });
    const server = path.join(projectDir, 'server');
    const read = (rel) => fs.readFile(path.join(server, rel), 'utf8');
    assert.strictEqual(await fs.pathExists(backendTemplate.dir), false);
    assert.match(await read('src/local/kotlin/com/example/demo/server/local/LocalMain.kt'), /^package com\.example\.demo\.server\.local$/m);
    assert.ok((await read('build.gradle.kts')).includes('"com.example.demo.server.local.LocalMainKt"'));
    assert.match(await read('gradle.properties'), /^localServerDir=\.\.\/\.local-server$/m);
    assert.match(await read('settings.gradle.kts'), /rootProject\.name = "demo"/);
    // the app's rename never reaches server/: no app package dir in it, nor its sample feature
    assert.strictEqual(await fs.pathExists(path.join(server, 'src/main/kotlin/com/example/demo/server/feature/sample')), false);
    for (const leftover of ['.github', '.cmpose', 'tools/gate.sh']) assert.strictEqual(await fs.pathExists(path.join(server, leftover)), false, leftover);

    const expected = { repo: BACKEND_TEMPLATE.repo, ref: BACKEND_TEMPLATE.ref, commit: BACKEND_TEMPLATE.commit };
    assert.deepStrictEqual(summary.serverTemplate, expected);
    const record = await fs.readJson(path.join(projectDir, '.cmpose', 'generation.json'));
    assert.deepStrictEqual(record.serverTemplate, expected);
    assert.strictEqual(record.backend.revision, 'test@1');
    const readme = await fs.readFile(path.join(projectDir, 'README.md'), 'utf8');
    assert.ok(readme.includes('- `server/`: Ktor server from the cmpose backend template (an included build)'), readme);
});

test('a CMP template that already has server/ fails before the pipeline runs (backend)', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await seedBackendSlice(projectDir);
    await fs.outputFile(path.join(projectDir, 'server', 'build.gradle.kts'), 'plugins { }\n');
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { backend: true } });
    const raw = await fixtureCopy(t);
    await assert.rejects(generateCmpProject(value, { projectDir, backendTemplate: { dir: raw, ...BACKEND_TEMPLATE } }),
        { message: 'backend: the CMP template already has server/, which comes from the backend template (use a newer templateRef)' });
    // nothing was touched: the cache markers and the backend template copy are where they were
    assert.ok(await fs.pathExists(path.join(projectDir, '.template-commit')));
    assert.ok(await fs.pathExists(raw));
});

for (const ci of [true, false]) {
    test(`ci ${ci ? 'on' : 'off'}: a template's ci.yml.template ${ci ? 'becomes the project\'s ci.yml' : 'goes like ci.yml'}`, async (t) => {
        const projectDir = await freshCopy();
        t.after(() => fs.remove(projectDir));
        await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml.template'), 'name: ci\n');
        const { value, error } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0', ci });
        assert.ok(value, error);
        await generateCmpProject(value, { projectDir });
        assert.strictEqual(await fs.pathExists(path.join(projectDir, '.github', 'workflows', 'ci.yml')), ci);
        assert.strictEqual(await fs.pathExists(path.join(projectDir, '.github', 'workflows', 'ci.yml.template')), false);
        if (!ci) assert.strictEqual(await fs.pathExists(path.join(projectDir, '.github')), false);
        for (const file of await listAll(projectDir)) assert.ok(!file.endsWith('.template'), path.relative(projectDir, file));
    });
}

test('a template with ci.yml (no .template names) generates as before', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml'), 'name: ci\n');
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0', ci: true });
    await generateCmpProject(value, { projectDir });
    assert.strictEqual(await fs.readFile(path.join(projectDir, '.github', 'workflows', 'ci.yml'), 'utf8'), 'name: ci\n');
});

test('a template with both ci.yml and ci.yml.template is refused', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml'), 'name: plain\n');
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml.template'), 'name: hidden\n');
    const { value } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0', ci: true });
    await assert.rejects(generateCmpProject(value, { projectDir }),
        { message: 'The template has both .github/workflows/ci.yml and .github/workflows/ci.yml.template' });
});

test('blank with the backend: both templates\' .template names are restored, server/ keeps no .github (backend)', async (t) => {
    const projectDir = await freshCopy();
    t.after(() => fs.remove(projectDir));
    await seedBackendSlice(projectDir);
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml.template'), 'name: app\n');
    const raw = await fixtureCopy(t);
    await fs.outputFile(path.join(raw, '.github', 'workflows', 'ci.yml.template'), 'name: server\n');
    await fs.outputFile(path.join(raw, '.github', 'dependabot.yml.template'), 'version: 2\n');
    const { value, error } = validate({ projectName: 'Demo', appName: 'Demo App', packageName: 'com.example.demo', minSdk: '24', iosVersion: '15.0',
        templateType: 'blank', featuresConfig: { backend: true }, ci: true });
    assert.ok(value, error);
    await generateCmpProject(value, { projectDir, backendTemplate: { dir: raw, ...BACKEND_TEMPLATE }, serverImageCheck: NO_DOCKER });
    assert.strictEqual(await fs.readFile(path.join(projectDir, '.github', 'workflows', 'ci.yml'), 'utf8'), 'name: app\n');
    assert.strictEqual(await fs.pathExists(path.join(projectDir, 'server', '.github')), false);
    for (const file of await listAll(projectDir)) assert.ok(!file.endsWith('.template'), path.relative(projectDir, file));
});
