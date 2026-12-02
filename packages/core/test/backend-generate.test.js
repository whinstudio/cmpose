'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs-extra');
const { validateBackend } = require('../src/backend/validate');
const { generateBackend } = require('../src/backend/generate');
const { verifyBackendProject } = require('../src/backend/verifier');
const { buildBackendRecord } = require('../src/backend/record');
const { backendContractVersion } = require('../src/backend/contract');
const pins = require('../src/pins');
const { fixtureCopy, read, exists, isExecutable, TEMPLATE_PKG_DIR } = require('./backend-helpers');

function valueOf(request) {
    const { ok, value, errors } = validateBackend({
        projectName: 'MyApp', appName: 'my-app', packageName: 'com.example.myapp', outputDir: path.resolve('/out'), ...request
    });
    assert.ok(ok, JSON.stringify(errors));
    return value;
}

for (const [sharing, sample] of [[false, true], [true, true], [true, false], [false, false]]) {
    test(`sharing ${sharing ? 'on' : 'off'}, sample ${sample ? 'on' : 'off'}: a clean project with its record`, async (t) => {
        const projectDir = await fixtureCopy(t);
        await fs.writeFile(path.join(projectDir, '.template-ref'), 'backend-template-test\n');
        await fs.writeFile(path.join(projectDir, '.template-commit'), 'abc1234\n');
        await fs.ensureDir(path.join(projectDir, '.git'));
        await fs.writeFile(path.join(projectDir, 'LICENSE'), 'MIT License\n');
        const value = valueOf({ sharing, sample });
        const now = new Date('2026-10-17T12:00:00Z');
        const result = await generateBackend(value, { projectDir, generatorVersion: 'test', now });

        assert.deepEqual(await verifyBackendProject(projectDir, value), []);
        for (const gone of ['.git', '.template-ref', '.template-commit', 'LICENSE', 'tools/gate.sh', 'tools/sharing-paths.txt', 'tools/sample-paths.txt',
            'tools/resolve-markers.sh',
            'tools/resolve-markers.test.sh', 'tools/TEMPLATE.md']) {
            assert.equal(await exists(projectDir, gone), false, gone);
        }
        assert.ok(await isExecutable(projectDir, 'tools/deploy-lint.sh'));
        assert.deepEqual(await fs.readdir(path.join(projectDir, 'tools')), ['deploy-lint.sh']);
        assert.ok(await isExecutable(projectDir, 'gradlew'));
        assert.equal(await exists(projectDir, 'src/main/kotlin/com/example/myapp/sharing'), sharing);
        assert.equal(await exists(projectDir, 'src/main/resources/db/migration/V2__sharing.sql'), sharing);
        assert.equal(await exists(projectDir, 'src/main/kotlin/com/example/myapp/feature/sample'), sample);
        assert.equal(await exists(projectDir, 'src/main/resources/db/migration/V3__sample.sql'), sample);
        assert.equal(await exists(projectDir, 'src/test/kotlin/com/example/myapp/ItemRoutesTest.kt'), sample);
        assert.deepEqual({ sharing: result.sharing, sample: result.sample }, { sharing, sample });
        // The packages under com/example/myapp: sharing and feature/sample only with their option
        assert.equal(result.modules.includes('sharing'), sharing, result.modules.join(', '));
        assert.equal(result.modules.includes('feature/sample'), sample, result.modules.join(', '));
        assert.ok(!result.modules.includes('feature'), result.modules.join(', '));

        const record = JSON.parse(await read(projectDir, '.cmpose/generation.json'));
        assert.deepEqual(record, {
            generator: '@cmpose/core',
            coreVersion: require('../package.json').version,
            generatorVersion: 'test',
            kind: 'backend',
            contractVersion: backendContractVersion(),
            sharing,
            sample,
            template: { repo: pins.backend.repo, ref: 'backend-template-test', commit: 'abc1234' },
            generatedAt: '2026-10-17T12:00:00.000Z'
        });
        assert.deepEqual(result.record, record);
        assert.ok(!JSON.stringify(record).includes(path.resolve('/out')), 'the output dir is never recorded');
    });
}

test('the given template ref and commit win over the cache markers', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.writeFile(path.join(projectDir, '.template-ref'), 'old\n');
    await generateBackend(valueOf({}), { projectDir, templateRef: 'backend-template-x', templateCommit: 'def5678' });
    const record = JSON.parse(await read(projectDir, '.cmpose/generation.json'));
    assert.deepEqual(record.template, { repo: pins.backend.repo, ref: 'backend-template-x', commit: 'def5678' });
    assert.equal(record.generatorVersion, null);
});

test('a project that fails verification throws', async (t) => {
    const projectDir = await fixtureCopy(t);
    // a sharing word outside the markers survives the off variant
    await fs.appendFile(path.join(projectDir, 'README.md'), '\nInvite a friend.\n');
    await assert.rejects(generateBackend(valueOf({ sharing: false }), { projectDir }),
        /^Error: backend verification failed: sharing word in README\.md \(sharing is off\)$/);
});

test('recordCarriesSample', async (t) => {
    assert.equal(buildBackendRecord(valueOf({}), {}).sample, true);
    assert.equal(buildBackendRecord(valueOf({ sample: false }), {}).sample, false);
    const projectDir = await fixtureCopy(t);
    const { record } = await generateBackend(valueOf({ sample: false }), { projectDir });
    assert.equal(record.sample, false);
    assert.equal(JSON.parse(await read(projectDir, '.cmpose/generation.json')).sample, false);
});

test('a sample leftover fails verification when sample is off', async (t) => {
    const projectDir = await fixtureCopy(t);
    // a sample word outside the markers survives the off variant
    await fs.appendFile(path.join(projectDir, 'README.md'), '\nTry GET /items.\n');
    await assert.rejects(generateBackend(valueOf({ sample: false }), { projectDir }),
        /^Error: backend verification failed: sample word in README\.md \(sample is off\)$/);
});

test('a template older than the sample option fails with its ref, before anything changes', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.remove(path.join(projectDir, 'tools', 'sample-paths.txt'));
    await fs.writeFile(path.join(projectDir, '.template-ref'), 'backend-template-2026.10.01\n');
    await assert.rejects(generateBackend(valueOf({ sample: false }), { projectDir }),
        /^Error: backend template backend-template-2026\.10\.01 predates the sample option \(no tools\/sample-paths\.txt\); use a newer backend template tag$/);
    // nothing was resolved or removed
    assert.ok(await exists(projectDir, 'tools/sharing-paths.txt'));
    assert.ok(await exists(projectDir, 'tools/resolve-markers.sh'));
    assert.ok(await exists(projectDir, `src/main/kotlin/${TEMPLATE_PKG_DIR}/feature/sample`));
});

test('a snapshot\'s hidden dependabot file is restored', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, '.github', 'dependabot.yml.template'), 'version: 2 # hidden\n');
    await generateBackend(valueOf({}), { projectDir });
    assert.equal(await read(projectDir, '.github/dependabot.yml'), 'version: 2 # hidden\n');
    assert.equal(await exists(projectDir, '.github/dependabot.yml.template'), false);
});

test('a template with dependabot.yml generates as before', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, '.github', 'dependabot.yml'), 'version: 2 # plain\n');
    await generateBackend(valueOf({}), { projectDir });
    assert.equal(await read(projectDir, '.github/dependabot.yml'), 'version: 2 # plain\n');
    assert.equal(await exists(projectDir, '.github/dependabot.yml.template'), false);
});

test('with both names the hidden one wins', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, '.github', 'dependabot.yml'), 'version: 2 # plain\n');
    await fs.outputFile(path.join(projectDir, '.github', 'dependabot.yml.template'), 'version: 2 # hidden\n');
    await generateBackend(valueOf({}), { projectDir });
    assert.equal(await read(projectDir, '.github/dependabot.yml'), 'version: 2 # hidden\n');
    assert.equal(await exists(projectDir, '.github/dependabot.yml.template'), false);
});

test('a snapshot\'s .template workflows are restored', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml.template'), 'name: ci\n');
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'deploy.yaml.template'), 'name: deploy\n');
    await fs.outputFile(path.join(projectDir, '.github', 'dependabot.yml.template'), 'version: 2\n');
    await generateBackend(valueOf({}), { projectDir });
    assert.equal(await read(projectDir, '.github/workflows/ci.yml'), 'name: ci\n');
    assert.equal(await read(projectDir, '.github/workflows/deploy.yaml'), 'name: deploy\n');
    assert.equal(await read(projectDir, '.github/dependabot.yml'), 'version: 2\n');
    for (const rel of ['.github/workflows/ci.yml.template', '.github/workflows/deploy.yaml.template', '.github/dependabot.yml.template']) {
        assert.equal(await exists(projectDir, rel), false, rel);
    }
});

test('a workflow under both names is refused before anything changes', async (t) => {
    const projectDir = await fixtureCopy(t);
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml'), 'name: plain\n');
    await fs.outputFile(path.join(projectDir, '.github', 'workflows', 'ci.yml.template'), 'name: hidden\n');
    await assert.rejects(generateBackend(valueOf({}), { projectDir }),
        { message: 'The template has both .github/workflows/ci.yml and .github/workflows/ci.yml.template' });
    assert.ok(await exists(projectDir, 'tools/sharing-paths.txt'));
    assert.ok(await exists(projectDir, `src/main/kotlin/${TEMPLATE_PKG_DIR}/feature/sample`));
});

test('the record holds only known options', () => {
    const record = buildBackendRecord({ ...valueOf({ sharing: true }), secret: 'x' }, {});
    assert.equal(record.sharing, true);
    assert.equal(JSON.stringify(record).includes('secret'), false);
    assert.deepEqual(record.template, { repo: pins.backend.repo, ref: null, commit: null });
});
