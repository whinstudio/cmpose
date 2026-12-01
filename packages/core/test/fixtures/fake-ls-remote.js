'use strict';
// Preloaded (node --require) by prepublishPins.test.js: answers the pin check's git ls-remote from src/pins.js so the
// script runs without network access. CMPOSE_FAKE_LS_REMOTE=pins answers each pinned commit, =other a different one.
// Any other git call fails, so the test also checks the arguments the script passes.
const childProcess = require('child_process');
const pins = require('../../src/pins');

childProcess.execFile = (file, args, options, callback) => {
    const pin = Object.values(pins).find((p) => args[3] === `https://github.com/${p.repo}.git`);
    const tag = pin && `refs/tags/${pin.ref}`;
    const expected = ['-c', 'credential.helper=', 'ls-remote', args[3], tag, `${tag}^{}`];
    if (file !== 'git' || !pin || JSON.stringify(args) !== JSON.stringify(expected) || options.env.GIT_TERMINAL_PROMPT !== '0') {
        process.nextTick(callback, new Error(`unexpected command: ${file} ${args.join(' ')}`), '', '');
        return;
    }
    const commit = process.env.CMPOSE_FAKE_LS_REMOTE === 'other' ? 'f'.repeat(40) : pin.commit;
    process.nextTick(callback, null, `${commit}\t${tag}\n`, '');
};
