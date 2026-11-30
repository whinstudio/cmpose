'use strict';
const PV = require('./ProjectValidator');
const LIMITS = require('./limits');
const { configureValidator } = require('./contract');
const { parseGenerateBody } = require('./requestParser');
const { normalizeFeaturesConfig } = require('./featuresConfig');
const { serverPackageOf } = require('./serverFromBackend');
const { fieldError } = require('./fieldError');

// What to send instead, by field (the limits are the configured ones)
function hintFor(field, limits) {
    if (field.startsWith('featuresConfig.')) {
        if (field === 'featuresConfig.networkBaseUrl') return 'An http(s) URL such as https://api.example.com, or leave it out.';
        if (field === 'featuresConfig.detektYamlContent') return 'A detekt YAML config as one string, or leave it out.';
        return 'Use true or false.';
    }
    const hints = {
        input: 'Send the arguments as one JSON object.',
        projectName: `Letters only (a-z, A-Z), no spaces, up to ${PV.MAX_LENGTH_PROJECT_NAME} characters, e.g. MyApp.`,
        appName: `1-${PV.MAX_LENGTH_APP_NAME} characters: letters, digits, spaces and . _ ' -, e.g. My App.`,
        packageName: `Lowercase reverse-domain with at least 3 segments, up to ${PV.MAX_LENGTH_PACKAGE_NAME} characters, ` +
            'e.g. com.example.myapp; no Java or Kotlin keyword as a segment.',
        features: `Up to ${limits.maxModules} distinct module names, each a lowercase letter then lowercase letters or digits ` +
            `(up to ${PV.MAX_LENGTH_MODULE_NAME}), not a keyword or one of: ${PV.RESERVED_MODULE_NAMES.join(', ')}.`,
        featuresConfig: 'An object of the featuresConfig flags (true or false), blank only.',
        templateType: 'Use showcase or blank.',
        ci: 'Use true or false.',
        minSdk: `A whole number from ${limits.minSdkMin} to ${limits.minSdkMax}, e.g. "${limits.minSdkMin}".`,
        iosVersion: `A version from ${limits.iosVersionMin} to ${limits.iosVersionMax}, e.g. "${limits.iosVersionMin}".`
    };
    return hints[field] || null;
}

// compile/target SDK come from the template (AppConfig.kt); a minSdk above its targetSdk cannot build
function minSdkAboveTarget(minSdk, targetSdk) {
    if (targetSdk && Number(minSdk) > Number(targetSdk)) {
        return `Min SDK cannot be higher than the template's target SDK (${targetSdk})`;
    }
    return null;
}

// The first rule a value breaks, as [code, message], or null. Each list keeps the wizard's order.
function firstBroken(rules) {
    const broken = rules.find(([ok]) => !ok());
    return broken ? [broken[1], broken[2]] : null;
}

// The hosted generator's and the local MCP's one check: body shape first, then the rules in
// the order the wizard shows them. templateTargetSdk: skip when no template is at hand yet.
// Every field is checked: a failure lists one fieldError per broken field in errors (the first rule each breaks)
// and keeps the hosted generator's error string (the first of them).
function validate(input, { limits = LIMITS, templateTargetSdk = null } = {}) {
    configureValidator(limits);
    const errors = [];
    const add = (field, code, message) => errors.push(fieldError(field, code, message, hintFor(field, limits)));
    const check = (field, rules) => {
        const broken = firstBroken(rules);
        if (broken) add(field, ...broken);
        return !broken;
    };
    const parsed = parseGenerateBody(input);
    if (!parsed.ok) {
        for (const p of parsed.problems) add(p.field, p.code, p.error);
        if (!parsed.value) return { ok: false, error: errors[0].message, errors };
    }
    const { features, templateType, featuresConfig, ci, minSdk, iosVersion } = parsed.value;
    const trimmed = (v) => (typeof v === 'string' ? v.trim() : undefined);
    const projectName = trimmed(parsed.value.projectName);
    const appName = trimmed(parsed.value.appName);
    const packageName = trimmed(parsed.value.packageName);

    if (projectName !== undefined) {
        check('projectName', [
            [() => PV.validateMaxLength(projectName, PV.MAX_LENGTH_PROJECT_NAME), 'too_long', PV.messages.projectNameTooLong],
            [() => PV.validateNoSpaces(projectName), 'has_spaces', PV.messages.projectNameSpaces],
            [() => PV.validateProjectName(projectName), 'invalid_format', PV.messages.projectNameInvalid]
        ]);
    }
    const packageOk = packageName !== undefined && check('packageName', [
        [() => PV.validateMaxLength(packageName, PV.MAX_LENGTH_PACKAGE_NAME), 'too_long', PV.messages.packageNameTooLong],
        [() => PV.validateNoSpaces(packageName), 'has_spaces', PV.messages.packageNameSpaces],
        [() => PV.validatePackageName(packageName), 'invalid_format', PV.messages.packageNameInvalid]
    ]);
    if (appName !== undefined) check('appName', [[() => PV.validateAppName(appName), 'invalid_format', PV.messages.appNameInvalid]]);

    if (features !== undefined) {
        // Showcase's own modules (home, onboarding) are locked: only custom modules count
        const customFeatures = features.filter((f) => templateType !== 'showcase' || (f !== 'home' && f !== 'onboarding'));
        check('features', [
            [() => PV.validateModuleCount(customFeatures.length), 'too_many', PV.messages.maxModulesReached],
            [() => new Set(customFeatures).size === customFeatures.length, 'duplicate', PV.messages.moduleNameDuplicate],
            ...features.flatMap((moduleName) => [
                [() => PV.validateMaxLength(moduleName, PV.MAX_LENGTH_MODULE_NAME), 'too_long', PV.messages.moduleNameTooLong],
                [() => PV.validateModuleName(moduleName), 'invalid_format', PV.messages.moduleNameInvalid]
            ])
        ]);
    }

    if (minSdk !== undefined) {
        // The template's target SDK right after the range check (the hosted generator's order)
        const sdkError = minSdkAboveTarget(minSdk, templateTargetSdk);
        check('minSdk', [
            // Not a number at all is a format problem; a number outside the limits a range one (same message)
            [() => /^\d+$/.test(minSdk), 'invalid_format', PV.messages.minSdkInvalid],
            [() => PV.validateMinSdk(minSdk), 'out_of_range', PV.messages.minSdkInvalid],
            [() => !sdkError, 'out_of_range', sdkError]
        ]);
    }
    if (iosVersion !== undefined) {
        check('iosVersion', [
            [() => PV.patterns.iosVersionFormat.test(iosVersion), 'invalid_format', PV.messages.iosVersionInvalid],
            [() => PV.validateIosVersion(iosVersion), 'out_of_range', PV.messages.iosVersionInvalid]
        ]);
    }

    // Blank's featuresConfig gets the defaults and the dependency rules; showcase ignores it
    let normalizedFeaturesConfig = featuresConfig;
    if (templateType === 'blank' && !errors.some((e) => e.field === 'featuresConfig')) {
        const normalized = normalizeFeaturesConfig(featuresConfig);
        if (!normalized.ok) {
            for (const p of normalized.problems) add(p.field, p.code, p.error);
        } else {
            normalizedFeaturesConfig = normalized.value;
            // The base URL is checked only where it is written (blank, network on, URL given)
            if (normalizedFeaturesConfig.network === true && normalizedFeaturesConfig.networkBaseUrl &&
                !PV.validateUrl(normalizedFeaturesConfig.networkBaseUrl)) {
                add('featuresConfig.networkBaseUrl', 'invalid_format', PV.messages.urlInvalid);
            }
            // The backend's server package is the app's plus .server (server/ from the backend template)
            if (normalizedFeaturesConfig.backend === true && packageOk) {
                const serverPackage = serverPackageOf(packageName);
                if (!PV.validatePackageName(serverPackage) || !PV.validateMaxLength(serverPackage, PV.MAX_LENGTH_PACKAGE_NAME)) {
                    add('packageName', 'too_long', `packageName is too long for the server package (${serverPackage})`);
                }
            }
        }
    }

    if (errors.length) return { ok: false, error: errors[0].message, errors };
    return {
        ok: true,
        value: {
            projectName, appName, packageName, templateType,
            features,
            featuresConfig: normalizedFeaturesConfig,
            ci, minSdk, iosVersion
        }
    };
}

module.exports = { validate, minSdkAboveTarget };
