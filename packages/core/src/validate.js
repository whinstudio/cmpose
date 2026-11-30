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

// The hosted generator's and the local MCP's one check: body shape first, then the rules in
// the order the wizard shows them. templateTargetSdk: skip when no template is at hand yet.
// A failure keeps the hosted generator's error string and adds errors: [fieldError] (the first problem found).
function validate(input, { limits = LIMITS, templateTargetSdk = null } = {}) {
    configureValidator(limits);
    const fail = (field, code, error) => ({ ok: false, error, errors: [fieldError(field, code, error, hintFor(field, limits))] });
    const parsed = parseGenerateBody(input);
    if (!parsed.ok) return fail(parsed.field, parsed.code, parsed.error);
    const { features, templateType, featuresConfig, ci, minSdk, iosVersion } = parsed.value;
    const projectName = parsed.value.projectName.trim();
    const appName = parsed.value.appName.trim();
    const packageName = parsed.value.packageName.trim();

    if (!PV.validateMaxLength(projectName, PV.MAX_LENGTH_PROJECT_NAME)) return fail('projectName', 'too_long', PV.messages.projectNameTooLong);
    if (!PV.validateNoSpaces(projectName)) return fail('projectName', 'has_spaces', PV.messages.projectNameSpaces);
    if (!PV.validateProjectName(projectName)) return fail('projectName', 'invalid_format', PV.messages.projectNameInvalid);
    if (!PV.validateMaxLength(packageName, PV.MAX_LENGTH_PACKAGE_NAME)) return fail('packageName', 'too_long', PV.messages.packageNameTooLong);
    if (!PV.validateNoSpaces(packageName)) return fail('packageName', 'has_spaces', PV.messages.packageNameSpaces);
    if (!PV.validatePackageName(packageName)) return fail('packageName', 'invalid_format', PV.messages.packageNameInvalid);
    if (!PV.validateAppName(appName)) return fail('appName', 'invalid_format', PV.messages.appNameInvalid);

    // Showcase's own modules (home, onboarding) are locked: only custom modules count
    const customFeatures = (features || []).filter((f) =>
        templateType !== 'showcase' || (f !== 'home' && f !== 'onboarding'));
    if (!PV.validateModuleCount(customFeatures.length)) return fail('features', 'too_many', PV.messages.maxModulesReached);
    if (new Set(customFeatures).size !== customFeatures.length) return fail('features', 'duplicate', PV.messages.moduleNameDuplicate);
    for (const moduleName of features || []) {
        if (!PV.validateMaxLength(moduleName, PV.MAX_LENGTH_MODULE_NAME)) return fail('features', 'too_long', PV.messages.moduleNameTooLong);
        if (!PV.validateModuleName(moduleName)) return fail('features', 'invalid_format', PV.messages.moduleNameInvalid);
    }

    if (!PV.validateMinSdk(minSdk)) return fail('minSdk', 'out_of_range', PV.messages.minSdkInvalid);
    // Right after the minSdk range check, before the iOS check (the hosted generator's order)
    const sdkError = minSdkAboveTarget(minSdk, templateTargetSdk);
    if (sdkError) return fail('minSdk', 'out_of_range', sdkError);
    if (!PV.validateIosVersion(iosVersion)) return fail('iosVersion', 'out_of_range', PV.messages.iosVersionInvalid);

    // Blank's featuresConfig gets the defaults and the dependency rules; showcase ignores it
    let normalizedFeaturesConfig = featuresConfig;
    if (templateType === 'blank') {
        const normalized = normalizeFeaturesConfig(featuresConfig);
        if (!normalized.ok) return fail(normalized.field, normalized.code, normalized.error);
        normalizedFeaturesConfig = normalized.value;
        // The base URL is checked only where it is written (blank, network on, URL given)
        if (normalizedFeaturesConfig.network === true && normalizedFeaturesConfig.networkBaseUrl &&
            !PV.validateUrl(normalizedFeaturesConfig.networkBaseUrl)) {
            return fail('featuresConfig.networkBaseUrl', 'invalid_format', PV.messages.urlInvalid);
        }
        // The backend's server package is the app's plus .server (server/ from the backend template)
        if (normalizedFeaturesConfig.backend === true) {
            const serverPackage = serverPackageOf(packageName);
            if (!PV.validatePackageName(serverPackage) || !PV.validateMaxLength(serverPackage, PV.MAX_LENGTH_PACKAGE_NAME)) {
                return fail('packageName', 'too_long', `packageName is too long for the server package (${serverPackage})`);
            }
        }
    }

    return {
        ok: true,
        value: {
            projectName, appName, packageName, templateType,
            features: features || [],
            featuresConfig: normalizedFeaturesConfig,
            ci, minSdk, iosVersion
        }
    };
}

module.exports = { validate, minSdkAboveTarget };
