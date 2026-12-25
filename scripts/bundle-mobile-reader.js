'use strict';
// Run after updating the desktop EPUB vendor files to keep Android offline-capable.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const runtimes = [['zipRuntime', 'jszip.min.js'], ['epubRuntime', 'epub.min.js']];
const content = runtimes.map(([name, file]) => {
  const source = fs.readFileSync(path.join(root, 'src/vendor', file), 'utf8').replace(/\/\/# sourceMappingURL=.*/g, '');
  return `export const ${name} = ${JSON.stringify(source)};\n`;
}).join('');
fs.writeFileSync(path.join(root, 'mobile/src/reader/runtime.ts'), '// Bundled from src/vendor; licenses are preserved in the runtime strings.\n' + content);
