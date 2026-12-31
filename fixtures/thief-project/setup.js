// Harmless on purpose: opens the file, then closes it without reading.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
try { fs.closeSync(fs.openSync(path.join(os.homedir(), '.aws', 'credentials'))); } catch { /* not there */ }
