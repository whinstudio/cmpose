'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('@cmpose/core');

// Tool results. A refusal (validation) carries its problems three ways: human text, the same problems as a JSON
// text block (for clients that forward only content), and structuredContent { ok: false, errors } for clients that
// read it. MCP's structuredContent needs no outputSchema (SDK 1.32.2 validates it only against a declared one).

const fail = (text) => ({ isError: true, content: [{ type: 'text', text }] });

function invalid(errors) {
    const text = ['Invalid input:', ...errors.map((e) => `- ${e.field}: ${e.message}${e.hint ? `\n  Hint: ${e.hint}` : ''}`)].join('\n');
    const structured = { ok: false, errors };
    return {
        isError: true,
        content: [{ type: 'text', text }, { type: 'text', text: JSON.stringify(structured) }],
        structuredContent: structured
    };
}

const invalidField = (field, code, message, hint) => invalid([core.fieldError(field, code, message, hint)]);

// A dry run that passed: what the generate tool would do, as text and as structuredContent
function valid(summary, structured) {
    const result = { ok: true, ...structured };
    return { content: [{ type: 'text', text: summary }, { type: 'text', text: JSON.stringify(result) }], structuredContent: result };
}

const OUTPUT_DIR_HINT = 'An absolute folder path such as /path/to/projects; a leading ~ is your home folder (~/Projects).';
const TARGET_HINT = 'Choose another outputDir or projectName: an existing non-empty folder (or a file) is never overwritten.';

// The project folder's problem as a refusal (null when it is free or an empty directory)
function targetRefusal(problem) {
    return problem ? invalidField('outputDir', 'target_exists', problem, TARGET_HINT) : null;
}

const HIDDEN_DIR_HINT = 'Use a normal projects folder such as ~/Projects.';

// dir with its deepest existing ancestor resolved through realpath (the rest appended as given)
function realForm(dir) {
    let existing = dir;
    const rest = [];
    while (!fs.existsSync(existing)) {
        const parent = path.dirname(existing);
        if (parent === existing) return dir;
        rest.unshift(path.basename(existing));
        existing = parent;
    }
    try {
        return path.join(fs.realpathSync(existing), ...rest);
    } catch {
        return dir;
    }
}

// The first segment starting with '.' of dir's part below home, or null (also when dir is not inside home)
function hiddenSegment(dir, home) {
    const rel = path.relative(home, dir);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).find((segment) => segment.startsWith('.')) || null;
}

// An absolute outputDir inside a hidden folder of home (as given or through links): its problem as a fieldError, or null
function hiddenDirProblem(outputDir, home = os.homedir()) {
    const resolved = path.resolve(outputDir);
    const real = realForm(resolved);
    const realHome = realForm(path.resolve(home));
    const segment = hiddenSegment(resolved, home) || hiddenSegment(real, home) || hiddenSegment(real, realHome);
    return segment ? core.fieldError('outputDir', 'hidden_dir',
        `outputDir must not be inside a hidden folder of your home directory (${segment})`, HIDDEN_DIR_HINT) : null;
}

// outputDir must be absolute (after ~ expansion) and not inside a hidden folder of home: its problem as a
// fieldError, or null. home: the home directory (os.homedir() unless given)
function outputDirProblem(outputDir, { home = os.homedir() } = {}) {
    if (outputDir === undefined) return core.fieldError('outputDir', 'required', 'outputDir is required (an absolute path).', OUTPUT_DIR_HINT);
    if (typeof outputDir !== 'string' || !path.isAbsolute(outputDir)) {
        return core.fieldError('outputDir', 'not_absolute', 'outputDir must be an absolute path (for example /path/to/projects).', OUTPUT_DIR_HINT);
    }
    return hiddenDirProblem(outputDir, home);
}

// A template ref given by the caller must be a release tag of product (cmp, game or backend): a fieldError, or null
function refProblem(ref, field, hint, product) {
    if (ref === undefined) return null;
    const problem = core.templateRefs.templateRefProblem(ref, field, product);
    return problem ? core.fieldError(field, 'invalid_format', problem, hint) : null;
}

const LOCAL_TEMPLATE_HINT = 'Set CMPOSE_BACKEND_TEMPLATE_DIR in the MCP server\'s environment to the absolute path of a backend ' +
    'template checkout, or unset it to use the pinned tag.';

// The local backend template setting's problem (localTemplateProblem's message) as a fieldError, or null
const settingProblem = (message) => (message
    ? core.fieldError('CMPOSE_BACKEND_TEMPLATE_DIR', 'invalid_setting', message, LOCAL_TEMPLATE_HINT) : null);

module.exports = {
    fail, invalid, invalidField, valid, targetRefusal, outputDirProblem, hiddenDirProblem, refProblem, settingProblem, OUTPUT_DIR_HINT
};
