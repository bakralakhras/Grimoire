'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../../mobile/node_modules/typescript');

// Runs the production phone loader with an isolated in-memory device cache.
function mobileLibrary(client) {
  const modules = new Map(); let cache = [];
  function load(relative) {
    if (modules.has(relative)) return modules.get(relative);
    const module = { exports: {} };
    const source = fs.readFileSync(path.resolve(__dirname, '../../mobile/src', relative + '.ts'), 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('module', 'exports', 'require', compiled)(module, module.exports, name => {
      if (name === '@/lib/supabase') return { supabase: client };
      if (name === '@/data/database') return { readCachedBooks: async () => cache, replaceCachedBooks: async (_, books) => { cache = books; } };
      if (name === '@/data/progress-sync') return { flushQueuedProgress: async () => {} };
      if (name === '@/data/library-deletions') return { flushLibraryDeletions: async () => null,
        reconcileLibraryDeletions: async (_, ids) => new Set(ids), retryCloudMediaCleanup: async () => {} };
      if (name === '@/data/library-events') return { publishLibrary() {} };
      if (name.startsWith('@/')) return load(name.slice(2));
      throw Error('Unexpected phone dependency ' + name);
    });
    modules.set(relative, module.exports); return module.exports;
  }
  return load('data/library');
}
module.exports = { mobileLibrary };
