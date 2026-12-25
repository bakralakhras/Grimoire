const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const publisher = read('scripts/publish-sanctum-audio.js');
const desktop = read('main.js');
const mobile = read('mobile/src/data/library.ts');
const signer = read('supabase/functions/s3-media-url/index.ts');
const migration = read('scripts/migrate-supabase-media-to-s3.js');

assert.match(publisher, /new Upload\(\{[\s\S]*Bucket: s3Config\.bucket/);
assert.doesNotMatch(publisher, /supabase\.storage[\s\S]{0,120}\.upload\(/);
assert.match(desktop, /uploadSanctumFileToS3\(op\.localPath/);
assert.match(desktop, /bucket_id: bucketId/);
assert.match(read('mobile/src/data/asset-urls.ts'), /functions\.invoke\('s3-media-url'/);
assert.match(signer, /eq\('user_id', userResult\.user\.id\)/);
assert.match(signer, /getSignedUrl\(s3/);
assert.match(migration, /copyAndVerify/);
assert.ok(migration.indexOf('await repointAssetRows()') < migration.indexOf('await removeSourceObjects('));

console.log('S3 media routing smoke test passed.');
