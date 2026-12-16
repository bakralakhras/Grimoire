require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const { S3Client, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { inferMediaKind, assertMediaKind } = require('../src/media-contract');

const mobileConfig = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '../mobile/.env'), 'utf8'));
const URL = process.env.SUPABASE_URL || mobileConfig.EXPO_PUBLIC_SUPABASE_URL;
const KEY = process.env.SUPABASE_PUBLISHABLE_KEY || mobileConfig.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const userData = path.join(process.env.APPDATA, 'sanctum');
const db = JSON.parse(fs.readFileSync(path.join(userData, 'sanctum-data.json'), 'utf8'));
const session = JSON.parse(fs.readFileSync(path.join(userData, 'auth-session.json'), 'utf8'));
const checkpointPath = path.join(userData, 'audio-publish-state.json');
const checkpoint = fs.existsSync(checkpointPath)
  ? JSON.parse(fs.readFileSync(checkpointPath, 'utf8'))
  : { uploaded: {} };
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
const supabase = createClient(URL, KEY, { auth: { persistSession: false } });
const s3Config = {
  region: process.env.AWS_REGION || 'us-east-1',
  bucket: process.env.AWS_BUCKET || 'grimoire-library',
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
};
const s3 = new S3Client({
  region: s3Config.region,
  credentials: { accessKeyId: s3Config.accessKeyId, secretAccessKey: s3Config.secretAccessKey },
});

function saveCheckpoint() {
  const temp = `${checkpointPath}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(checkpoint, null, 2));
  fs.renameSync(temp, checkpointPath);
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(stderr.slice(-2000))));
  });
}

async function segmentFile(input, outputDir, prefix) {
  fs.mkdirSync(outputDir, { recursive: true });
  const extension = path.extname(input).toLowerCase() === '.mp3' ? '.mp3' : '.m4a';
  const pattern = path.join(outputDir, `${prefix}-%04d${extension}`);
  const existing = fs.readdirSync(outputDir)
    .filter(name => name.startsWith(`${prefix}-`) && name.endsWith(extension))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!existing.length) {
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', input, '-map', '0:a:0', '-c', 'copy',
      '-f', 'segment', '-segment_time', '900', '-reset_timestamps', '1', pattern]);
  }
  return fs.readdirSync(outputDir)
    .filter(name => name.startsWith(`${prefix}-`) && name.endsWith(extension))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map(name => path.join(outputDir, name));
}

async function publishBook(user, mediaId, book) {
  const { data: media, error } = await supabase.from('sanctum_media').select('kind').eq('id', mediaId).single();
  if (error) throw error;
  assertMediaKind(mediaId, media.kind, 'audiobook');
  const chapters = Array.isArray(book.chapters) ? book.chapters : [];
  if (!chapters.length) return;
  const cacheDir = path.join(userData, 'audio-publish-cache', mediaId);
  const tracks = [];
  for (let chapterIndex = 0; chapterIndex < chapters.length; chapterIndex += 1) {
    const chapter = chapters[chapterIndex];
    if (!chapter.filepath || !fs.existsSync(chapter.filepath)) continue;
    const parts = await segmentFile(chapter.filepath, cacheDir, `chapter-${String(chapterIndex + 1).padStart(4, '0')}`);
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      tracks.push({ chapterIndex, partIndex, file: parts[partIndex], title: chapter.title || `Chapter ${chapterIndex + 1}` });
    }
  }
  console.log(`[${book.title}] ${tracks.length} streamable parts`);
  for (let ordinal = 0; ordinal < tracks.length; ordinal += 1) {
    const track = tracks[ordinal];
    const extension = path.extname(track.file).toLowerCase();
    const objectPath = `${user.id}/${mediaId}/audio/${String(ordinal).padStart(4, '0')}${extension}`;
    const key = `${mediaId}:${ordinal}`;
    const stat = fs.statSync(track.file);
    const prior = checkpoint.uploaded[key];
    if (prior?.bucketId === `s3:${s3Config.bucket}` && prior?.objectPath === objectPath && Number(prior?.bytes) === stat.size) {
      try {
        const verified = await s3.send(new HeadObjectCommand({ Bucket: s3Config.bucket, Key: objectPath }));
        if (Number(verified.ContentLength) === stat.size) continue;
      } catch {}
    }
    {
      const mime = extension === '.mp3' ? 'audio/mpeg' : 'audio/mp4';
      const uploader = new Upload({
        client: s3,
        params: {
          Bucket: s3Config.bucket,
          Key: objectPath,
          Body: fs.createReadStream(track.file),
          ContentType: mime,
        },
      });
      await uploader.done();
      const verified = await s3.send(new HeadObjectCommand({ Bucket: s3Config.bucket, Key: objectPath }));
      if (Number(verified.ContentLength) !== stat.size) throw new Error(`S3 verification failed for ${objectPath}`);
      const asset = await supabase.from('sanctum_assets').upsert({
        user_id: user.id, media_id: mediaId, role: 'audio', bucket_id: `s3:${s3Config.bucket}`,
        object_path: objectPath, mime_type: mime, byte_size: stat.size,
        metadata: { ordinal, chapterIndex: track.chapterIndex, partIndex: track.partIndex, title: track.title, storageProvider: 's3' },
      }, { onConflict: 'bucket_id,object_path' });
      if (asset.error) throw asset.error;
      checkpoint.uploaded[key] = { bucketId: `s3:${s3Config.bucket}`, objectPath, bytes: stat.size, at: new Date().toISOString() };
      saveCheckpoint();
      console.log(`[${book.title}] ${ordinal + 1}/${tracks.length}`);
    }
    const unit = await supabase.from('sanctum_units').upsert({
      id: `${mediaId}:stream:${ordinal}`, media_id: mediaId, kind: 'episode', ordinal,
      title: track.partIndex ? `${track.title} · Part ${track.partIndex + 1}` : track.title,
      metadata: { objectPath, chapterIndex: track.chapterIndex, partIndex: track.partIndex },
    }, { onConflict: 'media_id,kind,ordinal' });
    if (unit.error) throw unit.error;
  }
}

(async () => {
  if (!s3Config.accessKeyId || !s3Config.secretAccessKey || !s3Config.bucket) {
    throw new Error('AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_BUCKET are required.');
  }
  await supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw error || new Error('Sign in to Sanctum first.');
  for (const [mediaId, book] of Object.entries(db.books || {})) {
    if (inferMediaKind(book) !== 'audiobook' || !Array.isArray(book.chapters) || !book.chapters.length) continue;
    await publishBook(data.user, mediaId, book);
  }
  console.log('All audiobook media is published.');
})().catch(error => {
  console.error('Audio publishing stopped:', error.message);
  process.exitCode = 1;
});
