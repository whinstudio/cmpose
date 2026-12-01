'use strict';
const path = require('path');
const fs = require('fs-extra');
const core = require('@cmpose/core');
const { newWorkDir } = require('./workDirs');
const { removeEmptyDir, targetProblem, generatedFacts } = require('./generate');
const { expandHome } = require('./paths');
const { stepper } = require('./progress');
const { cacheState } = require('./cache');
const { fail, invalid, invalidField, valid, targetRefusal, outputDirProblem, refProblem } = require('./results');

const NEXT_STEPS_GAME = [
    'Open the folder in Unity Hub with editor 6000.3.25f1 (Android and iOS Build Support modules).',
    'Press Play in the Boot scene, or build with File > Build Profiles.',
    'Read README.md for signing, IDs and the release checklist.'
];
const TEMPLATE_REF_HINT = `A released game template tag such as the pinned ${core.pins.game.ref} (game_describe template.ref), or leave it out.`;
const refWarnings = (templateRef) => [core.templateRefs.templateRefWarning(templateRef, 'templateRef', 'game')].filter(Boolean);

// Everything game_generate checks before it downloads or writes anything; every problem is listed, the project folder
// is checked once the rest is right. { ok: true, plan } or { ok: false, result }.
async function checkGame(args) {
    const { outputDir: givenOutputDir, templateRef, ...rest } = args || {};
    const outputDir = expandHome(givenOutputDir);
    const checked = core.game.validateGame(rest);
    const errors = [outputDirProblem(outputDir), refProblem(templateRef, 'templateRef', TEMPLATE_REF_HINT, 'game'), ...(checked.ok ? [] : checked.errors)]
        .filter(Boolean);
    if (errors.length) return { ok: false, result: invalid(errors) };
    const target = path.join(outputDir, checked.value.projectName);
    const taken = targetRefusal(await targetProblem(target));
    if (taken) return { ok: false, result: taken };
    return {
        ok: true,
        plan: { value: checked.value, outputDir, target, templateRef, template: { repo: core.pins.game.repo, ref: templateRef || core.pins.game.ref } }
    };
}

// The theme against a template's families (themes.json); a refusal, or null. A broken themes.json is left to
// generateGame, which reports it as the generation failure it is.
async function themeRefusal(templateDir, theme) {
    let themes;
    try {
        themes = await core.game.readThemes(templateDir);
    } catch (err) {
        if (err instanceof core.game.ThemesFileError) return null;
        throw err;
    }
    const checked = core.game.validateTheme(theme, themes);
    return checked.ok ? null : invalidField(checked.field, checked.code, checked.error, core.game.hintFor(checked.field));
}

// game_validate: game_generate's checks without a download or a write. The theme is checked against the template's
// families only when that template is already in the cache (game_describe puts it there); templateChecked says so.
async function runGameValidate(args, { cacheDir } = {}) {
    const checked = await checkGame(args);
    if (!checked.ok) return checked.result;
    const { value, target, template, templateRef } = checked.plan;
    const dir = cacheDir || core.templateCache.defaultCacheDir();
    const cached = await core.templateCache.isCached({ ...template, cacheDir: dir });
    if (cached) {
        const refusal = await themeRefusal(core.templateCache.templateDir(dir, template.repo, template.ref), value.theme);
        if (refusal) return refusal;
    }
    const warnings = refWarnings(templateRef);
    const text = [
        `Valid: game_generate would write ${target} from ${template.repo}@${template.ref}.`,
        ...(cached ? [] : ['The template is not cached yet: the theme is checked against its families at generation (game_describe caches it).']),
        ...warnings.map((w) => `Warning: ${w}`)
    ].join('\n');
    return valid(text, { projectDir: target, template, templateChecked: cached, settings: value, ...(warnings.length ? { warnings } : {}) });
}

// Validate → template cache → generate in a hidden sibling → rename into place.
// Never overwrites anything and never leaves half a project behind.
// onProgress(message, step, total): the template, then the generation.
async function runGameGenerate(args, { cacheDir, remoteUrl, onProgress = () => { }, generatorVersion = null, now } = {}) {
    const checked = await checkGame(args);
    if (!checked.ok) return checked.result;
    const { value, outputDir, target, templateRef } = checked.plan;
    const progress = stepper(onProgress, 2);

    const template = { ...checked.plan.template, cacheDir };
    let cache;
    try {
        const cached = await core.templateCache.isCached({ ...template, remoteUrl });
        progress(cached ? 'Preparing the template' : 'Downloading the template (first run only)');
        cache = await core.templateCache.ensure({ ...template, remoteUrl });
    } catch (err) {
        if (err instanceof core.TemplateFetchError || err instanceof TypeError) return fail(err.message);
        throw err;
    }
    // Before anything is written: a family or font pair the template does not have
    const refusal = await themeRefusal(cache.dir, value.theme);
    if (refusal) return refusal;

    await fs.ensureDir(outputDir);
    const work = await newWorkDir(outputDir);
    try {
        progress('Generating the project');
        await fs.copy(cache.dir, work);
        const source = { repo: core.pins.game.repo, ref: cache.ref, commit: cache.commit };
        // Called through core.game at call time (never destructured): the tests replace it to fail mid-generation
        const summary = await core.game.generateGame(value, {
            projectDir: work, template: source, coreVersion: core.version, generatorVersion, ...(now ? { now } : {})
        });
        const late = await targetProblem(target);
        if (late) throw new Error(late);
        await removeEmptyDir(target); // never recursive: a concurrent run's project stays intact
        await fs.rename(work, target);
        const result = {
            projectDir: target,
            template: source,
            templateType: summary.templateType,
            render: summary.render,
            flags: summary.flags,
            features: summary.features,
            theme: summary.theme,
            modules: summary.modules,
            deepLinkScheme: summary.deepLinkScheme,
            recordPath: path.join(target, core.generationRecord.RECORD_PATH),
            warnings: [...refWarnings(templateRef), ...summary.warnings],
            nextSteps: NEXT_STEPS_GAME
        };
        const text = [
            `Generated ${value.projectName} at ${target}`,
            `Template: ${source.repo}@${source.ref} (${String(source.commit).slice(0, 7)})`,
            ...(result.theme ? [`Theme: ${result.theme.family} (${result.theme.fontPair})`] : []),
            ...generatedFacts(result),
            ...result.warnings.map((w) => `Warning: ${w}`),
            'Next steps:', ...NEXT_STEPS_GAME.map((s) => `- ${s}`)
        ].join('\n');
        return { content: [{ type: 'text', text }], structuredContent: result };
    } catch (err) {
        await fs.remove(work).catch(() => { });
        return fail(`Generation failed: ${err.message}`);
    }
}

// game_describe with the pinned template's theme families (fetched into the cache on first use).
// A template that cannot be fetched or read still describes the generator: no families, and why.
async function runGameDescribe({ cacheDir, remoteUrl } = {}) {
    let themes = null;
    let unavailable = null;
    try {
        const cache = await core.templateCache.ensure({ repo: core.pins.game.repo, ref: core.pins.game.ref, cacheDir, remoteUrl });
        themes = await core.game.readThemes(cache.dir);
    } catch (err) {
        if (!(err instanceof core.TemplateFetchError || err instanceof TypeError || err instanceof core.game.ThemesFileError)) throw err;
        unavailable = `Theme families unavailable: ${err.message}`;
    }
    const facts = core.game.describeGame({ themes });
    if (unavailable) facts.themes.unavailable = unavailable;
    facts.cache = await cacheState(cacheDir, ['game']);
    return { content: [{ type: 'text', text: JSON.stringify(facts, null, 2) }], structuredContent: facts };
}

module.exports = { runGameGenerate, runGameValidate, runGameDescribe, NEXT_STEPS_GAME };
