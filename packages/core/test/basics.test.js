'use strict';
const test = require('node:test');
const assert = require('node:assert');
const core = require('../src');

test('core exposes its version, template identity, limits and pins', () => {
    assert.strictEqual(core.version, require('../package.json').version);
    assert.strictEqual(core.templateIdentity.OLD_PACKAGE_NAME, 'com.kturker.multiplatform');
    assert.strictEqual(core.templateIdentity.OLD_PROJECT_NAME, 'Multiplatform');
    assert.deepStrictEqual(core.limits, { minSdkMin: 24, minSdkMax: 36, iosVersionMin: '15.0', iosVersionMax: '26.2', maxModules: 3 });
    const { commit: cmpCommit, ...cmp } = core.pins.cmp;
    const { commit: backendCommit, ...backend } = core.pins.backend;
    assert.deepStrictEqual(cmp, { repo: 'whinstudio/cmpose-template', ref: 'template-2026.12.01' });
    assert.deepStrictEqual(backend, { repo: 'whinstudio/cmpose-backend-template', ref: 'backend-template-2026.12.01' });
    // Each pin names the full commit its tag points to (a ...PENDING ref may have none yet)
    assert.deepStrictEqual(Object.keys(core.pins).sort(), ['backend', 'cmp', 'game']);
    assert.ok([cmpCommit, backendCommit].every((c) => /^[0-9a-f]{40}$/.test(c)));
    for (const pin of Object.values(core.pins)) assert.ok(/^[0-9a-f]{40}$/.test(pin.commit) || (/PENDING/.test(pin.ref) && pin.commit === null), pin.ref);
});

test('core exposes the request parser, the template types and the validator file for consumers', () => {
    const fs = require('fs');
    const path = require('path');
    assert.strictEqual(typeof core.requestParser.parseGenerateBody, 'function');
    assert.deepStrictEqual(core.TEMPLATE_TYPES, ['showcase', 'blank']);
    assert.strictEqual(core.TEMPLATE_TYPES, core.requestParser.TEMPLATE_TYPES);
    assert.ok(path.isAbsolute(core.validatorPath));
    assert.strictEqual(path.basename(core.validatorPath), 'ProjectValidator.js');
    assert.ok(fs.readFileSync(core.validatorPath, 'utf8').includes('ProjectValidator'));
});

test('core exposes the featuresConfig defaults (frozen)', () => {
    const { DEFAULTS, BOOLEAN_KEYS } = core.featuresConfig;
    assert.deepStrictEqual(Object.keys(DEFAULTS).sort(), [...BOOLEAN_KEYS].sort());
    assert.ok(BOOLEAN_KEYS.includes('insights'));
    assert.ok(Object.values(DEFAULTS).every((v) => v === false));
    assert.ok(Object.isFrozen(DEFAULTS));
});
