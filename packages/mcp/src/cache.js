'use strict';
const core = require('@cmpose/core');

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

// cache_clear: deletes the cached templates of one kind (every ref of its repo) or of every kind, and only inside
// <cacheDir>/templates (templateCache.clear refuses anything that resolves elsewhere)
async function runCacheClear({ kind } = {}, { cacheDir } = {}) {
    const dir = resolveCacheDir(cacheDir);
    const { removed, refused } = kind === undefined
        ? await core.templateCache.clear({ cacheDir: dir })
        : await core.templateCache.clear({ cacheDir: dir, repo: core.pins[kind].repo });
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
