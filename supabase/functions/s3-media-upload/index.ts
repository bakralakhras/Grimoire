import { createClient } from 'npm:@supabase/supabase-js@2.111.0';
import { HeadObjectCommand, PutObjectCommand, S3Client } from 'npm:@aws-sdk/client-s3@3.1029.0';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner@3.1029.0';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const authorization = request.headers.get('Authorization');
  if (!authorization) return json({ error: 'Authentication required.' }, 401);
  const client = createClient(Deno.env.get('SUPABASE_URL') || '', Deno.env.get('SUPABASE_ANON_KEY') || '', {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  });
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user) return json({ error: 'Invalid session.' }, 401);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Invalid upload request.' }, 400); }
  const objectPath = String(body.objectPath || ''), contentType = String(body.contentType || '');
  const byteSize = Number(body.byteSize), checksum = String(body.checksum || '');
  const parts = objectPath.split('/');
  if (parts[0] !== auth.user.id || parts.some(part => !part || part === '.' || part === '..' || !/^[a-zA-Z0-9._ -]+$/.test(part))
    || objectPath.length > 1024 || !Number.isSafeInteger(byteSize) || byteSize < 1 || byteSize > 512 * 1024 * 1024
    || !/^[A-Za-z0-9+/]{43}=$/.test(checksum) || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(contentType)) {
    return json({ error: 'Invalid upload path, size, or checksum.' }, 400);
  }
  if (parts[1] === 'appearance') {
    if (parts.length !== 3 || !/^[a-f0-9]{64}\.webp$/.test(parts[2]) || contentType !== 'image/webp') return json({ error: 'Invalid appearance upload.' }, 400);
  } else {
    if (!['artwork', 'revisions'].includes(parts[2]) || parts.length < 5) return json({ error: 'Invalid media upload.' }, 400);
    const [media, membership] = await Promise.all([
      client.from('sanctum_media').select('id').eq('id', parts[1]).eq('owner_id', auth.user.id).maybeSingle(),
      client.from('sanctum_library').select('media_id').eq('media_id', parts[1]).eq('user_id', auth.user.id).is('deleted_at', null).maybeSingle(),
    ]);
    if (media.error || membership.error) return json({ error: 'Could not authorize this title.' }, 400);
    if (!media.data || !membership.data) return json({ error: 'This title is not available for upload.' }, 403);
  }
  const bucket = Deno.env.get('AWS_BUCKET'), accessKeyId = Deno.env.get('AWS_ACCESS_KEY_ID'), secretAccessKey = Deno.env.get('AWS_SECRET_ACCESS_KEY');
  if (!bucket || !accessKeyId || !secretAccessKey) return json({ error: 'Cloud storage is not configured.' }, 503);
  const s3 = new S3Client({ region: Deno.env.get('AWS_REGION') || 'us-east-1', credentials: { accessKeyId, secretAccessKey } });
  try {
    const [uploadUrl, verifyUrl] = await Promise.all([
      getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: objectPath, ContentType: contentType, ContentLength: byteSize, ChecksumSHA256: checksum }), { expiresIn: 300, unhoistableHeaders: new Set(['x-amz-checksum-sha256']) }),
      getSignedUrl(s3, new HeadObjectCommand({ Bucket: bucket, Key: objectPath }), { expiresIn: 300 }),
    ]);
    return json({ uploadUrl, verifyUrl, objectPath, bucketId: `s3:${bucket}`, headers: { 'Content-Type': contentType, 'x-amz-checksum-sha256': checksum } });
  } catch { return json({ error: 'Could not prepare the upload.' }, 503); }
});
