'use strict';
const path = require('path');
const fs = require('fs-extra');
const core = require('@cmpose/core');
const { newWorkDir } = require('./workDirs');
const { removeEmptyDir, targetProblem, generatedFacts } = require('./generate');
const { expandHome } = require('./paths');
const { stepper } = require('./progress');
const { fail, invalid, valid, targetRefusal, hiddenDirProblem, settingProblem } = require('./results');
const { resolveBackendTemplate, copyBackendTemplate, pendingProblem, localTemplateProblem } = require('./backendTemplate');

const NEXT_STEPS_BACKEND = [
    'Create .local-server/config.properties with firebaseProjectId=<your Firebase project id>, then run ./gradlew runLocal (port 18001).',
    // The add-a-feature convention itself, so the step is right whether the sample feature is there or not
    `${core.backend.describeBackend().conventions.newFeature} Then go through SECURITY-CHECKLIST.md.`,
    'Read deploy/README.md for the server contract, the first deployment and updates.'
];

// Everything backend_generate checks before it downloads or writes anything; every problem is listed, the project
// folder is checked once the rest is right. { ok: true, plan } or { ok: false, result }.
// templateDir: a local checkout (CMPOSE_BACKEND_TEMPLATE_DIR), checked like generation checks it; it makes any ref
// (even a PENDING pin) irrelevant.
async function checkBackend(args, { templateDir = null } = {}) {
    const input = args && typeof args === 'object' ? { ...args, outputDir: expandHome(args.outputDir) } : args;
    const checked = core.backend.validateBackend(input);
    const errors = checked.ok ? [] : [...checked.errors];
    if (input && typeof input === 'object' && !errors.some((e) => e.field === 'outputDir' || e.field === 'input')) {
        const hidden = hiddenDirProblem(input.outputDir);
        if (hidden) errors.push(hidden);
    }
    if (templateDir) {
        errors.push(settingProblem(await localTemplateProblem(templateDir)));
    } else if (!errors.some((e) => e.field === 'templateRef')) {
        const ref = (input && typeof input.templateRef === 'string' && input.templateRef) || core.pins.backend.ref;
        const pending = pendingProblem(ref, 'templateRef');
        if (pending) errors.push(core.fieldError('templateRef', 'not_released', pending, core.backend.HINTS.templateRef));
    }
    const found = errors.filter(Boolean);
    if (found.length) return { ok: false, result: invalid(found) };
    const value = checked.value;
    const target = path.join(value.outputDir, value.projectName);
    const taken = targetRefusal(await targetProblem(target));
    if (taken) return { ok: false, result: taken };
    return { ok: true, plan: { value, target } };
}

// The warning for a given ref that is not the pinned tag (none with a local checkout: the ref is ignored there)
const refWarnings = (templateRef, local) => (local ? []
    : [core.templateRefs.templateRefWarning(templateRef, 'templateRef', 'backend')].filter(Boolean));

// backend_validate: backend_generate's checks without a download or a write
async function runBackendValidate(args, { templateDir = null } = {}) {
    const checked = await checkBackend(args, { templateDir });
    if (!checked.ok) return checked.result;
    const { value, target } = checked.plan;
    const template = { repo: core.pins.backend.repo, ref: templateDir ? 'local' : (value.templateRef || core.pins.backend.ref) };
    const warnings = refWarnings(value.templateRef, Boolean(templateDir));
    return valid([`Valid: backend_generate would write ${target} from ${template.repo}@${template.ref}.`, ...warnings.map((w) => `Warning: ${w}`)].join('\n'),
        { projectDir: target, template, settings: value, ...(warnings.length ? { warnings } : {}) });
}

// Validate → template cache → generate in a hidden sibling → rename into place (the runGameGenerate flow).
// Never overwrites anything and never leaves half a project behind.
// onProgress(message, step, total): the template, then the generation.
async function runBackendGenerate(args, {
    cacheDir, remoteUrl, templateDir = null, cacheEnsure = core.templateCache.ensure,
    onProgress = () => { }, generatorVersion = null, now
} = {}) {
    const checked = await checkBackend(args, { templateDir });
    if (!checked.ok) return checked.result;
    const { value, target } = checked.plan;
    const progress = stepper(onProgress, 2);

    let cache;
    try {
        cache = await resolveBackendTemplate({ templateRef: value.templateRef, templateDir, cacheDir, remoteUrl, cacheEnsure, onProgress: progress });
    } catch (err) {
        if (err instanceof core.TemplateFetchError || err instanceof TypeError) return fail(err.message);
        throw err;
    }

    await fs.ensureDir(value.outputDir);
    const work = await newWorkDir(value.outputDir);
    try {
        progress('Generating the project');
        const localWarnings = await copyBackendTemplate(cache, work);
        // Called through core.backend at call time (never destructured): the tests replace it to fail mid-generation
        const { record, modules } = await core.backend.generateBackend(value, {
            projectDir: work, templateRef: cache.ref, templateCommit: cache.commit, generatorVersion, ...(now ? { now } : {})
        });
        const late = await targetProblem(target);
        if (late) throw new Error(late);
        await removeEmptyDir(target); // never recursive: a concurrent run's project stays intact
        await fs.rename(work, target);
        const localWarning = 'Generated from a local template checkout (CMPOSE_BACKEND_TEMPLATE_DIR), not a released tag'
            + (value.templateRef !== undefined ? `; templateRef ${value.templateRef} was ignored.` : '.');
        const warnings = cache.local ? [localWarning, ...localWarnings] : refWarnings(value.templateRef, false);
        const result = {
            projectDir: target, sharing: value.sharing, sample: value.sample, template: record.template, record,
            // A backend has no deep links: the key is there (null) so every generate result has the same shape
            modules, deepLinkScheme: null, recordPath: path.join(target, core.backend.RECORD_PATH),
            warnings, nextSteps: NEXT_STEPS_BACKEND
        };
        const text = [
            `Generated ${value.projectName} at ${target}`,
            `Template: ${record.template.repo}@${record.template.ref}${record.template.commit ? ` (${String(record.template.commit).slice(0, 7)})` : ''}`,
            `Sharing: ${value.sharing ? 'on' : 'off'}`,
            `Sample: ${value.sample ? 'on' : 'off'}`,
            ...generatedFacts(result),
            ...warnings.map((w) => `Warning: ${w}`),
            'Next steps:', ...NEXT_STEPS_BACKEND.map((s) => `- ${s}`)
        ].join('\n');
        return { content: [{ type: 'text', text }], structuredContent: result };
    } catch (err) {
        await fs.remove(work).catch(() => { });
        return fail(`Generation failed: ${err.message}`);
    }
}

module.exports = { runBackendGenerate, runBackendValidate, NEXT_STEPS_BACKEND };
