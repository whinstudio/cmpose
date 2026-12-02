'use strict';
const path = require('path');
const fs = require('fs-extra');
const { log } = require('../log');
const { COMMIT_FILE_NAME, REF_FILE_NAME } = require('../templateVersions');
const { applySharingOption, applySampleOption, removeResolverTools } = require('./options');
const { applyBackendIdentity } = require('./identity');
const { writeBackendRecord } = require('./record');
const { verifyBackendProject } = require('./verifier');
const { assertNoLinks } = require('../treeLinks');
const { restoreTemplateNames } = require('../templateNames');

// The template cache's own records, the template's gate and notes and its LICENSE (the template's, not the user's
// project's) never reach the project (tools/deploy-lint.sh stays)
// Added with the sample option: a template without it is older than this generator (an error, never tolerated)
const SAMPLE_PATHS_FILE = path.join('tools', 'sample-paths.txt');

// The public snapshot hides .github/dependabot.yml as .github/dependabot.yml.template; the project gets it back under its
// real name, which wins over a plain dependabot.yml (the other .template names are refused next to their plain name)
const DEPENDABOT_FILE = path.join('.github', 'dependabot.yml');
const DEPENDABOT_SNAPSHOT_FILE = path.join('.github', 'dependabot.yml.template');

const LEFTOVERS = ['.git', COMMIT_FILE_NAME, REF_FILE_NAME, 'LICENSE', path.join('tools', 'gate.sh'), path.join('tools', 'TEMPLATE.md')];

// The project's code modules: the packages under src/main/kotlin/<package>/, with feature/<name> one each
async function backendModules(projectDir, packageName) {
    const root = path.join(projectDir, 'src', 'main', 'kotlin', ...packageName.split('.'));
    const dirs = async (dir) => (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory()).map((e) => e.name).sort();
    const modules = [];
    for (const name of await dirs(root)) {
        if (name === 'feature') modules.push(...(await dirs(path.join(root, name))).map((f) => `feature/${f}`));
        else modules.push(name);
    }
    return modules;
}

// Turns a fresh backend template copy (projectDir) into the requested project, in place. value: validateBackend().value.
// templateRef and templateCommit default to the cache's markers. Throws when a step fails or the result fails verification.
async function generateBackend(value, { projectDir, templateRef = null, templateCommit = null, generatorVersion = null, now = new Date() }) {
    await assertNoLinks(projectDir, 'The template copy');
    const readMarker = (name) => fs.readFile(path.join(projectDir, name), 'utf8').then((v) => v.trim() || null, () => null);
    const ref = templateRef || (await readMarker(REF_FILE_NAME));
    const commit = templateCommit || (await readMarker(COMMIT_FILE_NAME));

    // 0. a template older than the sample option cannot be generated: say which one, before anything changes
    if (!(await fs.pathExists(path.join(projectDir, SAMPLE_PATHS_FILE)))) {
        throw new Error(`backend template ${ref || '(unknown ref)'} predates the sample option `
            + '(no tools/sample-paths.txt); use a newer backend template tag');
    }

    // 0b. the snapshot's .github/<name>.template files get their real names back
    if (await fs.pathExists(path.join(projectDir, DEPENDABOT_SNAPSHOT_FILE))) {
        await fs.move(path.join(projectDir, DEPENDABOT_SNAPSHOT_FILE), path.join(projectDir, DEPENDABOT_FILE), { overwrite: true });
    }
    await restoreTemplateNames(projectDir);

    // 1. options, sharing then sample (the template gate's order), before the package moves (tools/<option>-paths.txt
    // names the template's package dir); then the resolver's own tools go
    await applySharingOption(projectDir, value.sharing);
    log.info(`✅ Sharing ${value.sharing ? 'on' : 'off'}`);
    await applySampleOption(projectDir, value.sample);
    log.info(`✅ Sample ${value.sample ? 'on' : 'off'}`);
    await removeResolverTools(projectDir);

    // 2. identity
    await applyBackendIdentity(projectDir, value);
    log.info(`✅ Renamed to ${value.appName} (${value.packageName})`);

    // 3. leftovers, then the record
    for (const leftover of LEFTOVERS) await fs.remove(path.join(projectDir, leftover));
    const record = await writeBackendRecord(projectDir, value, { templateRef: ref, templateCommit: commit, generatorVersion, now });

    // 4. a broken project is never returned
    const problems = await verifyBackendProject(projectDir, value);
    if (problems.length) throw new Error(`backend verification failed: ${problems.join('; ')}`);
    return { sharing: value.sharing, sample: value.sample, record, modules: await backendModules(projectDir, value.packageName) };
}

module.exports = { generateBackend, backendModules };
