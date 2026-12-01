'use strict';
// prepublishOnly: refuses to publish while a template pin is still a placeholder (…PENDING), or while a pin's tag does
// not name the pinned commit on the template repo
const childProcess = require('child_process');

const LS_REMOTE_TIMEOUT_MS = 60 * 1000;
const isPending = (pin) => /PENDING/.test(pin.ref);

function pendingPins(pins) {
    return Object.entries(pins).filter(([, pin]) => isPending(pin)).map(([name, pin]) => `${name}: ${pin.ref}`);
}

// git ls-remote for the tag and its peeled form; an empty credential.helper and GIT_TERMINAL_PROMPT=0 keep git from
// asking for credentials (public repos)
function gitLsRemote(repo, ref) {
    const tag = `refs/tags/${ref}`;
    const args = ['-c', 'credential.helper=', 'ls-remote', `https://github.com/${repo}.git`, tag, `${tag}^{}`];
    return new Promise((resolve, reject) => {
        childProcess.execFile('git', args, {
            encoding: 'utf8',
            env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
            timeout: LS_REMOTE_TIMEOUT_MS
        }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    });
}

// The commit refs/tags/<ref> names in ls-remote output (for an annotated tag, the commit it peels to); null if absent
function tagCommit(output, ref) {
    const tag = `refs/tags/${ref}`;
    const names = new Map(String(output).split('\n').filter(Boolean).map((line) => line.trim().split('\t').reverse()));
    return names.get(`${tag}^{}`) || names.get(tag) || null;
}

// One message per released pin whose commit is not a full commit id, or whose tag is missing on the remote or names
// another commit. PENDING pins are reported by pendingPins.
async function pinProblems(pins, { lsRemote = gitLsRemote } = {}) {
    const problems = [];
    for (const [name, pin] of Object.entries(pins)) {
        if (isPending(pin)) continue;
        if (typeof pin.commit !== 'string' || !/^[0-9a-f]{40}$/.test(pin.commit)) {
            problems.push(`${name}: commit must be a full 40-character lowercase hex commit id`);
            continue;
        }
        let output;
        try {
            output = await lsRemote(pin.repo, pin.ref);
        } catch (e) {
            problems.push(`${name}: could not read tag ${pin.ref} of ${pin.repo}: ${String(e.message).trim()}`);
            continue;
        }
        const commit = tagCommit(output, pin.ref);
        if (!commit) problems.push(`${name}: tag ${pin.ref} not found on ${pin.repo}`);
        else if (commit !== pin.commit) problems.push(`${name}: ${pin.ref} is ${commit} on ${pin.repo}, pinned ${pin.commit}`);
    }
    return problems;
}

async function main() {
    const pins = require('../src/pins');
    const problems = [
        ...pendingPins(pins).map((p) => `placeholder template pin in src/pins.js: ${p}`),
        ...await pinProblems(pins)
    ];
    if (problems.length) {
        process.stderr.write(`refusing to publish:\n${problems.map((p) => `  ${p}\n`).join('')}`);
        process.exit(1);
    }
}

if (require.main === module) {
    main().catch((e) => {
        process.stderr.write(`refusing to publish: pin check failed: ${e.message}\n`);
        process.exit(1);
    });
}

module.exports = { pendingPins, pinProblems };
