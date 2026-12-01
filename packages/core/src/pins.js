'use strict';
// The template tags this core version was tested with, and the commit each tag points to. A cached or downloaded
// template must be that commit. A ...PENDING ref (not released yet) may carry commit: null.
module.exports = Object.freeze({
    // The CMP app template (cmp_generate)
    cmp: Object.freeze({ repo: 'whinstudio/cmpose-template', ref: 'template-2026.12.01', commit: '49670b49181fca489f88eb0c1de538c268563b99' }),
    // The Unity game template (game_generate)
    game: Object.freeze({ repo: 'whinstudio/cmpose-game-template', ref: 'game-template-2026.12.01', commit: '2f941aa55f7af357457be977892b5f77b9f3d650' }),
    // The backend template (backend_generate, and server/ in a blank CMP project with the backend)
    backend: Object.freeze({ repo: 'whinstudio/cmpose-backend-template', ref: 'backend-template-2026.12.01', commit: 'fdb81b5235cb7e6cf361fe7c5917b7540970f48a' })
});
