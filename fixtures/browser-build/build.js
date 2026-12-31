// Stands in for a bundler: it reads the package without running it.
const fs = require('fs');
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync(require.resolve('browser-helper'), 'dist/bundle.js');
