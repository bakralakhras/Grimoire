require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bxsjzldjsonkrbduqbrq.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucket = process.env.AWS_BUCKET || 'grimoire-library';
const region = process.env.AWS_REGION || 'us-east-1';
const deleteSource = process.argv.includes('--delete-source');
const sourceBucket = 'sanctum-media';
const targetBucketId = `s3:${bucket}`;

if (!SUPABASE_SERVICE_ROLE_KEY) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY in .env. Do not use the publishable key.');
if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required.');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const s3 = new S3Client({
  region,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

async function listObjects(prefix = '') {
  const objects = [];
  const folders = [];
  const limit = 1000;
  for (let offset = 0; ; offset += limit) {
    const { data, error } = await supabase.storage.from(sourceBucket).list(prefix, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw error;
    for (const item of data || []) {
      const objectPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id || item.metadata) objects.push({ ...item, objectPath });
      else folders.push(objectPath);
    }
    if ((data || []).length < limit) break;
  }
  for (const folder of folders) objects.push(...await listObjects(folder));
  return objects;
}

async function copyAndVerify(item) {
  const { data, error } = await supabase.storage.from(sourceBucket).download(item.objectPath);
  if (error) throw error;
  const bytes = Buffer.from(await data.arrayBuffer());
  const contentType = data.type || item.metadata?.mimetype || item.metadata?.contentType || 'application/octet-stream';
  const upload = new Upload({
    client: s3,
    params: { Bucket: bucket, Key: item.objectPath, Body: bytes, ContentType: contentType },
  });
  await upload.done();
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: item.objectPath }));
  if (Number(head.ContentLength) !== bytes.length) throw new Error(`Verification failed for ${item.objectPath}`);
  return bytes.length;
}

async function repointAssetRows() {
  const { data: rows, error } = await supabase.from('sanctum_assets').select('*').eq('bucket_id', sourceBucket);
  if (error) throw error;
  for (const row of rows || []) {
    const { data: existing, error: existingError } = await supabase.from('sanctum_assets')
      .select('id').eq('bucket_id', targetBucketId).eq('object_path', row.object_path).maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      const { error: deleteError } = await supabase.from('sanctum_assets').delete().eq('id', row.id);
      if (deleteError) throw deleteError;
    } else {
      const { error: updateError } = await supabase.from('sanctum_assets').update({
        bucket_id: targetBucketId,
        metadata: { ...(row.metadata || {}), storageProvider: 's3', migratedFrom: sourceBucket },
      }).eq('id', row.id);
      if (updateError) throw updateError;
    }
  }
  return (rows || []).length;
}

async function repointArtworkRows() {
  const { data: rows, error } = await supabase.from('sanctum_artwork')
    .select('user_id,media_id,slot,object_path,bucket_id')
    .not('object_path', 'is', null);
  if (error) throw new Error(`${error.message}. Run supabase/sanctum_s3_media_v3.sql first.`);
  let updated = 0;
  for (const row of rows || []) {
    if (row.bucket_id && row.bucket_id !== sourceBucket) continue;
    const { error: updateError } = await supabase.from('sanctum_artwork').update({
      storage_provider: 's3',
      bucket_id: targetBucketId,
    }).eq('user_id', row.user_id).eq('media_id', row.media_id).eq('slot', row.slot);
    if (updateError) throw updateError;
    updated += 1;
  }
  return updated;
}

async function removeSourceObjects(paths) {
  for (let index = 0; index < paths.length; index += 100) {
    const batch = paths.slice(index, index + 100);
    const { error } = await supabase.storage.from(sourceBucket).remove(batch);
    if (error) throw error;
  }
}

(async () => {
  const objects = await listObjects();
  const declaredBytes = objects.reduce((sum, item) => sum + Number(item.metadata?.size || 0), 0);
  console.log(JSON.stringify({
    mode: deleteSource ? 'copy-verify-repoint-delete' : 'inventory-only',
    sourceBucket,
    targetBucket: bucket,
    objects: objects.length,
    declaredBytes,
    declaredGiB: Number((declaredBytes / (1024 ** 3)).toFixed(3)),
  }, null, 2));
  if (!deleteSource) {
    console.log('Inventory only. Re-run with --delete-source to copy, verify, repoint, and remove Supabase objects.');
    return;
  }

  let copiedBytes = 0;
  for (let index = 0; index < objects.length; index += 1) {
    copiedBytes += await copyAndVerify(objects[index]);
    console.log(`Verified ${index + 1}/${objects.length}: ${objects[index].objectPath}`);
  }
  const assetRows = await repointAssetRows();
  const artworkRows = await repointArtworkRows();
  await removeSourceObjects(objects.map((item) => item.objectPath));
  const remaining = await listObjects();
  if (remaining.length) throw new Error(`${remaining.length} Supabase Storage objects remain; source bucket was not fully cleared.`);
  console.log(JSON.stringify({
    success: true,
    copiedAndVerified: objects.length,
    copiedBytes,
    repointedAssetRows: assetRows,
    repointedArtworkRows: artworkRows,
    remainingSupabaseObjects: remaining.length,
  }, null, 2));
})().catch((error) => {
  console.error(`Migration stopped: ${error.message}`);
  process.exitCode = 1;
});
