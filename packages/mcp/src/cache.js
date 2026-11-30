'use strict';
const core = require('@cmpose/core');
const { invalid } = require('./results');

// The template kinds and the pin each serves (cmp_generate, game_generate, backend_generate)
const KINDS = Object.freeze(['cmp', 'game', 'backend']);

const resolveCacheDir = (cacheDir) => cacheDir || core.templateCache.defaultCacheDir();

// The *_describe tools' cache facts: the cache dir and, for each kind's pinned template, whether it is cached and where
async function cacheState(cacheDir, kinds) {
    const dir = resolveCacheDir(cacheDir);
    const templates = [];
    for (const kind of kinds) {
        const { repo, ref } = core.pins[kind];
        templates.push({
            kind, repo, ref,
            cached: await core.templateCache.isCached({ repo, ref, cacheDir: dir }),
            path: core.templateCache.templateDir(dir, repo, ref)
        });
    }
    return { dir, templates };
}

const CACHE_DIR_HINT = 'Set CMPOSE_CACHE_DIR (or XDG_CACHE_HOME) in the MCP server\'s environment to an absolute path, or unset it.';

// cache_clear: deletes the cached templates of one kind (every ref of its pinned repo) or of the three kinds, never any
// other entry of <cacheDir>/templates (templateCache.clear also refuses anything that resolves outside it). A relative
// cache dir (CMPOSE_CACHE_DIR=.) is refused: it would point into whatever folder the server runs in.
async function runCacheClear({ kind } = {}, { cacheDir } = {}) {
    const dir = resolveCacheDir(cacheDir);
    const repos = (kind === undefined ? KINDS : [kind]).map((k) => core.pins[k].repo);
    let cleared;
    try {
        cleared = await core.templateCache.clear({ cacheDir: dir, repos });
    } catch (err) {
        if (!(err instanceof TypeError)) throw err;
        return invalid([core.fieldError('CMPOSE_CACHE_DIR', 'invalid_setting', err.message, CACHE_DIR_HINT)]);
    }
    const { removed, refused } = cleared;
    const result = { dir, kind: kind || 'all', removed, refused };
    const text = [
        removed.length ? `Removed ${removed.length} cached template folder(s) from ${dir}:` : `Nothing cached to remove in ${dir}.`,
        ...removed.map((p) => `- ${p}`),
        ...(refused.length ? ['Refused (resolves outside the cache, left as is):', ...refused.map((p) => `- ${p}`)] : []),
        ...(removed.length ? ['The next generate call (or game_describe) downloads the pinned template again.'] : [])
    ].join('\n');
    return { content: [{ type: 'text', text }], structuredContent: result };
}

module.exports = { KINDS, cacheState, runCacheClear };
