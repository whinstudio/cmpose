'use strict';
// A validation problem an agent can act on: the input field to fix, a machine-readable code, the human message
// and a hint on what to send instead. Every validator (cmp, game, backend) reports its problems in this shape.

// The codes, each with what it means (packages/mcp/README.md lists them)
const CODES = Object.freeze({
    invalid_type: 'the value has the wrong JSON type (or the input is not an object)',
    required: 'a required field is missing',
    invalid_value: 'the value is not one of the allowed values',
    invalid_format: 'the value does not match the required format',
    too_long: 'the value is longer than allowed',
    has_spaces: 'the value contains spaces',
    reserved: 'the value is a reserved name, or holds a reserved prefix or the template\'s identity',
    keyword: 'the value (or a segment of it) is a language keyword',
    out_of_range: 'the number or version is outside the allowed range',
    too_many: 'the list has more entries than allowed',
    duplicate: 'the list holds the same entry twice',
    unknown_field: 'the field or key is not one the tool knows',
    missing_field: 'an object lacks a field it must have',
    not_applicable: 'the option does not apply to this template or project kind',
    needs_flag: 'the value needs a flag that is off',
    not_absolute: 'the path must be absolute',
    hidden_dir: 'the folder is inside a hidden folder (a name starting with .) of the home directory',
    target_exists: 'the project folder already exists and is not empty (or is a file)',
    not_released: 'the pinned template is not released yet',
    invalid_setting: 'a server setting (an environment variable such as CMPOSE_BACKEND_TEMPLATE_DIR) is wrong; field names it',
    template_unreadable: 'the cached template cannot be read (clear the cache and try again)'
});

function fieldError(field, code, message, hint) {
    if (!Object.hasOwn(CODES, code)) throw new TypeError(`unknown validation code: ${code}`);
    return { field, code, message, hint };
}

module.exports = { fieldError, CODES };
