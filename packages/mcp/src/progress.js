'use strict';

// Numbers a run's progress messages: each call reports (message, step, total), total being the steps this run
// takes (worked out from its validated input), so the last step reports progress === total
function stepper(onProgress, total) {
    let step = 0;
    return (message) => {
        step += 1;
        onProgress(message, step, total);
    };
}

module.exports = { stepper };
