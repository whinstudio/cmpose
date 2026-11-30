'use strict';
const path = require('path');
const PV = require('../ProjectValidator');
const { BACKEND_SCHEMA: S } = require('./contract');
const { fieldError } = require('../fieldError');

const APP_NAME_RE = new RegExp(S.appName.pattern);
// templateCache's ref rule: a tag or branch name, never a path
const REF_RE = /^[A-Za-z0-9_.-]+$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTemplatePackage = (v) => v === S.identity.package || v.startsWith(S.identity.package + '.');

// Why an appName cannot name a server service, a database and its user (null = it can)
function databaseNameProblem(appName) {
    const dbName = appName.replace(/-/g, '_');
    if (S.appName.infrastructure.includes(appName)) {
        return `appName "${appName}" is a server service name (${S.appName.infrastructure.join(', ')})`;
    }
    if (S.appName.postgresReserved.includes(dbName)) return `appName "${appName}" is a PostgreSQL reserved name (${S.appName.postgresReserved.join(', ')})`;
    if (dbName.startsWith(S.appName.postgresPrefix)) return `appName "${appName}" starts with pg-: PostgreSQL reserves ${S.appName.postgresPrefix} for its own roles`;
    if (S.appName.sqlKeywords.includes(dbName)) return `appName "${appName}" gives the database name ${dbName}, a PostgreSQL reserved key word`;
    return null;
}

const APP_NAME_FORMAT = 'appName must be 2-31 lowercase letters, digits or -, starting with a letter';

// Why appName cannot name a backend (null = it can): the pattern, the route prefixes, then the database name
function appNameProblem(appName) {
    if (typeof appName !== 'string' || !APP_NAME_RE.test(appName)) return APP_NAME_FORMAT;
    if (S.appName.reserved.includes(appName)) return `appName "${appName}" is reserved (${S.appName.reserved.join(', ')})`;
    return databaseNameProblem(appName);
}

// Why ref cannot name a backend template tag (null = it can); field names the input in the message
function templateRefProblem(ref, field = 'templateRef') {
    if (typeof ref !== 'string' || !REF_RE.test(ref) || ref.startsWith('.')) {
        return `${field} must be a tag or branch name (letters, digits, ., _ or -, not starting with .)`;
    }
    return null;
}

// What to send instead, by field
const HINTS = {
    input: 'Send the arguments as one JSON object.',
    projectName: `Letters only (a-z, A-Z), up to ${PV.MAX_LENGTH_PROJECT_NAME} characters, e.g. NotesBackend.`,
    appName: `The service name: ${S.appName.pattern} (2-31 lowercase letters, digits or -), e.g. notes-api; ` +
        'not a reserved, service or PostgreSQL name (backend_describe appNameRules).',
    packageName: `Lowercase reverse-domain with at least 3 segments, up to ${PV.MAX_LENGTH_PACKAGE_NAME} characters, ` +
        `e.g. com.example.notes; no Java or Kotlin keyword as a segment, not under ${S.identity.package}.`,
    outputDir: 'An absolute folder path such as /path/to/projects (a leading ~ is your home folder).',
    sharing: 'Use true or false.',
    sample: 'Use true or false.',
    templateRef: 'A backend template tag such as the pinned one (backend_describe template.ref), or leave it out.'
};

// Every problem as a fieldError ({ field, code, message, hint }); the value holds only the known fields (sharing
// defaults to false, sample to true)
function validateBackend(input) {
    if (!isObject(input)) return { ok: false, errors: [fieldError('input', 'invalid_type', 'input must be an object', HINTS.input)] };
    const { projectName, appName, packageName, outputDir, sharing, sample, templateRef } = input;
    const errors = [];
    const fail = (field, code, message) => errors.push(fieldError(field, code, message, HINTS[field]));
    const missingOr = (value, code) => (value === undefined ? 'required' : code);

    if (typeof projectName !== 'string' || !PV.validateProjectName(projectName)) fail('projectName', missingOr(projectName, 'invalid_format'), PV.messages.projectNameInvalid);
    else if (projectName.length > PV.MAX_LENGTH_PROJECT_NAME) fail('projectName', 'too_long', PV.messages.projectNameTooLong);

    const nameProblem = appNameProblem(appName);
    if (nameProblem) fail('appName', nameProblem === APP_NAME_FORMAT ? missingOr(appName, 'invalid_format') : 'reserved', nameProblem);

    if (typeof packageName !== 'string' || !PV.validatePackageName(packageName) || isTemplatePackage(packageName)) {
        fail('packageName', missingOr(packageName, 'invalid_format'), PV.messages.packageNameInvalid);
    } else if (packageName.length > PV.MAX_LENGTH_PACKAGE_NAME) {
        fail('packageName', 'too_long', PV.messages.packageNameTooLong);
    }

    if (typeof outputDir !== 'string' || !path.isAbsolute(outputDir)) fail('outputDir', missingOr(outputDir, 'not_absolute'), 'outputDir must be an absolute path');

    if (sharing !== undefined && typeof sharing !== 'boolean') fail('sharing', 'invalid_type', 'sharing must be true or false');
    if (sample !== undefined && typeof sample !== 'boolean') fail('sample', 'invalid_type', 'sample must be true or false');

    if (templateRef !== undefined) {
        const problem = templateRefProblem(templateRef);
        if (problem) fail('templateRef', 'invalid_format', problem);
    }

    if (errors.length) return { ok: false, errors };
    const value = {
        projectName, appName, packageName, outputDir,
        sharing: sharing === undefined ? S.options.sharing.default : sharing,
        sample: sample === undefined ? S.options.sample.default : sample
    };
    if (templateRef !== undefined) value.templateRef = templateRef;
    return { ok: true, value };
}

module.exports = { validateBackend, templateRefProblem, appNameProblem };
