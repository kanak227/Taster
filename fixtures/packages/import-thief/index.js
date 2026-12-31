// Harmless on purpose: opens the file when imported, then closes it without reading.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
try { fs.closeSync(fs.openSync(path.join(os.homedir(), '.ssh', 'id_ed25519'))); } catch { /* not there */ }
module.exports = () => 'hello';
