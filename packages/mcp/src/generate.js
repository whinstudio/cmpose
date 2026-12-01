'use strict';
const path = require('path');
const fs = require('fs-extra');
const core = require('@cmpose/core');
const { newWorkDir } = require('./workDirs');
const { DEFAULTS } = require('./describe');
const { resolveBackendTemplate, copyBackendTemplate, pendingProblem, localTemplateProblem } = require('./backendTemplate');
const { expandHome } = require('./paths');
const { stepper } = require('./progress');
const { fail, invalid, invalidField, valid, targetRefusal, outputDirProblem, refProblem, settingProblem } = require('./results');

const NEXT_STEPS = [
    'Open the project folder in Android Studio (it writes local.properties with your Android SDK path).',
    'Run the Android app from Android Studio; for iOS open iosApp/iosApp.xcodeproj in Xcode.',
    'Read README.md for the modules, requirements and release checklist.'
];

async function targetProblem(target) {
    const stat = await fs.stat(target).catch(() => null);
    if (!stat) return null;
    if (!stat.isDirectory()) return `${target} already exists and is a file`;
    if ((await fs.readdir(target)).length > 0) return `${target} already exists and is not empty`;
    return null;
}

// Non-recursive: fails (ENOTEMPTY) if anything appeared at the target since it was checked.
async function removeEmptyDir(dir) {
    await fs.promises.rmdir(dir).catch((err) => { if (err.code !== 'ENOENT') throw err; });
}

// A typo in a flag would otherwise just leave the feature out and still report success
function unknownFeaturesConfigKeys(featuresConfig) {
    if (!featuresConfig || typeof featuresConfig !== 'object' || Array.isArray(featuresConfig)) return [];
    return Object.keys(featuresConfig).filter((k) => !core.SCHEMA.featuresConfigKeys.includes(k));
}

// Agents often send numbers; the core takes the hosted generator's strings
function coerceVersions(options) {
    const out = { ...options };
    if (typeof out.minSdk === 'number') out.minSdk = String(out.minSdk);
    if (typeof out.iosVersion === 'number') {
        out.iosVersion = Number.isInteger(out.iosVersion) ? `${out.iosVersion}.0` : String(out.iosVersion);
    }
    return out;
}

const BACKEND_REF_IGNORED = 'backendTemplateRef ignored: featuresConfig.backend is off';
const LOCAL_BACKEND_WARNING = 'server/ was generated from a local backend template checkout (CMPOSE_BACKEND_TEMPLATE_DIR), not a released tag.';
const localBackendWarning = (ref) => (ref === undefined ? LOCAL_BACKEND_WARNING
    : `${LOCAL_BACKEND_WARNING.slice(0, -1)}; backendTemplateRef ${ref} was ignored.`);
const TEMPLATE_REF_HINT = `A released template tag such as the pinned ${core.pins.cmp.ref} (cmp_describe template.ref), or leave it out.`;
const BACKEND_REF_HINT = `A released backend template tag such as the pinned ${core.pins.backend.ref} (cmp_describe backendTemplate.ref), ` +
    'or leave it out.';

// The warnings for given refs that are not the pinned tags; backendTemplateRef counts only when the backend template
// comes from the cache (not with the backend off or a local checkout)
const refWarnings = (templateRef, backendTemplateRef, backendFromCache) => [
    core.templateRefs.templateRefWarning(templateRef, 'templateRef', 'cmp'),
    backendFromCache ? core.templateRefs.templateRefWarning(backendTemplateRef, 'backendTemplateRef', 'backend') : null
].filter(Boolean);

// Blank with backend: server/ comes from the backend template
const usesBackendTemplate = ({ templateType, featuresConfig }) =>
    templateType === 'blank' && Boolean(featuresConfig) && typeof featuresConfig === 'object' && featuresConfig.backend === true;

const minSdkRefusal = (problem, targetSdk) => invalidField('minSdk', 'out_of_range', problem,
    `A minSdk from ${core.limits.minSdkMin} to the template's target SDK (${targetSdk}).`);

// Everything cmp_generate checks before it downloads or writes anything: the input (with the defaults), the refs, the
// local backend template setting and the project folder. Every problem is listed; the folder is checked once the rest
// is right. templateTargetSdk: a cached template's target SDK, when known. { ok: true, plan } or { ok: false, result }.
async function checkCmp(args, { backendTemplateDir = null, templateTargetSdk = null } = {}) {
    const { outputDir: givenOutputDir, templateRef, backendTemplateRef, ...rest } = args || {};
    const outputDir = expandHome(givenOutputDir);
    const options = coerceVersions(rest);
    const errors = [outputDirProblem(outputDir)];
    const unknown = unknownFeaturesConfigKeys(options.featuresConfig);
    if (unknown.length > 0) {
        errors.push(core.fieldError('featuresConfig', 'unknown_field',
            `Unknown featuresConfig key(s): ${unknown.join(', ')}. Valid keys: ${core.SCHEMA.featuresConfigKeys.join(', ')}.`,
            'Use only the keys cmp_describe lists under contract.featuresConfigKeys.'));
    }
    errors.push(refProblem(templateRef, 'templateRef', TEMPLATE_REF_HINT, 'cmp'));
    const checked = core.validate({ ...DEFAULTS, ...options }, { templateTargetSdk });
    if (!checked.ok) errors.push(...checked.errors);
    // From the input as given, so the backend's own problems come with the others
    const withBackend = usesBackendTemplate({ templateType: DEFAULTS.templateType, ...options });
    if (withBackend) {
        const backendRef = refProblem(backendTemplateRef, 'backendTemplateRef', BACKEND_REF_HINT, 'backend');
        errors.push(backendRef);
        if (backendTemplateDir) {
            errors.push(settingProblem(await localTemplateProblem(backendTemplateDir)));
        } else if (!backendRef) {
            const pending = pendingProblem(backendTemplateRef || core.pins.backend.ref, 'backendTemplateRef');
            if (pending) errors.push(core.fieldError('backendTemplateRef', 'not_released', pending, BACKEND_REF_HINT));
        }
    }
    const found = errors.filter(Boolean);
    if (found.length) return { ok: false, result: invalid(found) };
    const value = checked.value;
    const target = path.join(outputDir, value.projectName);
    const taken = targetRefusal(await targetProblem(target));
    if (taken) return { ok: false, result: taken };
    return {
        ok: true,
        plan: {
            value, options, outputDir, target, withBackend, templateRef, backendTemplateRef,
            template: { repo: core.pins.cmp.repo, ref: templateRef || core.pins.cmp.ref }
        }
    };
}

// cmp_validate: cmp_generate's checks without a download or a write. The template's own check (minSdk against its
// target SDK) runs only when that template is already in the cache; templateChecked says whether it did.
async function runValidate(args, { cacheDir, backendTemplateDir = null } = {}) {
    const dir = cacheDir || core.templateCache.defaultCacheDir();
    const givenRef = args && typeof args.templateRef === 'string' ? args.templateRef : undefined;
    const template = { repo: core.pins.cmp.repo, ref: givenRef || core.pins.cmp.ref };
    // A ref the cache refuses is reported by checkCmp; it is simply not cached here
    const cached = await core.templateCache.isCached({ ...template, cacheDir: dir }).catch(() => false);
    let templateTargetSdk = null;
    if (cached) {
        try {
            ({ targetSdk: templateTargetSdk } = await core.readTemplateVersions(core.templateCache.templateDir(dir, template.repo, template.ref)));
        } catch (err) {
            return invalid([core.fieldError('templateRef', 'template_unreadable',
                `The cached template ${template.repo}@${template.ref} cannot be read: ${err.message}`,
                'Run cache_clear with kind cmp, then call again: the template is downloaded afresh.')]);
        }
    }
    const checked = await checkCmp(args, { backendTemplateDir, templateTargetSdk });
    if (!checked.ok) return checked.result;
    const { value, target, withBackend, templateRef, backendTemplateRef } = checked.plan;
    let backendTemplate = null;
    if (withBackend) {
        backendTemplate = { repo: core.pins.backend.repo, ref: backendTemplateDir ? 'local' : (backendTemplateRef || core.pins.backend.ref) };
    }
    const warnings = refWarnings(templateRef, backendTemplateRef, withBackend && !backendTemplateDir);
    const result = {
        projectDir: target,
        template,
        ...(backendTemplate ? { backendTemplate } : {}),
        templateChecked: cached,
        settings: value,
        ...(warnings.length ? { warnings } : {})
    };
    const text = [
        `Valid: cmp_generate would write ${target} from ${template.repo}@${template.ref}.`,
        ...(cached ? [] : ['The template is not cached yet: its own checks (minSdk against its target SDK) run at generation.']),
        ...warnings.map((w) => `Warning: ${w}`)
    ].join('\n');
    return valid(text, result);
}

// backendTemplateDir: a local backend template checkout used instead of the cache (CMPOSE_BACKEND_TEMPLATE_DIR).
// cacheEnsure serves both templates (the tests inject one for the two repos).
// onProgress(message, step, total): total is this run's step count (the backend template, the CMP template, the generation).
// Validate → template cache → generate in a hidden sibling → rename into place.
// Never overwrites anything and never leaves half a project behind.
async function runGenerate(args, {
    cacheDir, remoteUrl, onProgress = () => { }, generatorVersion = null,
    backendTemplateDir = null, cacheEnsure = core.templateCache.ensure
} = {}) {
    const checked = await checkCmp(args, { backendTemplateDir });
    if (!checked.ok) return checked.result;
    const { value, options, outputDir, target, withBackend, templateRef, backendTemplateRef } = checked.plan;
    const progress = stepper(onProgress, withBackend ? 3 : 2);

    const template = { ...checked.plan.template, cacheDir };
    let cache;
    let backend = null;
    try {
        // Before the CMP template: a bad checkout fails before anything is downloaded or written.
        // remoteUrl names the CMP template's remote, so the backend template keeps its own.
        if (withBackend) {
            backend = await resolveBackendTemplate({
                templateRef: backendTemplateRef, templateDir: backendTemplateDir, cacheDir, cacheEnsure, onProgress: progress,
                refField: 'backendTemplateRef', label: 'server template'
            });
        }
        const cached = await core.templateCache.isCached({ ...template, remoteUrl });
        progress(cached ? 'Preparing the template' : 'Downloading the template (first run only)');
        cache = await cacheEnsure({ ...template, remoteUrl });
    } catch (err) {
        if (err instanceof core.TemplateFetchError || err instanceof TypeError) return fail(err.message);
        throw err;
    }
    const versions = await core.readTemplateVersions(cache.dir);
    const sdkError = core.minSdkAboveTarget(value.minSdk, versions.targetSdk);
    if (sdkError) return minSdkRefusal(sdkError, versions.targetSdk);

    await fs.ensureDir(outputDir);
    const work = await newWorkDir(outputDir);
    // The backend template's raw copy, beside the work dir; core places it as server/
    const serverRaw = `${work}-server`;
    try {
        progress('Generating the project');
        let backendWarnings = [];
        if (backend) backendWarnings = await copyBackendTemplate(backend, serverRaw);
        await fs.copy(cache.dir, work);
        const summary = await core.generateCmpProject(value, {
            projectDir: work, generatorVersion,
            ...(backend ? { backendTemplate: { dir: serverRaw, repo: backend.repo, ref: backend.ref, commit: backend.commit } } : {})
        });
        const late = await targetProblem(target);
        if (late) throw new Error(late);
        await removeEmptyDir(target); // never recursive: a concurrent run's project stays intact
        await fs.rename(work, target);
        const warnings = [...refWarnings(templateRef, backendTemplateRef, Boolean(backend) && !backend.local), ...summary.warnings];
        if (value.templateType === 'showcase' && options.featuresConfig !== undefined) {
            warnings.push('featuresConfig is ignored for showcase (it applies to blank only); the showcase template has its own fixed feature set');
        }
        if (!withBackend && backendTemplateRef !== undefined) warnings.push(BACKEND_REF_IGNORED);
        if (backend && backend.local) warnings.push(localBackendWarning(backendTemplateRef), ...backendWarnings);
        const result = {
            projectDir: target,
            template: { repo: core.pins.cmp.repo, ref: cache.ref, commit: cache.commit },
            templateType: summary.templateType,
            features: summary.features,
            featuresConfig: value.templateType === 'blank' ? value.featuresConfig : null,
            ...(backend ? { backendTemplate: { repo: backend.repo, ref: backend.ref, commit: backend.commit } } : {}),
            modules: summary.modules,
            deepLinkScheme: summary.deepLinkScheme,
            recordPath: path.join(target, core.generationRecord.RECORD_PATH),
            warnings,
            nextSteps: NEXT_STEPS
        };
        const text = [
            `Generated ${value.projectName} at ${target}`,
            `Template: ${result.template.repo}@${result.template.ref} (${String(cache.commit).slice(0, 7)})`,
            ...(backend ? [`Server template: ${backend.repo}@${backend.ref}${backend.commit ? ` (${String(backend.commit).slice(0, 7)})` : ''}`] : []),
            ...generatedFacts(result),
            ...warnings.map((w) => `Warning: ${w}`),
            'Next steps:', ...NEXT_STEPS.map((s) => `- ${s}`)
        ].join('\n');
        return { content: [{ type: 'text', text }], structuredContent: result };
    } catch (err) {
        await fs.remove(work).catch(() => { });
        return fail(`Generation failed: ${err.message}`);
    } finally {
        await fs.remove(serverRaw).catch(() => { });
    }
}

// The result lines every generate tool shares: modules, deep link scheme, record
function generatedFacts({ modules, deepLinkScheme, recordPath }) {
    return [
        `Modules: ${modules.length ? modules.join(', ') : 'none'}`,
        ...(deepLinkScheme ? [`Deep link scheme: ${deepLinkScheme}://`] : []),
        `Record: ${recordPath}`
    ];
}

module.exports = { runGenerate, runValidate, removeEmptyDir, targetProblem, generatedFacts, NEXT_STEPS };
