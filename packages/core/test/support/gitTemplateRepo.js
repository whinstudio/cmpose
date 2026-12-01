'use strict';
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { execFileSync } = require('child_process');
const { seedTemplate } = require('./seedTemplate');

// A local git repository holding the seed template at `tag`; clone it by its directory path.
// Also returns helpers to change the remote: `git(...args)`, `commitChange(files, { links })` (files: { path: content },
// links: { path: target }) that commits on the checked-out branch and returns the new commit id.
async function makeGitTemplateRepo(tag = 'template-test') {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cmpose-repo-'));
    await seedTemplate(dir);
    for (const marker of ['.template-commit', '.template-ref']) await fs.remove(path.join(dir, marker));
    // No background gc/maintenance: a detached git process could still be writing while a test clones or removes the repo
    const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
        '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    // The remote serves any commit asked for by id, reachable or not
    git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    git('config', 'uploadpack.allowReachableSHA1InWant', 'true');
    git('add', '-A');
    git('commit', '-q', '-m', 'seed');
    git('tag', tag);
    const commit = async (files = {}, { links = {} } = {}) => {
        for (const [file, content] of Object.entries(files)) await fs.outputFile(path.join(dir, file), content);
        for (const [file, target] of Object.entries(links)) {
            await fs.ensureDir(path.dirname(path.join(dir, file)));
            await fs.symlink(target, path.join(dir, file));
        }
        git('add', '-A');
        git('commit', '-q', '-m', 'change');
        return git('rev-parse', 'HEAD');
    };
    return { url: dir, commit: git('rev-parse', 'HEAD'), git, commitChange: commit, cleanup: () => fs.remove(dir) };
}

module.exports = { makeGitTemplateRepo };
