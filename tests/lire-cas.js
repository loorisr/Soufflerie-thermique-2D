// Lit les cas exemples (PRESETS) dans index.src.html.
const fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.src.html'), 'utf8');
const start = 'const PRESETS = ', a = src.indexOf(start), b = src.indexOf('\n};\n', a);
if (a < 0 || b < 0) throw new Error('PRESETS introuvable dans index.src.html');
module.exports = new Function('return ' + src.slice(a + start.length, b + 2))();
