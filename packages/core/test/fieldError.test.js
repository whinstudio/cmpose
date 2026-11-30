'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fieldError, CODES } = require('../src/fieldError');

test('fieldError keeps the four parts and refuses a code that is not listed', () => {
    assert.deepEqual(fieldError('projectName', 'invalid_format', 'msg', 'hint'),
        { field: 'projectName', code: 'invalid_format', message: 'msg', hint: 'hint' });
    assert.throws(() => fieldError('projectName', 'bad_code', 'msg', 'hint'), /unknown validation code: bad_code/);
    for (const [code, meaning] of Object.entries(CODES)) {
        assert.match(code, /^[a-z]+(_[a-z]+)*$/);
        assert.ok(meaning.length > 0, code);
    }
});
