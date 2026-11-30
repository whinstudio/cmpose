'use strict';
const core = require('@cmpose/core');
const pkg = require('../package.json');

const DEFAULTS = Object.freeze({
    templateType: 'showcase',
    features: [],
    minSdk: String(core.limits.minSdkMin),
    iosVersion: core.limits.iosVersionMin,
    ci: false
});

function describe() {
    const contract = core.contractFacts();
    return {
        contractVersion: core.hashContract(contract),
        coreVersion: core.version,
        mcpVersion: pkg.version,
        template: { ...core.pins.cmp },
        // server/ of a blank project with the backend comes from this tag (backendTemplateRef overrides it)
        backendTemplate: { ...core.pins.backend },
        // Outside `contract`: contractVersion hashes the contract only
        defaults: { ...DEFAULTS, featuresConfig: { ...core.featuresConfig.DEFAULTS } },
        // The appName pattern the validator enforces (also outside `contract`: the regexes there have no flags)
        appNameRules: {
            pattern: core.ProjectValidator.appNamePattern.source,
            flags: core.ProjectValidator.appNamePattern.flags,
            maxLength: contract.maxLengths.appName,
            trimmed: true
        },
        contract
    };
}

module.exports = { describe, DEFAULTS };
