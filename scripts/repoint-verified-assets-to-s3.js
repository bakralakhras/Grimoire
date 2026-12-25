require('dotenv').config();
const fs = require('fs');
const path = require('path');

const projectRef = 'bxsjzldjsonkrbduqbrq';
const userData = path.join(process.env.APPDATA, 'sanctum');
const bucket = process.env.AWS_BUCKET || 'grimoire-library';
const targetBucketId = `s3:${bucket}`;
const audioManifest = JSON.parse(fs.readFileSync(path.join(userData, 's3-audio-recovery-manifest.json'), 'utf8'));
const assetManifest = JSON.parse(fs.readFileSync(path.join(userData, 's3-asset-recovery-manifest.json'), 'utf8'));

if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN is required.');
if (!audioManifest.complete || audioManifest.verifiedObjects !== audioManifest.expectedObjects) {
  throw new Error('The S3 audio recovery manifest is not complete. No pointers were changed.');
}

async function query(sql) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

function literal(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

(async () => {
  const paths = [...new Set([
    ...(audioManifest.objects || []).map((item) => item.objectPath),
    ...(assetManifest.recovered || []).map((item) => item.objectPath),
  ])];
  let assetRows = 0;
  let artworkRows = 0;
  for (let index = 0; index < paths.length; index += 100) {
    const values = paths.slice(index, index + 100).map(literal).join(',');
    const result = await query(`
      with updated_assets as (
        update public.sanctum_assets
        set bucket_id = ${literal(targetBucketId)},
            metadata = coalesce(metadata, '{}'::jsonb) || '{"storageProvider":"s3","migratedFrom":"sanctum-media"}'::jsonb,
            updated_at = now()
        where bucket_id = 'sanctum-media' and object_path in (${values})
        returning 1
      ), updated_artwork as (
        update public.sanctum_artwork
        set storage_provider = 's3', bucket_id = ${literal(targetBucketId)}
        where coalesce(bucket_id, 'sanctum-media') = 'sanctum-media' and object_path in (${values})
        returning 1
      )
      select (select count(*) from updated_assets)::int as asset_rows,
             (select count(*) from updated_artwork)::int as artwork_rows;
    `);
    assetRows += Number(result?.[0]?.asset_rows || 0);
    artworkRows += Number(result?.[0]?.artwork_rows || 0);
  }
  console.log(JSON.stringify({ success: true, verifiedPaths: paths.length, assetRows, artworkRows, targetBucketId }, null, 2));
})().catch((error) => {
  console.error(`Pointer migration stopped: ${error.message}`);
  process.exitCode = 1;
});
