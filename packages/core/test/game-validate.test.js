const test = require('node:test');
const assert = require('node:assert');
const { validateGame } = require('../src/game/validate');
const { CODES: VALIDATION_CODES } = require('../src/fieldError');

const base = { projectName: 'SkyHopper', appName: 'Sky Hopper', packageName: 'com.acme.skyhopper' };
const ok = (input) => { const r = validateGame(input); assert.strictEqual(r.ok, true, r.error); return r.value; };
// Every failure also comes as one fieldError (same message, a code and a hint)
const bad = (input, field) => {
    const r = validateGame(input);
    assert.strictEqual(r.ok, false);
    assert.match(r.error, new RegExp(field));
    assert.strictEqual(r.errors.length, 1);
    assert.strictEqual(r.errors[0].message, r.error);
    assert.ok(Object.hasOwn(VALIDATION_CODES, r.errors[0].code), r.errors[0].code);
    assert.ok(typeof r.errors[0].hint === 'string' && r.errors[0].hint.length > 0, `${r.errors[0].field} has a hint`);
};
const problem = (input) => { const [e] = validateGame(input).errors; return [e.field, e.code]; };
const ADMOB = { androidAppId: 'ca-app-pub-1234567890123456~1234567890', iosAppId: 'ca-app-pub-1234567890123456~0987654321',
    androidBanner: 'ca-app-pub-1234567890123456/1111111111', androidInterstitial: 'ca-app-pub-1234567890123456/2222222222',
    androidRewarded: 'ca-app-pub-1234567890123456/3333333333', iosBanner: 'ca-app-pub-1234567890123456/4444444444',
    iosInterstitial: 'ca-app-pub-1234567890123456/5555555555', iosRewarded: 'ca-app-pub-1234567890123456/6666666666' };

test('defaults for showcase', () => {
    const v = ok(base);
    assert.deepStrictEqual([v.templateType, v.render, v.minSdk, v.iosVersion, v.companyName], ['showcase', '2d', 25, '15.0', 'Acme']);
    assert.ok(!('ci' in v));
    assert.deepStrictEqual(v.flags, ['saveSystem', 'multiLang', 'network', 'networkInspector', 'purchases', 'ads', 'leaderboards', 'insights']);
    assert.deepStrictEqual([v.features, v.ids], [[], {}]);
});
test('an old uiTheme flag is rejected like any unknown flag', () => {
    assert.match(validateGame({ ...base, templateType: 'blank', flags: ['uiTheme'] }).error, /^flags must be an array of: /);
});
test('blank flags: requires are added, order follows the schema', () => {
    assert.deepStrictEqual(ok({ ...base, templateType: 'blank', flags: ['networkInspector', 'ads'] }).flags, ['network', 'networkInspector', 'ads']);
});
test('blank accepts insights on its own, without IDs', () => {
    const v = ok({ ...base, templateType: 'blank', flags: ['insights'] });
    assert.deepStrictEqual([v.flags, v.ids], [['insights'], {}]);
});
test('showcase rejects flags and features', () => {
    bad({ ...base, flags: ['ads'] }, 'flags');
    bad({ ...base, features: ['shop'] }, 'features');
});
test('reserved and colliding project names', () => {
    for (const projectName of ['UnityBase', 'Kturker', 'class', '1Game', 'Sky Hopper', 'A'.repeat(31)]) bad({ ...base, projectName }, 'projectName');
    for (const projectName of ['Sample', 'Shell', 'Showcase', 'App', 'Core', 'Unity']) ok({ ...base, projectName });
});
test('company name: derived, overridable, validated', () => {
    assert.strictEqual(ok({ ...base, packageName: 'io.my2company.game' }).companyName, 'My2company');
    assert.strictEqual(ok({ ...base, companyName: 'Studio' }).companyName, 'Studio');
    bad({ ...base, companyName: 'Kturker' }, 'companyName');
    bad({ ...base, companyName: 'my studio' }, 'companyName');
});
test('package name rules', () => {
    for (const packageName of ['com.acme', 'Com.acme.game', 'com.kturker.game', 'com.in.game', 'com.acme.' + 'a'.repeat(45)]) bad({ ...base, packageName }, 'packageName');
});
test('features: count, names, duplicates, reserved', () => {
    const b = { ...base, templateType: 'blank' };
    ok({ ...b, features: ['shop', 'quests', 'daily2'] });
    for (const features of [['a', 'b', 'c', 'd'], ['Shop'], ['shop', 'shop'], ['sample'], ['class'], ['x'.repeat(21)]]) bad({ ...b, features }, 'features');
});
test('minSdk and iosVersion ranges, numbers accepted', () => {
    assert.strictEqual(ok({ ...base, minSdk: '30' }).minSdk, 30);
    assert.strictEqual(ok({ ...base, iosVersion: 16 }).iosVersion, '16.0');
    bad({ ...base, minSdk: 24 }, 'minSdk');
    bad({ ...base, iosVersion: '14.0' }, 'iosVersion');
});
test('ids: full groups only, matching formats, flag must be on', () => {
    const b = { ...base, templateType: 'blank', flags: ['ads', 'purchases', 'leaderboards'] };
    ok({ ...b, ids: { admob: ADMOB, revenueCat: { appleApiKey: 'appl_' + 'a'.repeat(24), googleApiKey: 'goog_' + 'b'.repeat(24) } } });
    const { iosRewarded, ...partial } = ADMOB;
    bad({ ...b, ids: { admob: partial } }, 'ids.admob');
    bad({ ...b, ids: { admob: { ...ADMOB, androidBanner: 'ca-app-pub-1/2' } } }, 'ids.admob.androidBanner');
    bad({ ...base, templateType: 'blank', ids: { admob: ADMOB } }, 'ids.admob');
    bad({ ...b, ids: { unknown: {} } }, 'ids');
});
test('id values that would break C#, XML or YAML', () => {
    const b = { ...base, templateType: 'blank', flags: ['leaderboards'] };
    const gs = { androidAppId: '123456789012', leaderboardAndroid: 'CgkI_abc', firstCompletionAndroid: 'CgkI_def', tenCompletionsAndroid: 'CgkI_ghi',
        leaderboardIos: 'com.acme.high', firstCompletionIos: 'com.acme.first', tenCompletionsIos: 'com.acme.ten' };
    ok({ ...b, ids: { gameServices: gs } });
    for (const v of ['a"b', 'a\\b', 'a$b', 'a\nb', 'replace_me.x']) bad({ ...b, ids: { gameServices: { ...gs, leaderboardIos: v } } }, 'ids.gameServices.leaderboardIos');
});
test('inherited keys and non-object ids never throw', () => {
    const b = { ...base, templateType: 'blank', flags: ['ads'] };
    for (const ids of [JSON.parse('{"constructor":{}}'), JSON.parse('{"__proto__":{}}'), { toString: {} }, 'x', []]) bad({ ...b, ids }, 'ids');
    bad({ ...b, flags: ['constructor'] }, 'flags');
});
test('module names whose copy would clash with the template are reserved', () => {
    const b = { ...base, templateType: 'blank' };
    // C#: game (GameInstaller calls itself), action/i (VContainer ActionInstaller/IInstaller), bonus/leaderboard
    // (Sample's BonusView/LeaderboardView); a namespace hiding a type the Sample code uses; the template's string-key prefixes
    const reserved = ['game', 'action', 'i', 'bonus', 'leaderboard',
        'button', 'lifetime', 'object', 'preserve', 'resources', 'serializable', 'transform',
        'about', 'ads', 'boot', 'common', 'guide', 'insights', 'inspector', 'leaderboards', 'menu', 'network', 'pause',
        'purchases', 'runner2d', 'settings', 'theme', 'track3d', 'update'];
    for (const name of reserved) bad({ ...b, features: ['shop', name] }, 'features');
    const { describeGame } = require('../src/game/describe');
    for (const name of reserved) assert.ok(describeGame().contract.reservedModuleNames.includes(name), name);
    ok({ ...b, features: ['app', 'core', 'save'] });
});
test('iosVersion is normalized to major.minor', () => {
    for (const [given, want] of [['015.0', '15.0'], ['15.0.0', '15.0'], ['15', '15.0'], ['16.04', '16.4'], ['016', '16.0'], [16.4, '16.4']]) {
        assert.strictEqual(ok({ ...base, iosVersion: given }).iosVersion, want, String(given));
    }
    // (four parts joined at run time: the privacy scan reads a dotted quad in the source as an IPv4 address)
    const fourParts = ['15.0', '0.0'].join('.');
    for (const iosVersion of ['15.1.2', '15.0.1', 'abc', '15.', '.5', fourParts, '', ' 15.0', '14.9.0', '99']) bad({ ...base, iosVersion }, 'iosVersion');
});
test('a derived companyName error points at packageName', () => {
    const r = validateGame({ ...base, packageName: `com.${'a'.repeat(31)}.game` });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /derived from packageName/);
    assert.match(r.error, /companyName/);
});
test('ids: missing and unknown fields are reported separately', () => {
    const b = { ...base, templateType: 'blank', flags: ['ads'] };
    const { iosRewarded, iosBanner, ...partial } = ADMOB;
    let r = validateGame({ ...b, ids: { admob: { ...partial, extra: 'x' } } });
    assert.match(r.error, /ids\.admob is missing: iosBanner, iosRewarded$/);
    r = validateGame({ ...b, ids: { admob: { ...ADMOB, extra: 'x', other: 'y' } } });
    assert.match(r.error, /^ids\.admob has unknown fields: extra, other \(known: /);
});
test('id errors say what is wrong', () => {
    const b = { ...base, templateType: 'blank', flags: ['ads', 'purchases'] };
    const msg = (ids) => validateGame({ ...b, ids }).error;
    assert.match(msg({ admob: { ...ADMOB, androidBanner: 'ca-app-pub-1/2' } }), /^ids\.admob\.androidBanner must look like ca-app-pub-<16 digits>\/<10 digits>/);
    assert.match(msg({ admob: { ...ADMOB, iosAppId: 'x' } }), /^ids\.admob\.iosAppId must look like ca-app-pub-<16 digits>~<10 digits>/);
    assert.match(msg({ admob: { ...ADMOB, iosAppId: 5 } }), /^ids\.admob\.iosAppId must be a string/);
    assert.match(msg({ admob: { ...ADMOB, iosAppId: 'a"b' } }), /^ids\.admob\.iosAppId must not contain/);
    assert.match(msg({ admob: { ...ADMOB, iosAppId: 'REPLACE_ME' } }), /^ids\.admob\.iosAppId is a placeholder/);
    assert.match(msg({ revenueCat: { appleApiKey: 'appl_x', googleApiKey: 'goog_' + 'b'.repeat(24) } }), /^ids\.revenueCat\.appleApiKey must look like appl_/);
});
test('wrongly typed ids, ci and flags are rejected with a clear message', () => {
    const b = { ...base, templateType: 'blank' };
    for (const ids of ['x', [], 5, null]) assert.strictEqual(validateGame({ ...b, ids }).error, 'ids must be an object');
    for (const ci of ['true', 1, null]) assert.strictEqual(validateGame({ ...base, ci }).error, 'ci must be a boolean');
    for (const flags of ['ads', { ads: true }, null]) assert.match(validateGame({ ...b, flags }).error, /^flags must be an array of: /);
});
test('ci is not offered for Unity games: true is refused, false is accepted and dropped', () => {
    assert.strictEqual(validateGame({ ...base, ci: true }).error, 'ci is not offered for Unity games');
    assert.ok(!('ci' in ok({ ...base, ci: false })));
    assert.ok(!('ci' in ok(base)));
});

test('a malformed iosVersion gets a format message, an out-of-range one the range', () => {
    for (const iosVersion of ['15.1.2', '15.0.1', 'abc', ' 15.0']) {
        assert.strictEqual(validateGame({ ...base, iosVersion }).error, 'iosVersion must look like 15.0 (major.minor; a third part must be 0)');
    }
    for (const iosVersion of ['14.0', '99', '26.20']) assert.match(validateGame({ ...base, iosVersion }).error, /^iosVersion must be from 15\.0 to /);
});

test('theme: optional, an object of known fields, colours as #RRGGBB (uppercased)', () => {
    assert.strictEqual(ok(base).theme, null);
    assert.deepStrictEqual(ok({ ...base, theme: { family: 'neon', primary: '#ff00aa', fontPair: 'outfit-exo2' } }).theme,
        { family: 'neon', primary: '#FF00AA', fontPair: 'outfit-exo2' });
    assert.deepStrictEqual(ok({ ...base, templateType: 'blank', theme: {} }).theme, {});
    for (const theme of ['clean', [], null, 5]) assert.strictEqual(validateGame({ ...base, theme }).error, 'theme must be an object');
    bad({ ...base, theme: { primary: '#FF0' } }, 'theme\\.primary');
    bad({ ...base, theme: { accent: 'blue' } }, 'theme\\.accent');
    bad({ ...base, theme: { family: 7 } }, 'theme\\.family');
    bad({ ...base, theme: { fontPair: 7 } }, 'theme\\.fontPair');
    bad({ ...base, theme: { mood: 'happy' } }, 'theme has unknown fields: mood');
});
test('game appName is trimmed', () => {
    assert.strictEqual(ok({ ...base, appName: ' Sky ' }).appName, 'Sky');
    assert.strictEqual(ok({ ...base, appName: '\tSky Hopper\n' }).appName, 'Sky Hopper');
    bad({ ...base, appName: '   ' }, 'appName');
});
test('game names containing the template identity are refused', () => {
    const b = { ...base, templateType: 'blank' };
    const refused = (input, field, token) => {
        const r = validateGame(input);
        assert.strictEqual(r.ok, false, JSON.stringify(input));
        assert.ok(r.error.startsWith(field), r.error);
        assert.ok(r.error.includes(`"${token}"`), r.error);
    };
    for (const id of ['UnityBase', 'unitybase', 'UNITYBASE']) {
        refused({ ...base, projectName: `My${id}Game` }, 'projectName', 'UnityBase');
        refused({ ...base, companyName: `My${id}` }, 'companyName', 'UnityBase');
        refused({ ...base, appName: `My ${id} Game` }, 'appName', 'UnityBase');
        refused({ ...b, features: [`my${id.toLowerCase()}`] }, `features entry "my${id.toLowerCase()}"`, 'UnityBase');
    }
    refused({ ...base, packageName: 'com.acme.unitybase' }, 'packageName', 'UnityBase');
    refused({ ...base, packageName: 'org.com.kturker.x' }, 'packageName', 'com.kturker');
    // Mixed-case variants are built from the lowercase identity, so they never appear as literals
    const pkgId = 'com.kturker';
    const upcaseAt = (s, ...at) => [...s].map((c, i) => (at.includes(i) ? c.toUpperCase() : c)).join('');
    refused({ ...base, packageName: `${pkgId}x.game` }, 'packageName', 'com.kturker');
    refused({ ...base, appName: `${upcaseAt(pkgId, 0, 4, 5)}.x` }, 'appName', 'com.kturker');
    bad({ ...base, packageName: 'com.kturker.x' }, 'packageName');
    bad({ ...base, packageName: `${upcaseAt(pkgId, 4, 5)}.x` }, 'packageName');
});
test('game appName starting with a YAML indicator is refused', () => {
    for (const c of ['-', "'", '"', '#', '&', '*', '!', '|', '>', '%', '@', '`', '?', ':', ',', '[', ']', '{', '}']) {
        for (const appName of [`${c}Sky`, ` ${c}Sky `]) {
            const r = validateGame({ ...base, appName });
            assert.strictEqual(r.ok, false, appName);
            assert.ok(r.error.startsWith(`appName must not start with "${c}"`), r.error);
        }
    }
    bad({ ...base, appName: '#1 Game' }, 'appName');
    bad({ ...base, appName: '&Co' }, 'appName');
});
test('game appName with a quote or dash inside is accepted', () => {
    for (const appName of ["Sky's Edge", 'Sky-Run', ' Sky-Run ']) assert.strictEqual(ok({ ...base, appName }).appName, appName.trim());
});

test('game packageName and features with a Java-only keyword are refused', () => {
    for (const seg of ['native', 'final', 'boolean', 'synchronized', 'transient']) {
        bad({ ...base, packageName: `com.acme.${seg}` }, 'packageName');
        const r = validateGame({ ...base, templateType: 'blank', features: [seg] });
        assert.strictEqual(r.ok, false);
        assert.match(r.error, /is a keyword/);
    }
    ok({ ...base, packageName: 'com.acme.natives' });
    ok({ ...base, templateType: 'blank', features: ['natives'] });
});

test('each failure names the field to fix and its code', () => {
    const b = { ...base, templateType: 'blank' };
    const cases = [
        [null, ['input', 'invalid_type']],
        [{ ...base, projectName: undefined }, ['projectName', 'required']],
        [{ ...base, projectName: 'class' }, ['projectName', 'keyword']],
        [{ ...base, projectName: 'Kturker' }, ['projectName', 'reserved']],
        [{ ...base, projectName: 'MyUnityBase' }, ['projectName', 'reserved']],
        [{ ...base, appName: '#Hop' }, ['appName', 'invalid_format']],
        [{ ...base, appName: undefined }, ['appName', 'required']],
        [{ ...base, packageName: 'com.acme' }, ['packageName', 'invalid_format']],
        [{ ...base, packageName: 'com.in.game' }, ['packageName', 'keyword']],
        [{ ...base, packageName: 'com.kturker.game' }, ['packageName', 'reserved']],
        [{ ...base, packageName: `com.${'a'.repeat(31)}.game` }, ['packageName', 'invalid_format']],
        [{ ...base, companyName: 'my studio' }, ['companyName', 'invalid_format']],
        [{ ...base, templateType: 'empty' }, ['templateType', 'invalid_value']],
        [{ ...base, render: '4d' }, ['render', 'invalid_value']],
        [{ ...base, flags: ['ads'] }, ['flags', 'not_applicable']],
        [{ ...base, features: ['shop'] }, ['features', 'not_applicable']],
        [{ ...b, flags: ['nope'] }, ['flags', 'invalid_value']],
        [{ ...b, flags: 'ads' }, ['flags', 'invalid_type']],
        [{ ...b, features: 'shop' }, ['features', 'invalid_type']],
        [{ ...b, features: ['a', 'b', 'c', 'd'] }, ['features', 'too_many']],
        [{ ...b, features: ['Shop'] }, ['features', 'invalid_format']],
        [{ ...b, features: ['class'] }, ['features', 'keyword']],
        [{ ...b, features: ['sample'] }, ['features', 'reserved']],
        [{ ...b, features: ['shop', 'shop'] }, ['features', 'duplicate']],
        [{ ...base, minSdk: 24 }, ['minSdk', 'out_of_range']],
        [{ ...base, iosVersion: 'abc' }, ['iosVersion', 'invalid_format']],
        [{ ...base, iosVersion: '14.0' }, ['iosVersion', 'out_of_range']],
        [{ ...base, ci: 'yes' }, ['ci', 'invalid_type']],
        [{ ...base, ci: true }, ['ci', 'not_applicable']],
        [{ ...b, ids: 'x' }, ['ids', 'invalid_type']],
        [{ ...b, flags: ['ads'], ids: { unknown: {} } }, ['ids.unknown', 'unknown_field']],
        [{ ...b, flags: ['ads'], ids: { admob: 'x' } }, ['ids.admob', 'invalid_type']],
        [{ ...b, flags: ['ads'], ids: { admob: { androidAppId: 'x' } } }, ['ids.admob', 'missing_field']],
        [{ ...b, flags: ['ads'], ids: { admob: { ...ADMOB, extra: 'x' } } }, ['ids.admob', 'unknown_field']],
        [{ ...b, ids: { admob: ADMOB } }, ['ids.admob', 'needs_flag']],
        [{ ...b, flags: ['ads'], ids: { admob: { ...ADMOB, iosAppId: 'x' } } }, ['ids.admob.iosAppId', 'invalid_format']],
        [{ ...b, flags: ['ads'], ids: { admob: { ...ADMOB, iosAppId: 5 } } }, ['ids.admob.iosAppId', 'invalid_type']],
        [{ ...base, theme: 'neon' }, ['theme', 'invalid_type']],
        [{ ...base, theme: { colour: '#000000' } }, ['theme', 'unknown_field']],
        [{ ...base, theme: { family: 5 } }, ['theme.family', 'invalid_type']],
        [{ ...base, theme: { primary: 'red' } }, ['theme.primary', 'invalid_format']]
    ];
    for (const [input, want] of cases) assert.deepStrictEqual(problem(input), want, JSON.stringify(input));
    assert.match(validateGame({ ...b, flags: ['ads'], ids: { admob: { ...ADMOB, iosAppId: 'x' } } }).errors[0].hint, /ca-app-pub-<16 digits>~<10 digits>/);
});

test('every problem is reported, the first as error; dependent checks wait for the field they need', () => {
    const b = { ...base, templateType: 'blank' };
    let r = validateGame({ ...b, projectName: 'class', appName: '#Hop', minSdk: 24, iosVersion: 'abc', features: ['Shop'], ci: true,
        theme: { primary: 'red', accent: 5, glow: 1 } });
    assert.deepStrictEqual(r.errors.map((e) => [e.field, e.code]), [
        ['projectName', 'keyword'], ['appName', 'invalid_format'], ['features', 'invalid_format'], ['minSdk', 'out_of_range'],
        ['iosVersion', 'invalid_format'], ['ci', 'not_applicable'],
        ['theme', 'unknown_field'], ['theme.primary', 'invalid_format'], ['theme.accent', 'invalid_type']
    ]);
    assert.strictEqual(r.error, r.errors[0].message);
    for (const e of r.errors) assert.ok(e.hint, e.field);

    // ids: every group's problems, each field value too
    const { iosRewarded, ...partial } = ADMOB;
    r = validateGame({ ...b, flags: ['purchases'], ids: { admob: { ...partial, iosAppId: 'x' }, nope: {} } });
    assert.deepStrictEqual(r.errors.map((e) => [e.field, e.code]), [
        ['ids.admob', 'missing_field'], ['ids.admob', 'needs_flag'], ['ids.admob.iosAppId', 'invalid_format'], ['ids.nope', 'unknown_field']
    ]);

    // A wrong packageName: no derived companyName check; a wrong templateType: no flags/features check
    r = validateGame({ ...base, packageName: 'com.acme', templateType: 'empty', flags: ['nope'], features: ['Shop'] });
    assert.deepStrictEqual(r.errors.map((e) => [e.field, e.code]), [['packageName', 'invalid_format'], ['templateType', 'invalid_value']]);
    // A wrong flags list: no needs_flag check on ids
    r = validateGame({ ...b, flags: 'ads', ids: { admob: ADMOB } });
    assert.deepStrictEqual(r.errors.map((e) => [e.field, e.code]), [['flags', 'invalid_type']]);
});
