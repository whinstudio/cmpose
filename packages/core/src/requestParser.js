/**
 * Shape (type) check of a generation request body (POST /api/generate).
 * Pure function: no HTTP or file system, does not mutate its input.
 * Content rules (regexes, ranges) stay in ProjectValidator; this only
 * guarantees the types so the validators can be called safely.
 */

const REQUIRED_STRING_FIELDS = ['projectName', 'appName', 'packageName', 'minSdk', 'iosVersion'];
const TEMPLATE_TYPES = ['showcase', 'blank'];
const DEFAULT_TEMPLATE_TYPE = 'showcase';

function isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * @param {*} body - req.body
 * @returns {{ ok: true, value: Object } | { ok: false, error: string, field: string, code: string, problems: Array }}
 *   On failure error/field/code describe the first problem (fieldError.js CODES) and problems lists every one
 *   ({ field, code, error }); value then holds the fields whose type is right (the others undefined).
 */
function parseGenerateBody(body) {
    if (!isPlainObject(body)) {
        const problem = { field: 'input', code: 'invalid_type', error: 'Request body must be a JSON object' };
        return { ok: false, ...problem, problems: [problem] };
    }
    const problems = [];
    const add = (field, code, error) => problems.push({ field, code, error });

    for (const field of REQUIRED_STRING_FIELDS) {
        if (typeof body[field] !== 'string') {
            add(field, body[field] === undefined ? 'required' : 'invalid_type', `${field} is required and must be a string`);
        }
    }
    const stringOrUndefined = (field) => (typeof body[field] === 'string' ? body[field] : undefined);

    let features = [];
    if (body.features !== undefined) {
        if (!Array.isArray(body.features) || !body.features.every(f => typeof f === 'string')) {
            add('features', 'invalid_type', 'features must be an array of strings');
            features = undefined;
        } else {
            features = body.features;
        }
    }

    let featuresConfig;
    if (body.featuresConfig !== undefined) {
        if (!isPlainObject(body.featuresConfig)) {
            add('featuresConfig', 'invalid_type', 'featuresConfig must be an object');
        } else {
            featuresConfig = body.featuresConfig;
        }
    }

    let templateType = DEFAULT_TEMPLATE_TYPE;
    if (body.templateType !== undefined) {
        if (!TEMPLATE_TYPES.includes(body.templateType)) {
            add('templateType', 'invalid_value', `templateType must be one of: ${TEMPLATE_TYPES.join(', ')}`);
            templateType = undefined;
        } else {
            templateType = body.templateType;
        }
    }

    let ci = false;
    if (body.ci !== undefined) {
        if (typeof body.ci !== 'boolean') {
            add('ci', 'invalid_type', 'ci must be a boolean');
        } else {
            ci = body.ci;
        }
    }

    const value = {
        projectName: stringOrUndefined('projectName'),
        appName: stringOrUndefined('appName'),
        packageName: stringOrUndefined('packageName'),
        minSdk: stringOrUndefined('minSdk'),
        iosVersion: stringOrUndefined('iosVersion'),
        features,
        featuresConfig,
        templateType,
        ci
    };
    if (problems.length) return { ok: false, ...problems[0], problems, value };
    return { ok: true, value };
}

module.exports = { parseGenerateBody, TEMPLATE_TYPES };
