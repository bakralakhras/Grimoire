import { supabase } from '@/lib/supabase';

type Asset = { bucketId: string; objectPath: string };
export type PublicationAsset = Asset & { byteSize?: number };
const identity = (asset: Asset) => `${asset.bucketId}:${asset.objectPath}`;

export async function resolvePublicationDownload(userId: string, mediaId: string, updatedAt?: string | null, known?: PublicationAsset, client = supabase) {
  let asset = known;
  if (!asset) {
    let query = client.from('sanctum_assets').select('bucket_id,object_path,byte_size')
      .eq('user_id', userId).eq('media_id', mediaId).eq('role', 'publication');
    if (updatedAt) query = query.eq('updated_at', updatedAt);
    const { data, error } = await query.order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw Error(error.message || 'Could not refresh this EPUB download.');
    if (!data) throw Error('This EPUB is still waiting to sync from desktop. Refresh your library and retry.');
    asset = { bucketId: data.bucket_id, objectPath: data.object_path, byteSize: Number(data.byte_size) || undefined };
  }
  const resolver = createAssetResolver(client);
  const uri = await resolver.signOne(asset.objectPath, asset.bucketId);
  if (!uri) throw Error([...resolver.warnings][0] || 'Could not authorize this EPUB. Reconnect device sync and retry.');
  return { uri, expectedSize: asset.byteSize };
}

export async function freshAudioUri(track: Asset & { uri: string }, client = supabase, now = Date.now()) {
  let expires = Infinity;
  try {
    const uri = new URL(track.uri), date = uri.searchParams.get('X-Amz-Date');
    if (date && /^\d{8}T\d{6}Z$/.test(date)) {
      const started = Date.parse(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T${date.slice(9,11)}:${date.slice(11,13)}:${date.slice(13,15)}Z`);
      expires = started + Number(uri.searchParams.get('X-Amz-Expires') || 0) * 1000;
    }
  } catch { expires = 0; }
  if (track.uri && expires > now + 60000) return track.uri;
  const resolver = createAssetResolver(client);
  const uri = await resolver.signOne(track.objectPath, track.bucketId);
  if (!uri) throw Error([...resolver.warnings][0] || 'Refresh your library to reconnect this audio.');
  return uri;
}

export function createAssetResolver(client = supabase) {
  const warnings = new Set<string>();
  const cache = new Map<string, string>();
  const report = async (error: { message?: string; context?: Response } | null) => {
    let message = error?.message || 'The server did not authorize a file.';
    try { const body = await error?.context?.json(); if (body?.error) message = String(body.error); } catch {}
    warnings.add(`Media sync needs attention: ${message}`);
  };
  const signMany = async (assets: Asset[]) => {
    const pending = [...new Map(assets.map(asset => [identity(asset), asset])).values()].filter(asset => !cache.has(identity(asset)));
    const s3 = pending.filter(asset => asset.bucketId.startsWith('s3:'));
    // The signing endpoint accepts at most 100 objects. Long audiobooks need
    // multiple batches, otherwise later chapters silently disappear.
    for (let offset = 0; offset < s3.length; offset += 100) {
      const batch = s3.slice(offset, offset + 100);
      const { data, error } = await client.functions.invoke('s3-media-url', { body: { objects: batch } });
      if (error) { await report(error); continue; }
      for (const value of data?.urls || []) if (value.url) cache.set(identity(value), value.url);
      if (batch.some(asset => !cache.has(identity(asset)))) await report(null);
    }
    const buckets = new Set(pending.filter(asset => !asset.bucketId.startsWith('s3:')).map(asset => asset.bucketId));
    for (const bucket of buckets) {
      const batch = pending.filter(asset => asset.bucketId === bucket);
      const { data, error } = await client.storage.from(bucket).createSignedUrls(batch.map(asset => asset.objectPath), 21600);
      if (error) { await report(error); continue; }
      for (const [index, value] of (data || []).entries()) {
        if (value.signedUrl) cache.set(identity(batch[index]), value.signedUrl);
        else await report({ message: value.error || 'A stored file is unavailable.' });
      }
    }
    return assets.map(asset => cache.get(identity(asset)) || null);
  };
  const signOne = async (path: string | null, bucket = 'sanctum-media') => {
    if (!path) return null;
    if (/^(https?:|file:|content:|data:)/i.test(path)) return path;
    const objectPath = path.replace(/^\/+/, '').replace(/^sanctum-media\//i, '');
    return (await signMany([{ bucketId: bucket, objectPath }]))[0];
  };
  return { signMany, signOne, warnings };
}
