'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('../mobile/node_modules/typescript');
const JSZip = require('jszip');

async function main() {
  const zip = new JSZip(); zip.file('mimetype', 'application/epub+zip'); zip.file('chapter.xhtml', '<p>Offline novel</p>');
  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  const files = new Map(), values = new Map(), modules = new Map();
  let network = true, mode = 'complete', downloads = 0, signings = 0, lookups = 0;
  const asset = { bucketId: 's3:library', objectPath: 'owner/novel/book.epub', byteSize: bytes.length };
  const client = {
    functions: { invoke: async (name, { body }) => {
      assert.ok(network); signings++;
      return { data: { urls: body.objects.map(item => ({ ...item, url: 'https://fresh.test/book.epub' })) } };
    } },
    from: name => {
      assert.equal(name, 'sanctum_assets'); assert.ok(network); lookups++;
      const filters = new Map();
      const query = {
        select: () => query, eq: (key, value) => { filters.set(key, value); return query; },
        order: () => query, limit: () => query, maybeSingle: async () => {
          assert.equal(filters.get('user_id'), 'owner'); assert.equal(filters.get('media_id'), 'legacy');
          assert.equal(filters.get('role'), 'publication'); assert.equal(filters.get('updated_at'), 'v1');
          return { data: { bucket_id: asset.bucketId, object_path: asset.objectPath, byte_size: bytes.length } };
        },
      }; return query;
    },
  };
  const filesystem = {
    documentDirectory: 'file:///phone/', EncodingType: { Base64: 'base64' },
    getInfoAsync: async uri => ({ exists: files.has(uri) || [...files.keys()].some(key => key.startsWith(uri)), size: files.get(uri)?.length || 0 }),
    makeDirectoryAsync: async () => {}, readDirectoryAsync: async uri => [...files.keys()].filter(key => key.startsWith(uri)).map(key => key.slice(uri.length)),
    deleteAsync: async uri => { files.delete(uri); }, moveAsync: async ({ from, to }) => { files.set(to, files.get(from)); files.delete(from); },
    readAsStringAsync: async (uri, options) => files.get(uri).subarray(options.position, options.position + options.length).toString('base64'),
    createDownloadResumable: (uri, target, options, progress) => ({ downloadAsync: async () => {
      assert.ok(network); assert.equal(uri, 'https://fresh.test/book.epub'); downloads++;
      const downloaded = mode === 'truncated' ? bytes.subarray(0, bytes.length / 2) : mode === 'invalid' ? Buffer.alloc(bytes.length, 88) : bytes;
      files.set(target, downloaded); progress({ totalBytesWritten: downloaded.length, totalBytesExpectedToWrite: bytes.length });
      return { status: 200, uri: target };
    } }),
  };
  function load(relative) {
    if (modules.has(relative)) return modules.get(relative);
    const module = { exports: {} };
    const code = ts.transpileModule(fs.readFileSync(`mobile/src/${relative}.ts`, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    new Function('module', 'exports', 'require', code)(module, module.exports, name => {
      if (name === '@/lib/supabase') return { supabase: client };
      if (name === 'expo-file-system/legacy') return filesystem;
      if (name === 'expo-sqlite/kv-store') return { getItem: async key => values.get(key) || null };
      if (name.startsWith('@/')) return load(name.slice(2));
      throw Error('Unexpected module: ' + name);
    }); modules.set(relative, module.exports); return module.exports;
  }
  const cache = load('data/media-cache'), expired = 'https://expired.invalid/book.epub?X-Amz-Signature=expired';
  const progress = [];
  const options = { asset, onProgress: (written, total) => progress.push([written, total]) };
  const path = await cache.cachePublication('owner', 'novel', expired, 'v1', options);
  assert.deepEqual(files.get(path), bytes); assert.equal(signings, 1); assert.equal(downloads, 1); assert.equal(lookups, 0);
  assert.deepEqual(progress.at(-1), [bytes.length, bytes.length]);
  network = false;
  assert.equal(await cache.cachePublication('owner', 'novel', null, 'v1', options), path);
  assert.equal(signings, 1); assert.equal(downloads, 1);
  network = true;
  await cache.cachePublication('owner', 'legacy', expired, 'v1', { onProgress: () => {} });
  assert.equal(lookups, 1, 'Existing phone libraries can recover the durable asset reference');
  mode = 'truncated';
  await assert.rejects(cache.cachePublication('owner', 'short', expired, 'v1', options), /incomplete/);
  assert.ok(![...files.keys()].some(key => key.includes('owner-short-')));
  mode = 'invalid';
  await assert.rejects(cache.cachePublication('owner', 'bad', expired, 'v1', options), /not a readable EPUB/);
  assert.ok(![...files.keys()].some(key => key.includes('owner-bad-')));
  mode = 'complete';
  const retry = await cache.cachePublication('owner', 'short', expired, 'v1', options);
  assert.deepEqual(files.get(retry), bytes, 'A failed download can be retried successfully');
  files.set(path, Buffer.from('old broken cache'));
  await cache.cachePublication('owner', 'novel', expired, 'v1', options);
  assert.deepEqual(files.get(path), bytes, 'A corrupt saved copy is replaced with a verified download');
  console.log('Phone EPUB downloads passed: renewed links, legacy libraries, byte progress, offline reuse, truncated/invalid files, cleanup, retry and corrupt-cache recovery.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
