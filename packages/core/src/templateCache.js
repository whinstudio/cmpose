'use strict';
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs-extra');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { COMMIT_FILE_NAME, REF_FILE_NAME } = require('./templateVersions');
const { assertNoLinks } = require('./treeLinks');
const pins = require('./pins');

const run = promisify(execFile);
const CLONE_TIMEOUT_MS = 5 * 60 * 1000;
const STALE_TMP_MS = 60 * 60 * 1000;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REF_RE = /^[A-Za-z0-9_.-]+$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const COMMIT_LIKE_RE = /^[0-9a-fA-F]{40}$/;

class TemplateFetchError extends Error {
    constructor(message) {
        super(message);
        this.name = 'TemplateFetchError';
    }
}

function defaultCacheDir(env = process.env) {
    if (env.CMPOSE_CACHE_DIR) return env.CMPOSE_CACHE_DIR;
    return path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'cmpose');
}

async function readMarker(dir, name) {
    return fs.readFile(path.join(dir, name), 'utf8').then((v) => v.trim() || null, () => null);
}

const readCommit = (dir) => readMarker(dir, COMMIT_FILE_NAME);

// What the cache holds for a tag: 'absent' (no complete template: no commit record), 'ok' (the tag's template, at
// the expected commit when one is known) or 'mismatch' (a complete template that is not).
async function cacheState(dir, ref, expected) {
    const commit = await readCommit(dir);
    if (!commit) return { state: 'absent', commit: null };
    const servable = (await readMarker(dir, REF_FILE_NAME)) === `refs/tags/${ref}` && (!expected || commit === expected);
    return { state: servable ? 'ok' : 'mismatch', commit };
}

const cacheMismatch = (repo, ref) => new TemplateFetchError(
    `The cached template ${repo}@${ref} does not match the expected commit; clear the template cache (cache_clear) and try again.`
);

// The commit the template must be: the caller's, else the pin's when repo and ref are a pin fetched from its own
// remote (a remoteUrl override names another repository, whose commits the pin does not know). null: none known.
function expectedCommit({ repo, ref, commit, remoteUrl }) {
    if (commit !== undefined && commit !== null) {
        if (typeof commit !== 'string' || !SHA_RE.test(commit)) throw new TypeError(`invalid template commit: ${commit}`);
        return commit;
    }
    if (remoteUrl) return null;
    const pin = Object.values(pins).find((p) => p.repo === repo && p.ref === ref);
    return (pin && pin.commit) || null;
}

// Interrupted clones leave .tmp-* directories; drop the old ones
async function removeStaleTemps(parent) {
    const entries = await fs.readdir(parent).catch(() => []);
    for (const name of entries.filter((n) => n.startsWith('.tmp-'))) {
        const full = path.join(parent, name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && Date.now() - stat.mtimeMs > STALE_TMP_MS) await fs.remove(full).catch(() => { });
    }
}

function validateTarget(repo, ref) {
    if (!REPO_RE.test(repo || '') || repo.split('/').some((p) => p === '.' || p === '..')) throw new TypeError(`invalid template repo: ${repo}`);
    if (!REF_RE.test(ref || '') || ref.startsWith('.')) throw new TypeError(`invalid template ref: ${ref}`);
    // Only release tags are template refs; a commit id is not one
    if (COMMIT_LIKE_RE.test(ref)) throw new TypeError(`invalid template ref (a commit id, not a tag): ${ref}`);
}

const TEMPLATES_DIR = 'templates';
const repoDirName = (repo) => repo.replace('/', '__');

function templateDir(cacheDir, repo, ref) {
    return path.join(cacheDir, TEMPLATES_DIR, repoDirName(repo), ref);
}

const isInside = (root, p) => {
    const rel = path.relative(root, p);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

const validRepo = (repo) => typeof repo === 'string' && REPO_RE.test(repo) && !repo.split('/').some((p) => p === '.' || p === '..');

// Deletes the cached templates of the given repos (every ref of each): only <cacheDir>/templates/<owner>__<name> for
// those repos, never another entry of templates/ (another tool may share the folder). cacheDir must be absolute.
// <cacheDir>/templates must be a real directory, and an entry that resolves outside it (a symlink pointing elsewhere)
// is refused, not followed. Returns { removed, refused } (absolute paths). Throws TypeError on a bad cacheDir or repo.
async function clear({ cacheDir = defaultCacheDir(), repos } = {}) {
    if (typeof cacheDir !== 'string' || !path.isAbsolute(cacheDir)) throw new TypeError(`the cache dir must be an absolute path: ${cacheDir}`);
    if (!Array.isArray(repos) || repos.length === 0) throw new TypeError('clear needs the repos whose templates to delete');
    for (const repo of repos) if (!validRepo(repo)) throw new TypeError(`invalid template repo: ${repo}`);
    const root = path.join(cacheDir, TEMPLATES_DIR);
    const rootStat = await fs.lstat(root).catch(() => null);
    if (!rootStat) return { removed: [], refused: [] };
    if (!rootStat.isDirectory()) return { removed: [], refused: [root] };
    const realRoot = await fs.realpath(root);
    const removed = [];
    const refused = [];
    for (const name of [...new Set(repos.map(repoDirName))].sort()) {
        const entry = path.join(root, name);
        if (!isInside(root, entry) || !(await fs.lstat(entry).catch(() => null))) continue;
        const real = await fs.realpath(entry).catch(() => null);
        if (!real || !isInside(realRoot, real)) {
            refused.push(entry);
            continue;
        }
        await fs.remove(entry); // removes a symlink itself, never what it points to
        removed.push(entry);
    }
    return { removed, refused };
}

// True when ensure() will serve this tag from disk without asking the remote. commit (optional): the commit the
// template must be; remoteUrl: as for ensure (decides whether a pin's commit applies).
async function isCached({ repo, ref, cacheDir = defaultCacheDir(), commit, remoteUrl } = {}) {
    validateTarget(repo, ref);
    const expected = expectedCommit({ repo, ref, commit, remoteUrl });
    return (await cacheState(templateDir(cacheDir, repo, ref), ref, expected)).state === 'ok';
}

// An empty credential.helper: no credential manager can pop up a prompt (public repo)
function remoteGit(args) {
    return run('git', ['-c', 'credential.helper=', ...args], {
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        timeout: CLONE_TIMEOUT_MS
    });
}

// The commit refs/tags/<ref> names on the remote (for an annotated tag, the commit it peels to). Branches are never
// consulted, so a branch of the same name cannot stand in for the tag.
async function resolveRemoteRef(url, ref) {
    const tag = `refs/tags/${ref}`;
    const { stdout } = await remoteGit(['ls-remote', url, tag, `${tag}^{}`]);
    const names = new Map(stdout.split('\n').filter(Boolean).map((line) => line.split('\t').reverse()));
    const commit = names.get(`${tag}^{}`) || names.get(tag);
    if (!commit) throw new Error(`no tag named ${ref} on the remote`);
    return commit;
}

// Fetches exactly refs/tags/<ref> into an empty repository (never a branch) and checks it out; returns HEAD
async function download(url, ref, tmp) {
    await run('git', ['init', '--quiet', tmp]);
    await remoteGit(['-C', tmp, 'fetch', '--quiet', '--depth', '1', url, `refs/tags/${ref}`]);
    await run('git', ['-C', tmp, 'checkout', '--quiet', 'FETCH_HEAD']);
    const { stdout } = await run('git', ['-C', tmp, 'rev-parse', 'HEAD']);
    return stdout.trim();
}

// Creates a marker file; a file or link of that name already in the downloaded tree is an error, never written through
async function writeMarker(dir, name, value, ref) {
    try {
        await fs.writeFile(path.join(dir, name), value, { flag: 'wx' });
    } catch (err) {
        if (err.code === 'EEXIST') throw new Error(`the tag ${ref} already contains ${name}`);
        throw err;
    }
}

// Moves a finished download into place. An incomplete directory (no commit record) is replaced; a complete one
// that got there first is kept (a tag never replaces a complete download).
async function install(tmp, dir, parent) {
    if (await fs.pathExists(dir) && !(await readCommit(dir))) {
        const old = path.join(parent, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
        await fs.rename(dir, old).catch(() => { }); // a concurrent run may have moved it already
        await fs.remove(old).catch(() => { });
    }
    try {
        await fs.rename(tmp, dir);
    } catch (err) {
        if (!(await readCommit(dir))) throw err; // lost the race to a complete download: use it
        await fs.remove(tmp);
    }
}

// A release tag is downloaded once (shallow, no credentials), then served from disk. ref must be a tag name: a
// branch or a commit id is refused. commit (optional, 40-hex): the commit the tag must point to; for a pinned
// repo and tag on its own remote it defaults to the pin's. The download must be the commit the remote names for
// the tag (and the expected one), must hold no symbolic links, and lands in a temporary sibling renamed into
// place, so readers never see half a template. A cached template at another commit is not served.
async function ensure({ repo, ref, cacheDir = defaultCacheDir(), remoteUrl, commit } = {}) {
    validateTarget(repo, ref);
    const expected = expectedCommit({ repo, ref, commit, remoteUrl });

    const dir = templateDir(cacheDir, repo, ref);
    const parent = path.dirname(dir);
    const cached = await cacheState(dir, ref, expected);
    if (cached.state === 'ok') return { dir, ref, commit: cached.commit };
    if (cached.state === 'mismatch') throw cacheMismatch(repo, ref);

    const url = remoteUrl || `https://github.com/${repo}.git`;
    let tmp = null;
    let head = null;
    try {
        const tagCommit = await resolveRemoteRef(url, ref);
        if (expected && tagCommit !== expected) {
            throw new Error(`the tag ${ref} points to ${tagCommit}, not the expected commit ${expected}`);
        }

        await fs.ensureDir(parent);
        await removeStaleTemps(parent);
        tmp = path.join(parent, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
        head = await download(url, ref, tmp);
        await fs.remove(path.join(tmp, '.git'));
        if (head !== tagCommit) throw new Error(`the downloaded tag ${ref} is ${head}, not ${tagCommit} as the remote listed it`);
        await assertNoLinks(tmp, `the tag ${ref}`);
        await writeMarker(tmp, COMMIT_FILE_NAME, `${head}\n`, ref);
        await writeMarker(tmp, REF_FILE_NAME, `refs/tags/${ref}\n`, ref);
        await install(tmp, dir, parent);
        tmp = null;
    } catch (err) {
        if (tmp) await fs.remove(tmp).catch(() => { });
        const reason = err.code === 'ENOENT'
            ? 'git is not installed or not on PATH'
            : String(err.stderr || err.message).trim().split('\n').pop();
        throw new TemplateFetchError(
            `Could not download the template ${repo}@${ref}: ${reason}. Check that git is installed and the network is reachable.`
        );
    }
    // A concurrent run may have installed its download first: serve it only when it is the same commit
    const installed = await cacheState(dir, ref, head);
    if (installed.state !== 'ok') throw cacheMismatch(repo, ref);
    return { dir, ref, commit: installed.commit };
}

module.exports = { ensure, isCached, clear, templateDir, defaultCacheDir, TemplateFetchError };
