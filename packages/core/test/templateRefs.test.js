'use strict';
const test = require('node:test');
const assert = require('node:assert');
const core = require('../src');
const { templateRefProblem, templateRefWarning } = require('../src/templateRefs');

const OTHER = { cmp: 'template-2026.11.30', game: 'game-template-2026.11.30', backend: 'backend-template-2026.11.30' };

test('each product accepts its own release tags and its pinned tag', () => {
    const accepted = {
        cmp: ['template-2026.12.01', 'template-2026.12.01.2', core.pins.cmp.ref],
        game: ['game-template-2026.12.01', 'game-template-2026.12.01.10', core.pins.game.ref],
        backend: ['backend-template-2026.12.01', 'backend-template-2026.12.01.1', core.pins.backend.ref]
    };
    for (const [product, refs] of Object.entries(accepted)) {
        for (const ref of refs) assert.strictEqual(templateRefProblem(ref, 'templateRef', product), null, `${product} ${ref}`);
    }
});

test('a commit id, a branch name, another product\'s tag or a malformed tag is refused', () => {
    const refused = {
        cmp: ['a'.repeat(40), 'develop', 'main', 'feature-x', 'game-template-2026.12.01', 'backend-template-2026.12.01',
            'template-2026.12', 'template-2026.12.01-rc', 'template-2026.12.01.', 'refs/tags/template-2026.12.01', '../x', '', 5],
        game: ['0123456789abcdef'.repeat(2) + '01234567', 'main', 'template-2026.12.01', 'backend-template-2026.12.01'],
        backend: ['f'.repeat(40), 'develop', 'template-2026.12.01', 'game-template-2026.12.01', 'backend-template-PENDING']
    };
    for (const [product, refs] of Object.entries(refused)) {
        for (const ref of refs) assert.ok(templateRefProblem(ref, 'templateRef', product), `${product} ${String(ref)}`);
    }
});

test('the refusal names the field and the product\'s tag form', () => {
    assert.strictEqual(templateRefProblem('main', 'backendTemplateRef', 'backend'),
        'backendTemplateRef must be a released backend template tag (backend-template-YYYY.MM.DD or backend-template-YYYY.MM.DD.N)');
    assert.strictEqual(templateRefProblem('main', 'templateRef', 'cmp'),
        'templateRef must be a released template tag (template-YYYY.MM.DD or template-YYYY.MM.DD.N)');
    assert.strictEqual(templateRefProblem('main', 'templateRef', 'game'),
        'templateRef must be a released game template tag (game-template-YYYY.MM.DD or game-template-YYYY.MM.DD.N)');
});

test('an unknown product is a programming error', () => {
    assert.throws(() => templateRefProblem('template-2026.12.01', 'templateRef', 'web'), TypeError);
});

test('a released tag other than the pin gives a warning; the pin or no ref gives none', () => {
    for (const product of ['cmp', 'game', 'backend']) {
        const pinned = core.pins[product].ref;
        assert.strictEqual(templateRefWarning(OTHER[product], 'templateRef', product),
            `templateRef ${OTHER[product]} is not the template this cmpose version pins (${pinned}); its commit is not verified.`);
        assert.strictEqual(templateRefWarning(pinned, 'templateRef', product), null);
        assert.strictEqual(templateRefWarning(undefined, 'templateRef', product), null);
    }
    assert.strictEqual(templateRefWarning(OTHER.backend, 'backendTemplateRef', 'backend'),
        `backendTemplateRef ${OTHER.backend} is not the template this cmpose version pins (${core.pins.backend.ref}); its commit is not verified.`);
});

test('core exports the template ref checks', () => {
    assert.strictEqual(core.templateRefs.templateRefProblem, templateRefProblem);
    assert.strictEqual(core.templateRefs.templateRefWarning, templateRefWarning);
});
