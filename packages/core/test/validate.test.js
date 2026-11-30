'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { validate, minSdkAboveTarget } = require('../src/validate');
const PV = require('../src/ProjectValidator');

const base = { projectName: 'MyApp', appName: 'My App', packageName: 'com.example.myapp', minSdk: '24', iosVersion: '15.0' };

test('valid input comes back trimmed with defaults', () => {
    const r = validate({ ...base, projectName: ' MyApp ', appName: ' My App ' });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value.projectName, 'MyApp');
    assert.strictEqual(r.value.appName, 'My App');
    assert.strictEqual(r.value.templateType, 'showcase');
    assert.deepStrictEqual(r.value.features, []);
});

test('body shape errors come from the request parser', () => {
    assert.strictEqual(validate(null).ok, false);
    assert.strictEqual(validate({ ...base, projectName: 5 }).ok, false);
});

// error keeps the hosted generator's string; errors[0] is the same problem as a fieldError
function failure(r, field, code, error) {
    assert.strictEqual(r.ok, false);
    if (error !== undefined) assert.strictEqual(r.error, error);
    assert.strictEqual(r.errors.length, 1);
    const [e] = r.errors;
    assert.deepStrictEqual([e.field, e.code, e.message], [field, code, r.error]);
    assert.ok(typeof e.hint === 'string' && e.hint.length > 0, `${field} has a hint`);
}

test('rule errors carry the validator messages, the field, a code and a hint', () => {
    failure(validate({ ...base, projectName: 'My App' }), 'projectName', 'has_spaces', PV.messages.projectNameSpaces);
    failure(validate({ ...base, projectName: 'A'.repeat(31) }), 'projectName', 'too_long', PV.messages.projectNameTooLong);
    failure(validate({ ...base, projectName: 'My1' }), 'projectName', 'invalid_format', PV.messages.projectNameInvalid);
    failure(validate({ ...base, packageName: 'com.kturker.multiplatform.x' }), 'packageName', 'invalid_format', PV.messages.packageNameInvalid);
    failure(validate({ ...base, packageName: 'com.example my' }), 'packageName', 'has_spaces', PV.messages.packageNameSpaces);
    failure(validate({ ...base, packageName: `com.example.${'a'.repeat(40)}` }), 'packageName', 'too_long', PV.messages.packageNameTooLong);
    failure(validate({ ...base, appName: 'My <App>' }), 'appName', 'invalid_format', PV.messages.appNameInvalid);
    failure(validate({ ...base, minSdk: '10' }), 'minSdk', 'out_of_range', PV.messages.minSdkInvalid);
    failure(validate({ ...base, iosVersion: '9.0' }), 'iosVersion', 'out_of_range', PV.messages.iosVersionInvalid);
    failure(validate({ ...base, iosVersion: 'abc' }), 'iosVersion', 'invalid_format', PV.messages.iosVersionInvalid);
    failure(validate({ ...base, minSdk: 'abc' }), 'minSdk', 'invalid_format', PV.messages.minSdkInvalid);
    failure(validate({ ...base, minSdk: '123' }), 'minSdk', 'out_of_range', PV.messages.minSdkInvalid);
    failure(validate({ ...base, features: ['a', 'b', 'c', 'd'] }), 'features', 'too_many', PV.messages.maxModulesReached);
    failure(validate({ ...base, features: ['a', 'a'] }), 'features', 'duplicate', PV.messages.moduleNameDuplicate);
    failure(validate({ ...base, features: ['a'.repeat(21)] }), 'features', 'too_long', PV.messages.moduleNameTooLong);
    failure(validate({ ...base, features: ['Profile'] }), 'features', 'invalid_format', PV.messages.moduleNameInvalid);
    failure(validate({ ...base, templateType: 'blank', featuresConfig: { room: 'yes' } }), 'featuresConfig.room', 'invalid_type');
    failure(validate({ ...base, templateType: 'blank', featuresConfig: { networkBaseUrl: 5 } }), 'featuresConfig.networkBaseUrl', 'invalid_type');
    failure(validate({ ...base, templateType: 'blank', featuresConfig: { detektYamlContent: 5 } }), 'featuresConfig.detektYamlContent', 'invalid_type');
});

test('body shape errors name the field and the code', () => {
    failure(validate(null), 'input', 'invalid_type');
    failure(validate({ ...base, projectName: undefined }), 'projectName', 'required');
    failure(validate({ ...base, minSdk: 24 }), 'minSdk', 'invalid_type');
    failure(validate({ ...base, templateType: 'blnk' }), 'templateType', 'invalid_value');
    failure(validate({ ...base, features: 'a' }), 'features', 'invalid_type');
    failure(validate({ ...base, featuresConfig: [] }), 'featuresConfig', 'invalid_type');
    failure(validate({ ...base, ci: 'yes' }), 'ci', 'invalid_type');
});

test('showcase locked modules are not counted', () => {
    assert.strictEqual(validate({ ...base, features: ['home', 'onboarding', 'a', 'b', 'c'] }).ok, true);
});

test('blank normalizes featuresConfig and checks the base URL', () => {
    const r = validate({ ...base, templateType: 'blank', featuresConfig: { networkInspector: true, theming: true } });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value.featuresConfig.network, true);
    assert.strictEqual(r.value.featuresConfig.dataStore, true);
    const bad = validate({ ...base, templateType: 'blank', featuresConfig: { network: true, networkBaseUrl: 'not a url' } });
    failure(bad, 'featuresConfig.networkBaseUrl', 'invalid_format', PV.messages.urlInvalid);
});

test('longPackageWithBackendIsRefused', () => {
    // 45 characters: fine for the app, 52 with .server
    const packageName = `com.example.${'a'.repeat(33)}`;
    assert.strictEqual(packageName.length, 45);
    assert.strictEqual(validate({ ...base, packageName, templateType: 'blank', featuresConfig: { backend: false } }).ok, true);
    assert.strictEqual(validate({ ...base, packageName, templateType: 'showcase' }).ok, true);
    failure(validate({ ...base, packageName, templateType: 'blank', featuresConfig: { backend: true } }),
        'packageName', 'too_long', `packageName is too long for the server package (${packageName}.server)`);
    // 43 + .server = 50: the limit itself is allowed
    const atLimit = `com.example.${'a'.repeat(31)}`;
    assert.strictEqual(validate({ ...base, packageName: atLimit, templateType: 'blank', featuresConfig: { backend: true } }).ok, true);
});

test('minSdk above the template target is rejected', () => {
    const r = validate({ ...base, minSdk: '36' }, { templateTargetSdk: '35' });
    assert.match(r.error, /target SDK \(35\)/);
    failure(r, 'minSdk', 'out_of_range');
    assert.strictEqual(minSdkAboveTarget('24', null), null);
    assert.strictEqual(minSdkAboveTarget('24', '36'), null);
});

test('every broken field is reported, in the wizard\'s order, the first as error', () => {
    const r = validate({ ...base, projectName: 'My App', packageName: 'com.example', appName: '', minSdk: '10', features: ['a', 'a'],
        templateType: 'blank', featuresConfig: { room: 'yes', ads: 1 } });
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.errors.map((e) => [e.field, e.code]), [
        ['projectName', 'has_spaces'], ['packageName', 'invalid_format'], ['appName', 'invalid_format'], ['features', 'duplicate'],
        ['minSdk', 'out_of_range'], ['featuresConfig.ads', 'invalid_type'], ['featuresConfig.room', 'invalid_type']
    ]);
    assert.strictEqual(r.error, PV.messages.projectNameSpaces);
    // Shape problems first, then the rules of the fields whose type is right
    const shaped = validate({ ...base, projectName: 5, appName: 'My <App>', ci: 'x' });
    assert.deepStrictEqual(shaped.errors.map((e) => [e.field, e.code]), [['projectName', 'invalid_type'], ['ci', 'invalid_type'], ['appName', 'invalid_format']]);
    assert.strictEqual(shaped.error, 'projectName is required and must be a string');
    assert.deepStrictEqual(validate(null).errors.map((e) => e.field), ['input']);
});
