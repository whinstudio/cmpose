'use strict';
const PV = require('../ProjectValidator');
const limits = require('../limits');
const { GAME_SCHEMA: S } = require('./contract');
const { checkThemeShape, THEME_FIELDS } = require('./themes');
const { fieldError } = require('../fieldError');

const CSHARP_KEYWORDS = ('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while').split(' ');
const KOTLIN_KEYWORDS = PV.KOTLIN_HARD_KEYWORDS;
// Unity's Android build uses packageName as the Gradle namespace, which AGP refuses with a Java keyword segment
const JAVA_KEYWORDS = PV.JAVA_KEYWORDS;

const NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,29}$/;
const PACKAGE_RE = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*){2,}$/;
const MODULE_RE = /^[a-z][a-z0-9]{0,19}$/;
// The template's identity (verifier.js IDENTITY_RULE): a name holding it in any case would fail the verifier late
const IDENTITY_TOKENS = ['UnityBase', 'com.kturker'];
// appName goes into ProjectSettings.asset as a plain YAML scalar: a leading indicator would change its meaning
const YAML_INDICATORS = "-'\"#&*!|>%@`?:,[]{}";
// 'M', 'M.m' or 'M.m.0' (leading zeros allowed); normalized to 'M.m'
const IOS_VERSION_RE = /^(\d+)(?:\.(\d+)(?:\.(0+))?)?$/;

// Each ID's pattern and the shape an error message names
const ADMOB_APP = { re: /^ca-app-pub-\d{16}~\d{10}$/, shape: 'ca-app-pub-<16 digits>~<10 digits>' };
const ADMOB_UNIT = { re: /^ca-app-pub-\d{16}\/\d{10}$/, shape: 'ca-app-pub-<16 digits>/<10 digits>' };
const GPGS_ID = { re: /^[A-Za-z0-9_-]{4,64}$/, shape: '4-64 letters, digits, _ or -' };
const GC_ID = { re: /^[A-Za-z0-9._-]{1,100}$/, shape: '1-100 letters, digits, ., _ or -' };
const ID_FORMATS = {
    admob: {
        androidAppId: ADMOB_APP, iosAppId: ADMOB_APP,
        androidBanner: ADMOB_UNIT, androidInterstitial: ADMOB_UNIT, androidRewarded: ADMOB_UNIT,
        iosBanner: ADMOB_UNIT, iosInterstitial: ADMOB_UNIT, iosRewarded: ADMOB_UNIT
    },
    revenueCat: {
        appleApiKey: { re: /^appl_[A-Za-z0-9]{20,}$/, shape: 'appl_ followed by at least 20 letters or digits' },
        googleApiKey: { re: /^goog_[A-Za-z0-9]{20,}$/, shape: 'goog_ followed by at least 20 letters or digits' }
    },
    gameServices: {
        androidAppId: { re: /^\d{6,20}$/, shape: '6-20 digits' },
        leaderboardAndroid: GPGS_ID, firstCompletionAndroid: GPGS_ID, tenCompletionsAndroid: GPGS_ID,
        leaderboardIos: GC_ID, firstCompletionIos: GC_ID, tenCompletionsIos: GC_ID
    }
};

// Why an ID value is rejected (null = valid). The value is written into C#, XML and YAML lines.
function idProblem(group, field, v) {
    if (typeof v !== 'string') return 'must be a string';
    if (/["\\$\r\n]/.test(v)) return 'must not contain ", \\, $ or a line break';
    if (/replace_me/i.test(v)) return 'is a placeholder (REPLACE_ME): use your real ID';
    const { re, shape } = ID_FORMATS[group][field];
    return re.test(v) ? null : `must look like ${shape}`;
}

// What to send instead, by field
function hintFor(field) {
    const idField = /^ids\.([A-Za-z]+)\.([A-Za-z]+)$/.exec(field);
    if (idField && Object.hasOwn(ID_FORMATS, idField[1]) && Object.hasOwn(ID_FORMATS[idField[1]], idField[2])) {
        return `Your real ID, shaped ${ID_FORMATS[idField[1]][idField[2]].shape}; or leave the ${idField[1]} group out to keep the test IDs.`;
    }
    if (field.startsWith('ids')) {
        return `An object of groups (${Object.keys(S.idGroups).join(', ')}), each with every field game_describe lists and its flag on; or leave ids out.`;
    }
    if (field === 'theme.primary' || field === 'theme.accent') return 'A colour shaped #RRGGBB, e.g. #E91E63.';
    if (field === 'theme.family' || field === 'theme.fontPair') return 'One of the ids game_describe lists under themes.families.';
    if (field.startsWith('theme')) return `An object with any of ${THEME_FIELDS.join(', ')} (strings); or leave theme out.`;
    const name = `1-${S.limits.nameMax} letters or digits, starting with a letter, not a C# keyword or ${S.reservedNames.join('/')}`;
    const hints = {
        input: 'Send the arguments as one JSON object.',
        projectName: `${name}, e.g. SkyHopper.`,
        companyName: `${name}, e.g. Acme; without it, packageName's second segment (capitalized) is used.`,
        appName: `1-${S.limits.appNameMax} characters: letters, digits, spaces and . _ ' -, not starting with a YAML indicator; e.g. Sky Hopper.`,
        packageName: `Lowercase reverse-domain with at least 3 segments, up to ${S.limits.packageNameMax} characters, ` +
            `e.g. com.example.skyhopper; no keyword segment, not under ${S.reservedPackagePrefix}.`,
        templateType: `Use one of: ${S.templateTypes.join(', ')}.`,
        render: `Use one of: ${S.renders.join(', ')}.`,
        flags: `blank only: a list of ${S.flags.join(', ')}.`,
        features: `blank only: up to ${S.limits.maxModules} distinct names of 1-${S.limits.moduleNameMax} lowercase letters or digits, ` +
            'starting with a letter, not a keyword or a reserved name (game_describe lists them).',
        minSdk: `A whole number from ${S.limits.minSdkMin} to ${S.limits.minSdkMax}.`,
        iosVersion: `major.minor from ${S.limits.iosVersionMin} to ${limits.iosVersionMax}, e.g. "${S.limits.iosVersionMin}".`,
        ci: 'Leave ci out: GameCI is not offered for Unity games.'
    };
    return hints[field] || null;
}

// A single problem as { ok: false, error, errors: [fieldError] }
const fail = (field, code, error) => ({ ok: false, error, errors: [fieldError(field, code, error, hintFor(field))] });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const inList = (list, word, ci) => list.includes(ci ? String(word).toLowerCase() : word);

function identityProblem(field, value) {
    const lower = value.toLowerCase();
    const token = IDENTITY_TOKENS.find((t) => lower.includes(t.toLowerCase()));
    return token ? { code: 'reserved', message: `${field} must not contain "${token}" in any case (reserved for the template's identity)` } : null;
}

// { code, message } or null
function checkName(field, value) {
    if (typeof value !== 'string' || !NAME_RE.test(value)) {
        return { code: value === undefined ? 'required' : 'invalid_format', message: `${field} must be 1-${S.limits.nameMax} letters or digits, starting with a letter` };
    }
    if (inList(CSHARP_KEYWORDS, value, false)) return { code: 'keyword', message: `${field} must not be a C# keyword` };
    if (S.reservedNames.includes(value)) return { code: 'reserved', message: `${field} is reserved` };
    return identityProblem(field, value);
}

function parseIosVersion(v) {
    return String(v).split('.').map(Number);
}
// '015.0' / '15.0.0' / '15' -> '15.0'; null when not a version this accepts
function normalizeIosVersion(v) {
    const m = typeof v === 'string' ? IOS_VERSION_RE.exec(v) : null;
    return m ? `${Number(m[1])}.${Number(m[2] || 0)}` : null;
}
function cmpVersion(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const d = (a[i] || 0) - (b[i] || 0);
        if (d) return d;
    }
    return 0;
}

// { value } or { problems: [{ field, code, error }] } (every problem). flags: the validated flags, or null when they are
// themselves wrong (the needs_flag check is then skipped)
function validateIds(ids, flags) {
    if (!isObject(ids)) return { problems: [{ field: 'ids', code: 'invalid_type', error: 'ids must be an object' }] };
    const problems = [];
    const bad = (field, code, error) => problems.push({ field, code, error });
    const out = {};
    for (const group of Object.keys(ids)) {
        const def = Object.hasOwn(S.idGroups, group) ? S.idGroups[group] : null;
        if (!def) {
            bad(`ids.${group}`, 'unknown_field', `ids.${group} is not a known group (${Object.keys(S.idGroups).join(', ')})`);
            continue;
        }
        const g = ids[group];
        if (!isObject(g)) {
            bad(`ids.${group}`, 'invalid_type', `ids.${group} must be an object`);
            continue;
        }
        const before = problems.length;
        const missing = def.fields.filter((f) => !Object.hasOwn(g, f));
        if (missing.length) bad(`ids.${group}`, 'missing_field', `ids.${group} is missing: ${missing.join(', ')}`);
        const extra = Object.keys(g).filter((f) => !def.fields.includes(f));
        if (extra.length) bad(`ids.${group}`, 'unknown_field', `ids.${group} has unknown fields: ${extra.join(', ')} (known: ${def.fields.join(', ')})`);
        if (flags && !flags.includes(def.flag)) bad(`ids.${group}`, 'needs_flag', `ids.${group} needs the ${def.flag} flag`);
        out[group] = {};
        for (const f of def.fields.filter((x) => Object.hasOwn(g, x))) {
            const problem = idProblem(group, f, g[f]);
            if (problem) bad(`ids.${group}.${f}`, typeof g[f] === 'string' ? 'invalid_format' : 'invalid_type', `ids.${group}.${f} ${problem}`);
            out[group][f] = g[f];
        }
        if (problems.length > before) delete out[group];
    }
    return problems.length ? { problems } : { value: out };
}

// Every field is checked: a failure lists one fieldError per problem in errors (a field's first broken rule; ids and
// theme report each of their parts) and keeps error, the first of them. A check that needs another field's value
// (companyName from packageName, flags and features from templateType, ids from flags) is skipped while that one is wrong.
function validateGame(input) {
    if (!isObject(input)) return fail('input', 'invalid_type', 'input must be an object');
    const errors = [];
    const add = (field, code, message) => errors.push(fieldError(field, code, message, hintFor(field)));
    const { projectName, packageName } = input;
    const appName = typeof input.appName === 'string' ? input.appName.trim() : input.appName;

    let err = checkName('projectName', projectName);
    if (err) add('projectName', err.code, err.message);

    if (typeof appName === 'string' && appName.length > 0 && YAML_INDICATORS.includes(appName[0])) {
        add('appName', 'invalid_format', `appName must not start with "${appName[0]}" (it would break the YAML in ProjectSettings.asset)`);
    } else if (typeof appName !== 'string' || !PV.validateAppName(appName) || appName.length > S.limits.appNameMax) {
        add('appName', appName === undefined ? 'required' : 'invalid_format', PV.messages.appNameInvalid.replace('App Name', 'appName'));
    } else if ((err = identityProblem('appName', appName))) {
        add('appName', err.code, err.message);
    }

    const segments = typeof packageName === 'string' ? packageName.split('.') : [];
    const packageErrors = errors.length;
    if (typeof packageName !== 'string' || !PACKAGE_RE.test(packageName) || packageName.length > S.limits.packageNameMax) {
        add('packageName', packageName === undefined ? 'required' : 'invalid_format',
            `packageName must look like com.company.app (lowercase, at least 3 segments, up to ${S.limits.packageNameMax} characters)`);
    } else if (segments.some((x) => inList(CSHARP_KEYWORDS, x, true) || inList(KOTLIN_KEYWORDS, x, true) || inList(JAVA_KEYWORDS, x, true))) {
        add('packageName', 'keyword', 'packageName must not contain a keyword segment');
    } else if (packageName === S.reservedPackagePrefix || packageName.startsWith(S.reservedPackagePrefix + '.')) {
        add('packageName', 'reserved', 'packageName must not use the reserved com.kturker prefix');
    } else if ((err = identityProblem('packageName', packageName))) {
        add('packageName', err.code, err.message);
    }
    const packageOk = errors.length === packageErrors;

    // Without companyName it comes from packageName's second segment: an error then points at packageName
    const derived = input.companyName === undefined;
    let companyName = input.companyName;
    if (!derived || packageOk) {
        if (derived) companyName = segments[1][0].toUpperCase() + segments[1].slice(1);
        err = checkName('companyName', companyName);
        if (err && !derived) add('companyName', err.code, err.message);
        if (err && derived) {
            add('packageName', err.code,
                `${err.message} (companyName "${companyName}" is derived from packageName's second segment: shorten it there or set companyName)`);
        }
    }

    const templateType = input.templateType === undefined ? 'showcase' : input.templateType;
    const templateOk = S.templateTypes.includes(templateType);
    if (!templateOk) add('templateType', 'invalid_value', `templateType must be one of: ${S.templateTypes.join(', ')}`);
    const render = input.render === undefined ? '2d' : input.render;
    if (!S.renders.includes(render)) add('render', 'invalid_value', `render must be one of: ${S.renders.join(', ')}`);

    const blank = templateType === 'blank';
    if (templateOk && !blank && input.flags !== undefined) add('flags', 'not_applicable', 'flags apply to blank only');
    if (templateOk && !blank && input.features !== undefined) add('features', 'not_applicable', 'features apply to blank only');

    // null while unknown (a wrong templateType or flags list)
    let flags = templateOk && !blank ? S.flags.slice() : null;
    if (blank) {
        const wanted = input.flags === undefined ? [] : input.flags;
        if (!Array.isArray(wanted) || wanted.some((f) => !S.flags.includes(f))) {
            add('flags', Array.isArray(wanted) ? 'invalid_value' : 'invalid_type', `flags must be an array of: ${S.flags.join(', ')}`);
        } else {
            const set = new Set(wanted);
            for (const f of wanted) for (const r of (Object.hasOwn(S.flagRequires, f) ? S.flagRequires[f] : [])) set.add(r);
            flags = S.flags.filter((f) => set.has(f));
        }
    }

    let features = [];
    if (blank && input.features !== undefined) {
        const problem = featuresProblem(input.features);
        if (problem) add('features', problem.code, problem.message);
        else features = input.features.slice();
    }

    let minSdk = S.limits.minSdkMin;
    if (input.minSdk !== undefined) {
        const raw = input.minSdk;
        const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN);
        if (!Number.isInteger(n) || n < S.limits.minSdkMin || n > S.limits.minSdkMax) {
            add('minSdk', 'out_of_range', `minSdk must be an integer from ${S.limits.minSdkMin} to ${S.limits.minSdkMax}`);
        } else {
            minSdk = n;
        }
    }

    let iosVersion = S.limits.iosVersionMin;
    if (input.iosVersion !== undefined) {
        let v = input.iosVersion;
        if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
        v = normalizeIosVersion(v);
        if (v === null) {
            add('iosVersion', 'invalid_format', 'iosVersion must look like 15.0 (major.minor; a third part must be 0)');
        } else if (cmpVersion(parseIosVersion(v), parseIosVersion(S.limits.iosVersionMin)) < 0
            || cmpVersion(parseIosVersion(v), parseIosVersion(limits.iosVersionMax)) > 0) {
            add('iosVersion', 'out_of_range', `iosVersion must be from ${S.limits.iosVersionMin} to ${limits.iosVersionMax}`);
        } else {
            iosVersion = v;
        }
    }

    // GameCI is not offered for Unity games: false (or absent) is accepted and dropped
    if (input.ci !== undefined && typeof input.ci !== 'boolean') add('ci', 'invalid_type', 'ci must be a boolean');
    else if (input.ci === true) add('ci', 'not_applicable', 'ci is not offered for Unity games');

    let ids = {};
    if (input.ids !== undefined) {
        const r = validateIds(input.ids, flags);
        if (r.problems) for (const p of r.problems) add(p.field, p.code, p.error);
        else ids = r.value;
    }

    // The family and font pair are checked against the template's themes.json later (validateTheme)
    let theme = null;
    if (input.theme !== undefined) {
        const r = checkThemeShape(input.theme);
        if (r.error) for (const p of r.problems) add(p.field, p.code, p.error);
        else theme = r.value;
    }

    if (errors.length) return { ok: false, error: errors[0].message, errors };
    return {
        ok: true,
        value: { projectName, appName, packageName, companyName, templateType, render, flags, features, minSdk, iosVersion, ids, theme }
    };
}

// The first problem of a blank game's features list ({ code, message }), or null
function featuresProblem(list) {
    if (!Array.isArray(list)) return { code: 'invalid_type', message: 'features must be an array' };
    if (list.length > S.limits.maxModules) return { code: 'too_many', message: `features allows at most ${S.limits.maxModules} entries` };
    for (const f of list) {
        if (typeof f !== 'string' || !MODULE_RE.test(f)) {
            return { code: 'invalid_format', message: `features entry "${f}" must be 1-${S.limits.moduleNameMax} lowercase letters or digits, starting with a letter` };
        }
        if (inList(CSHARP_KEYWORDS, f, true) || inList(KOTLIN_KEYWORDS, f, true) || inList(JAVA_KEYWORDS, f, true)) {
            return { code: 'keyword', message: `features entry "${f}" is a keyword` };
        }
        if (S.reservedModuleNames.includes(f)) return { code: 'reserved', message: `features entry "${f}" is reserved` };
        const problem = identityProblem(`features entry "${f}"`, f);
        if (problem) return problem;
    }
    if (new Set(list).size !== list.length) return { code: 'duplicate', message: 'features must not contain duplicates' };
    return null;
}

// The appName rules validateGame enforces, for game_describe (outside the hashed contract)
function appNameRules() {
    return {
        pattern: PV.appNamePattern.source,
        flags: PV.appNamePattern.flags,
        maxLength: S.limits.appNameMax,
        mustNotStartWith: YAML_INDICATORS.split(''),
        mustNotContain: IDENTITY_TOKENS.slice(),
        trimmed: true
    };
}

module.exports = { validateGame, idProblem, hintFor, appNameRules };
