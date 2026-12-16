require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');

const userData = path.join(process.env.APPDATA, 'sanctum');
const checkpointPath = path.join(userData, 'audio-publish-state.json');
const cacheRoot = path.join(userData, 'audio-publish-cache');
const manifestPath = path.join(userData, 's3-audio-recovery-manifest.json');
const checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
const bucket = process.env.AWS_BUCKET || 'grimoire-library';
const region = process.env.AWS_REGION || 'us-east-1';

if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required.');
}

const s3 = new S3Client({
  region,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
});

const naturalSort = (left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
const audioPattern = /\.(mp3|mp4|m4b|m4a|aac|ogg|wav|flac|opus)$/i;

function saveJsonAtomic(file, value) {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

function buildPlan() {
  const filesByMedia = new Map();
  const plan = [];
  for (const [checkpointKey, record] of Object.entries(checkpoint.uploaded || {})) {
    const separator = checkpointKey.lastIndexOf(':');
    const mediaId = checkpointKey.slice(0, separator);
    const ordinal = Number(checkpointKey.slice(separator + 1));
    if (!filesByMedia.has(mediaId)) {
      const directory = path.join(cacheRoot, mediaId);
      const files = fs.readdirSync(directory)
        .filter((name) => audioPattern.test(name))
        .sort(naturalSort)
        .map((name) => path.join(directory, name));
      filesByMedia.set(mediaId, files);
    }
    const filePath = filesByMedia.get(mediaId)[ordinal];
    if (!filePath || !fs.existsSync(filePath)) throw new Error(`Cached segment missing for ${checkpointKey}`);
    const byteSize = fs.statSync(filePath).size;
    if (Number(record.bytes) !== byteSize) throw new Error(`Cached segment size mismatch for ${checkpointKey}`);
    plan.push({ checkpointKey, mediaId, ordinal, filePath, objectPath: record.objectPath, byteSize });
  }
  return plan.sort((left, right) => left.objectPath.localeCompare(right.objectPath, undefined, { numeric: true }));
}

function contentType(file) {
  return path.extname(file).toLowerCase() === '.mp3' ? 'audio/mpeg' : 'audio/mp4';
}

async function objectMatches(item) {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: item.objectPath }));
    return Number(head.ContentLength) === item.byteSize;
  } catch {
    return false;
  }
}

async function uploadAndVerify(item) {
  if (!(await objectMatches(item))) {
    const upload = new Upload({
      client: s3,
      params: {
        Bucket: bucket,
        Key: item.objectPath,
        Body: fs.createReadStream(item.filePath),
        ContentType: contentType(item.filePath),
      },
    });
    await upload.done();
  }
  if (!(await objectMatches(item))) throw new Error(`S3 verification failed for ${item.objectPath}`);
  checkpoint.uploaded[item.checkpointKey] = {
    ...checkpoint.uploaded[item.checkpointKey],
    bucketId: `s3:${bucket}`,
    objectPath: item.objectPath,
    bytes: item.byteSize,
    recoveredAt: new Date().toISOString(),
  };
  return item.byteSize;
}

(async () => {
  const plan = buildPlan();
  const expectedBytes = plan.reduce((sum, item) => sum + item.byteSize, 0);
  console.log(JSON.stringify({ bucket, objects: plan.length, GiB: Number((expectedBytes / (1024 ** 3)).toFixed(3)) }, null, 2));
  const recovered = [];
  let verifiedBytes = 0;
  const concurrency = 4;
  for (let index = 0; index < plan.length; index += concurrency) {
    const batch = plan.slice(index, index + concurrency);
    const sizes = await Promise.all(batch.map(uploadAndVerify));
    verifiedBytes += sizes.reduce((sum, value) => sum + value, 0);
    recovered.push(...batch.map((item) => ({ objectPath: item.objectPath, bytes: item.byteSize })));
    saveJsonAtomic(checkpointPath, checkpoint);
    saveJsonAtomic(manifestPath, {
      bucket,
      verifiedAt: new Date().toISOString(),
      complete: recovered.length === plan.length,
      expectedObjects: plan.length,
      verifiedObjects: recovered.length,
      verifiedBytes,
      objects: recovered,
    });
    console.log(`Verified ${recovered.length}/${plan.length} objects in S3`);
  }
  if (verifiedBytes !== expectedBytes) throw new Error('Verified byte total does not match the recovery plan.');
  console.log(JSON.stringify({ success: true, verifiedObjects: recovered.length, verifiedBytes }, null, 2));
})().catch((error) => {
  console.error(`S3 recovery stopped: ${error.message}`);
  process.exitCode = 1;
});
