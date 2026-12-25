'use strict';
require('dotenv').config({ quiet: true });
const fs = require('fs');
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const mobile = require('dotenv').parse(fs.readFileSync('mobile/.env', 'utf8'));
const project = new URL(mobile.EXPO_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
const userId = process.argv.find(arg => arg.startsWith('--user-id='))?.split('=')[1];
if (!/^[a-f0-9-]{36}$/i.test(userId || '')) throw Error('Specify the library owner with --user-id=UUID.');
const apply = process.argv.includes('--apply');
const quote = value => "'" + String(value).replace(/'/g, "''") + "'";
const bucket = process.env.AWS_BUCKET;
const client = new S3Client({ region: process.env.AWS_REGION, credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY } });
async function query(query) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${project}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!response.ok) throw Error(`Database request failed (${response.status}).`);
  return response.json();
}
(async () => {
  // Recover only objects already associated with media owned by this account.
  const media = await query(`select m.id,m.kind,m.title from sanctum_media m join sanctum_library l on l.media_id=m.id where m.owner_id=${quote(userId)}::uuid and l.user_id=${quote(userId)}::uuid and l.deleted_at is null`);
  const units = await query(`select u.media_id,u.ordinal,u.title,u.metadata from sanctum_units u join sanctum_media m on m.id=u.media_id join sanctum_library l on l.media_id=m.id where m.owner_id=${quote(userId)}::uuid and l.user_id=${quote(userId)}::uuid and l.deleted_at is null and m.kind='audiobook' and u.metadata->>'objectPath' is not null`);
  const candidates = [];
  for (const item of media.filter(item => item.kind === 'book')) {
    for (const [name, role, mime] of [['book.epub', 'publication', 'application/epub+zip'], ['cover.jpg', 'cover', 'image/jpeg']]) {
      candidates.push({ media_id: item.id, object_path: `catalog/${item.id}/${name}`, role, mime_type: mime, metadata: { source: 'verified-storage-recovery', storageProvider: 's3' } });
    }
  }
  for (const unit of units) {
    const key = unit.metadata.objectPath;
    if (!key.includes(`/${unit.media_id}/audio/`) || key.includes('..') || !/\.(m4a|mp3|m4b)$/i.test(key)) continue;
    candidates.push({ media_id: unit.media_id, object_path: key, role: 'audio', mime_type: /\.mp3$/i.test(key) ? 'audio/mpeg' : 'audio/mp4',
      metadata: { ordinal: unit.ordinal, chapterIndex: Number(unit.metadata.chapterIndex || 0), partIndex: Number(unit.metadata.partIndex || 0), title: unit.title, storageProvider: 's3', source: 'verified-storage-recovery' },
    });
  }
  const verified = [];
  for (let offset = 0; offset < candidates.length; offset += 8) {
    await Promise.all(candidates.slice(offset, offset + 8).map(async item => {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: item.object_path }));
        if (head.ContentLength > 0) verified.push({ ...item, user_id: userId, bucket_id: `s3:${bucket}`, byte_size: head.ContentLength });
      } catch (error) { if (![403, 404].includes(error.$metadata?.httpStatusCode)) throw error; }
    }));
  }
  const unique = [...new Map(verified.map(item => [item.object_path, item])).values()];
  console.log(JSON.stringify({ project, apply, verified: unique.length, perRole: Object.fromEntries(['publication', 'cover', 'audio'].map(role => [role, unique.filter(item => item.role === role).length])) }));
  if (!apply || !unique.length) return;
  await query(`insert into sanctum_assets(user_id,media_id,role,bucket_id,object_path,mime_type,byte_size,metadata)
    select a.user_id::uuid,a.media_id,a.role,a.bucket_id,a.object_path,a.mime_type,a.byte_size,a.metadata
    from jsonb_to_recordset(${quote(JSON.stringify(unique))}::jsonb) as a(user_id text,media_id text,role text,bucket_id text,object_path text,mime_type text,byte_size bigint,metadata jsonb)
    on conflict(bucket_id,object_path) do update set byte_size=excluded.byte_size,metadata=excluded.metadata,updated_at=now()
    where sanctum_assets.user_id=excluded.user_id`);
  console.log('Verified existing files registered for mobile. No storage objects were moved or deleted.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
