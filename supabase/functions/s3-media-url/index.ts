import { createClient } from 'npm:@supabase/supabase-js@2';
import { GetObjectCommand, S3Client } from 'npm:@aws-sdk/client-s3@3';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner@3';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};

type RequestedObject = { bucketId?: string; objectPath?: string };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization) return json({ error: 'Authentication required.' }, 401);

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') || '',
    Deno.env.get('SUPABASE_ANON_KEY') || '',
    { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } },
  );
  const { data: userResult, error: userError } = await supabase.auth.getUser();
  if (userError || !userResult.user) return json({ error: 'Invalid session.' }, 401);

  let payload: { objects?: RequestedObject[] };
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const configuredBucket = Deno.env.get('AWS_BUCKET') || '';
  if (!configuredBucket) return json({ error: 'Media storage has not been configured.' }, 503);
  const objects = (Array.isArray(payload.objects) ? payload.objects : [])
    .map((item) => ({ bucketId: String(item.bucketId || ''), objectPath: String(item.objectPath || '') }))
    .filter((item) => item.bucketId === `s3:${configuredBucket}` && item.objectPath.length > 0)
    .slice(0, 100);
  if (!objects.length) return json({ error: 'No valid S3 objects requested.' }, 400);

  const paths = [...new Set(objects.map((item) => item.objectPath))];
  const [{ data: assets, error: assetsError }, { data: artwork, error: artworkError }, { data: appearance, error: appearanceError }] = await Promise.all([
    supabase.from('sanctum_assets')
      .select('object_path,media_id')
      .eq('user_id', userResult.user.id)
      .eq('bucket_id', `s3:${configuredBucket}`)
      .in('object_path', paths),
    supabase.from('sanctum_artwork')
      .select('object_path,media_id')
      .eq('user_id', userResult.user.id)
      .eq('storage_provider', 's3')
      .eq('bucket_id', `s3:${configuredBucket}`)
      .in('object_path', paths),
    supabase.from('sanctum_preferences').select('value')
      .eq('user_id', userResult.user.id).eq('namespace', 'desktop-appearance').maybeSingle(),
  ]);
  if (assetsError) return json({ error: assetsError.message }, 400);
  if (artworkError) return json({ error: artworkError.message }, 400);
  if (appearanceError) return json({ error: appearanceError.message }, 400);
  const mediaIds = [...new Set([...(assets || []), ...(artwork || [])].map(row => row.media_id))];
  const memberships = mediaIds.length ? await supabase.from('sanctum_library').select('media_id,metadata')
    .eq('user_id', userResult.user.id).is('deleted_at', null).in('media_id', mediaIds) : { data: [], error: null };
  if (memberships.error) return json({ error: memberships.error.message }, 400);
  const active = new Map((memberships.data || []).map(row => [row.media_id,row.metadata?.desktopManifest]));

  const appearancePaths = ['nocturne', 'ethereal'].flatMap(mode => {
    const background = appearance?.value?.themes?.[mode]?.background;
    return background?.bucketId === `s3:${configuredBucket}`
      && background.objectPath?.startsWith(`${userResult.user.id}/appearance/`)
      ? [background.objectPath] : [];
  });

  const allowed = new Set([
    ...(assets || []).filter(row => active.has(row.media_id) && (!active.get(row.media_id) || active.get(row.media_id).assetPaths?.includes(row.object_path))).map(row => row.object_path),
    ...(artwork || []).filter(row => active.has(row.media_id)).map(row => row.object_path),
    ...appearancePaths,
  ]);
  const accessKeyId = Deno.env.get('AWS_ACCESS_KEY_ID');
  const secretAccessKey = Deno.env.get('AWS_SECRET_ACCESS_KEY');
  if (!accessKeyId || !secretAccessKey) return json({ error: 'S3 signing is not configured.' }, 503);

  const s3 = new S3Client({
    region: Deno.env.get('AWS_REGION') || 'us-east-1',
    credentials: { accessKeyId, secretAccessKey },
  });
  const urls = await Promise.all(objects.filter((item) => allowed.has(item.objectPath)).map(async (item) => ({
    ...item,
    url: await getSignedUrl(s3, new GetObjectCommand({ Bucket: configuredBucket, Key: item.objectPath }), { expiresIn: 60 * 60 * 6 }),
  })));
  return json({ urls, expiresIn: 60 * 60 * 6 });
});
