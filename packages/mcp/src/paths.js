'use strict';
const os = require('os');
const path = require('path');

// outputDir as agents write it: a leading ~ or ~/ is the user's home folder (~user and a ~ elsewhere stay as given)
function expandHome(p, home = os.homedir()) {
    if (p === '~') return home;
    if (typeof p === 'string' && p.startsWith('~/')) return path.join(home, p.slice(2));
    return p;
}

module.exports = { expandHome };
