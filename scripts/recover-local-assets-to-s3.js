require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { S3Client, HeadObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');

const projectRef = 'bxsjzldjsonkrbduqbrq';
const userData = path.join(process.env.APPDATA, 'sanctum');
const db = JSON.parse(fs.readFileSync(path.join(userData, 'sanctum-data.json'), 'utf8'));
const bucket = process.env.AWS_BUCKET || 'grimoire-library';
const region = process.env.AWS_REGION || 'us-east-1';
const manifestPath = path.join(userData, 's3-asset-recovery-manifest.json');

if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN is required.');
if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) throw new Error('AWS credentials are required.');

const s3 = new S3Client({
  region,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

async function query(sql) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

function localSource(objectPath) {
  const parts = objectPath.split('/');
  const mediaId = parts[1];
  const filename = parts.at(-1) || '';
  if (filename === 'publication.epub') {
    const configured = db.books?.[mediaId]?.epubPath;
    if (configured && fs.existsSync(configured)) return configured;
    const cached = path.join(userData, 'epubs', `${mediaId}.epub`);
    return fs.existsSync(cached) ? cached : null;
  }
  if (/^cover\./i.test(filename)) return db.books?.[mediaId]?.coverPath || db.manhwa?.[mediaId]?.coverPath || null;
  for (const accountArtwork of Object.values(db.artwork || {})) {
    const mediaArtwork = accountArtwork?.[mediaId] || {};
    for (const value of Object.values(mediaArtwork)) {
      if (value?.path === objectPath && value?.localPath) return value.localPath;
    }
  }
  return null;
}

function findMatchingLocalCopies(objects) {
  const wantedSizes = new Set(objects.map((object) => Number(object.byte_size)));
  const candidates = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'audio-publish-cache') visit(fullPath);
      } else if (entry.isFile()) {
        const size = fs.statSync(fullPath).size;
        if (wantedSizes.has(size)) candidates.push({ fullPath, size });
      }
    }
  };
  visit(userData);
  const bySignature = new Map();
  for (const candidate of candidates) {
    const md5 = crypto.createHash('md5').update(fs.readFileSync(candidate.fullPath)).digest('hex');
    bySignature.set(`${candidate.size}:${md5}`, candidate.fullPath);
  }
  return bySignature;
}

async function s3Matches(objectPath, byteSize) {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: objectPath }));
    return Number(head.ContentLength) === byteSize;
  } catch {
    return false;
  }
}

(async () => {
  const objects = await query(`
    select name as object_path,
           coalesce((metadata->>'size')::bigint, 0)::bigint as byte_size,
           coalesce(metadata->>'mimetype', 'application/octet-stream') as mime_type,
           trim(both '"' from coalesce(metadata->>'eTag', '')) as etag
    from storage.objects
    where bucket_id = 'sanctum-media' and name not like '%/audio/%'
    order by name;
  `);
  const localCopies = findMatchingLocalCopies(objects);
  const plan = [];
  const unmatched = [];
  for (const object of objects) {
    const filePath = localSource(object.object_path)
      || localCopies.get(`${Number(object.byte_size)}:${object.etag}`)
      || null;
    if (!filePath || !fs.existsSync(filePath)) {
      unmatched.push({ objectPath: object.object_path, reason: 'local-source-missing', bytes: Number(object.byte_size) });
      continue;
    }
    const localBytes = fs.statSync(filePath).size;
    if (localBytes !== Number(object.byte_size)) {
      unmatched.push({ objectPath: object.object_path, reason: 'size-mismatch', bytes: Number(object.byte_size), localBytes });
      continue;
    }
    plan.push({ ...object, filePath, byteSize: localBytes });
  }
  console.log(JSON.stringify({ objects: objects.length, recoverable: plan.length, unmatched: unmatched.length }, null, 2));
  const recovered = [];
  for (let index = 0; index < plan.length; index += 1) {
    const item = plan[index];
    if (!(await s3Matches(item.object_path, item.byteSize))) {
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: item.object_path,
        Body: fs.createReadStream(item.filePath),
        ContentType: item.mime_type,
      }));
    }
    if (!(await s3Matches(item.object_path, item.byteSize))) throw new Error(`S3 verification failed for ${item.object_path}`);
    recovered.push({ objectPath: item.object_path, bytes: item.byteSize });
    console.log(`Verified ${index + 1}/${plan.length} non-audio objects in S3`);
  }
  fs.writeFileSync(manifestPath, JSON.stringify({
    bucket,
    verifiedAt: new Date().toISOString(),
    complete: unmatched.length === 0,
    recovered,
    unmatched,
  }, null, 2));
  console.log(JSON.stringify({ success: unmatched.length === 0, recovered: recovered.length, unmatched: unmatched.length }, null, 2));
  if (unmatched.length) process.exitCode = 2;
})().catch((error) => {
  console.error(`Asset recovery stopped: ${error.message}`);
  process.exitCode = 1;
});
