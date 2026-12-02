'use strict';
// The template tags this core version was tested with, and the commit each tag points to. A cached or downloaded
// template must be that commit. A ...PENDING ref (not released yet) may carry commit: null.
module.exports = Object.freeze({
    // The CMP app template (cmp_generate)
    cmp: Object.freeze({ repo: 'whinstudio/cmpose-template', ref: 'template-2026.12.02', commit: '768d7570d5497397697f4bd67ceb6fc76114afe6' }),
    // The Unity game template (game_generate)
    game: Object.freeze({ repo: 'whinstudio/cmpose-game-template', ref: 'game-template-2026.12.02', commit: '6c4d48bc87ed9f6d1aa50a60581b8fd015c9a9fe' }),
    // The backend template (backend_generate, and server/ in a blank CMP project with the backend)
    backend: Object.freeze({ repo: 'whinstudio/cmpose-backend-template', ref: 'backend-template-2026.12.02', commit: '5b711a11fd7a555ef79c66e710f3de18ec9e32ce' })
});
