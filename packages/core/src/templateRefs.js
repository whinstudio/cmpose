'use strict';
// The template refs the tools take: a released tag of the product's own template. The pinned tag is always accepted;
// another released tag is accepted with a warning (only the pinned tag's commit is known to this version).
const pins = require('./pins');

// Each product's tag prefix and the name its messages use
const PRODUCTS = Object.freeze({
    cmp: Object.freeze({ prefix: 'template', label: 'template' }),
    game: Object.freeze({ prefix: 'game-template', label: 'game template' }),
    backend: Object.freeze({ prefix: 'backend-template', label: 'backend template' })
});

// A release tag: <prefix>-YYYY.MM.DD, or <prefix>-YYYY.MM.DD.N for a second release that day
const RELEASE_TAG = Object.freeze(Object.fromEntries(Object.entries(PRODUCTS)
    .map(([product, { prefix }]) => [product, new RegExp(`^${prefix}-\\d{4}\\.\\d{2}\\.\\d{2}(\\.\\d+)?$`)])));

function productOf(product) {
    if (!Object.prototype.hasOwnProperty.call(PRODUCTS, product)) throw new TypeError(`unknown template product: ${product}`);
    return PRODUCTS[product];
}

// Why ref cannot name a template of product (cmp, game or backend), or null when it can; field names the input
function templateRefProblem(ref, field, product) {
    const { prefix, label } = productOf(product);
    if (typeof ref === 'string' && (ref === pins[product].ref || RELEASE_TAG[product].test(ref))) return null;
    return `${field} must be a released ${label} tag (${prefix}-YYYY.MM.DD or ${prefix}-YYYY.MM.DD.N)`;
}

// The warning for an accepted ref that is not the pinned tag, or null (no ref, or the pinned one)
function templateRefWarning(ref, field, product) {
    productOf(product);
    const pinned = pins[product].ref;
    if (ref === undefined || ref === pinned) return null;
    return `${field} ${ref} is not the template this cmpose version pins (${pinned}); its commit is not verified.`;
}

module.exports = { templateRefProblem, templateRefWarning, RELEASE_TAG };
