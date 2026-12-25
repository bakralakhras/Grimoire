import { createClient } from 'npm:@supabase/supabase-js@2';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from 'npm:@aws-sdk/client-s3@3';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
type StoredObject = { bucketId: string; objectPath: string };

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const authorization = request.headers.get('Authorization');
  if (!authorization) return json({ error: 'Authentication required.' }, 401);
  const url = Deno.env.get('SUPABASE_URL') || '';
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') || '', {
    global: { headers: { Authorization: authorization } }, auth: { persistSession: false },
  });
  const { data: auth, error: authError } = await caller.auth.getUser();
  if (authError || !auth.user) return json({ error: 'Invalid session.' }, 401);
  let body: { mediaId?: string; cleanupOnly?: boolean };
  try { body = await request.json(); } catch { return json({ error: 'Invalid JSON.' }, 400); }
  const mediaId = body.mediaId ? String(body.mediaId) : null;
  if (mediaId && !body.cleanupOnly) {
    const { error } = await caller.rpc('sanctum_delete_media', { p_media_id: mediaId });
    if (error) return json({ error: error.message }, 400);
  }
  // The job payload is server-created. Clients can read their jobs but cannot
  // submit arbitrary object paths or mark a cleanup complete.
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '', { auth: { persistSession: false } });
  let query = admin.from('sanctum_media_deletions').select('*').eq('user_id', auth.user.id).order('created_at').limit(10);
  if (mediaId) query = query.eq('media_id', mediaId);
  else query = query.is('completed_at', null);
  const { data: jobs, error: jobsError } = await query;
  if (jobsError) return json({ error: jobsError.message }, 500);
  const bucket = Deno.env.get('AWS_BUCKET') || '';
  const s3 = new S3Client({ region: Deno.env.get('AWS_REGION') || 'us-east-1', credentials: {
    accessKeyId: Deno.env.get('AWS_ACCESS_KEY_ID') || '', secretAccessKey: Deno.env.get('AWS_SECRET_ACCESS_KEY') || '',
  } });
  const completed: string[] = [], failures: { mediaId: string; error: string }[] = [];
  for (const job of jobs || []) {
    try {
      const { data: membership, error: membershipError } = await admin.from('sanctum_library').select('deleted_at').eq('user_id', auth.user.id).eq('media_id', job.media_id).maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership?.deleted_at) throw Error('Deletion no longer matches the library.');
      const objects: StoredObject[] = [...job.objects];
      if (!bucket) throw Error('S3 media storage is not configured.');
      // Include unreferenced old revisions and uploads interrupted before their
      // database insert. Never list a whole bucket or a shared catalog prefix.
      let token: string | undefined;
      do {
        const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${auth.user.id}/${job.media_id}/`, ContinuationToken: token }));
        objects.push(...(page.Contents || []).flatMap(row => row.Key ? [{ bucketId: `s3:${bucket}`, objectPath: row.Key }] : []));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      const unique = [...new Map(objects.map(object => [`${object.bucketId}:${object.objectPath}`, object])).values()];
      const removable: StoredObject[] = [];
      // Legacy catalog objects can be shared. Preserve another active library's
      // files while removing this user's membership and references.
      for (let start = 0; start < unique.length; start += 100) {
        const batch = unique.slice(start, start + 100);
        const paths = batch.map(object => object.objectPath);
        const [assets, artwork] = await Promise.all([
          admin.from('sanctum_assets').select('user_id,bucket_id,object_path,media_id').in('object_path', paths),
          admin.from('sanctum_artwork').select('user_id,bucket_id,object_path,media_id').in('object_path', paths),
        ]);
        if (assets.error || artwork.error) throw assets.error || artwork.error;
        const protectedPaths = new Set<string>();
        for (const reference of [...(assets.data || []), ...(artwork.data || [])]) {
          if (reference.user_id === auth.user.id && reference.media_id === job.media_id) continue;
          const other = await admin.from('sanctum_library').select('media_id').eq('user_id', reference.user_id).eq('media_id', reference.media_id).is('deleted_at', null).maybeSingle();
          if (other.error) throw other.error;
          if (other.data) protectedPaths.add(`${reference.bucket_id}:${reference.object_path}`);
        }
        removable.push(...batch.filter(object => !protectedPaths.has(`${object.bucketId}:${object.objectPath}`)));
      }
      const buckets = new Map<string, string[]>();
      for (const object of removable) {
        const paths = buckets.get(object.bucketId) || []; paths.push(object.objectPath); buckets.set(object.bucketId, paths);
      }
      for (const [bucketId, paths] of buckets) for (let start = 0; start < paths.length; start += 1000) {
        const batch = paths.slice(start, start + 1000);
        if (bucketId.startsWith('s3:')) {
          if (bucketId !== `s3:${bucket}`) throw Error('The deletion references an unconfigured S3 bucket.');
          const result = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch.map(Key => ({ Key })), Quiet: true } }));
          if (result.Errors?.length) throw Error(`S3 could not delete ${result.Errors.length} files: ${result.Errors[0].Code}`);
        } else {
          const result = await admin.storage.from(bucketId || 'sanctum-media').remove(batch);
          if (result.error) throw result.error;
        }
      }
      for (const table of ['sanctum_assets', 'sanctum_artwork', 'sanctum_progress', 'sanctum_bookmarks']) {
        const result = await admin.from(table).delete().eq('user_id', auth.user.id).eq('media_id', job.media_id);
        if (result.error) throw result.error;
      }
      const [media, remaining] = await Promise.all([
        admin.from('sanctum_media').select('owner_id').eq('id',job.media_id).maybeSingle(),
        admin.from('sanctum_library').select('media_id').eq('media_id',job.media_id).is('deleted_at',null).limit(1),
      ]);
      if (media.error || remaining.error) throw media.error || remaining.error;
      if (media.data?.owner_id === auth.user.id && !remaining.data?.length) {
        const units = await admin.from('sanctum_units').delete().eq('media_id',job.media_id);
        if (units.error) throw units.error;
      }
      const result = await admin.from('sanctum_media_deletions').update({ completed_at: new Date().toISOString(), last_error: null }).eq('user_id', auth.user.id).eq('media_id', job.media_id);
      if (result.error) throw result.error;
      completed.push(job.media_id);
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String((cause as { message?: string })?.message || cause);
      failures.push({ mediaId: job.media_id, error });
      await admin.from('sanctum_media_deletions').update({ last_error: error, completed_at: null }).eq('user_id', auth.user.id).eq('media_id', job.media_id);
    }
  }
  return json({ ok: failures.length === 0, completed, failures });
});
