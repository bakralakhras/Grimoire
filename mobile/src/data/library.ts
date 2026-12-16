import { publishLibrary } from '@/data/library-events';
import { readCachedBooks, replaceCachedBooks } from '@/data/database';
import { flushQueuedProgress } from '@/data/progress-sync';
import { flushLibraryDeletions, reconcileLibraryDeletions, retryCloudMediaCleanup } from '@/data/library-deletions';
import { supabase } from '@/lib/supabase';
import { createAssetResolver } from '@/data/asset-urls';
import { resolveAudioPosition } from '@/lib/audio-position';
import { LibraryLoadResult, LibraryStatus, MediaKind, MobileBook } from '@/types/sanctum';

type LibraryRow = {
  media_id: string; status: LibraryStatus; favorite: boolean; deleted_at?: string | null;
  user_title: string | null; user_cover_path: string | null; updated_at: string; metadata?: { desktopManifest?: { assetPaths: string[]; contentRevision: string } };
};
type MediaRow = {
  id: string; kind: MediaKind; title: string; creator: string;
  description: string; cover_path: string | null; metadata: Record<string, unknown> | null;
};
type ProgressRow = {
  media_id: string; unit_index: number; fraction: number | null;
  client_updated_at?: string;
  position_ms: number; location_cfi: string | null; completed: boolean; playback_rate: number;
  metadata: Record<string, unknown> | null;
};
type AssetRow = {
  media_id: string; role: 'publication' | 'audio' | 'chapter' | 'cover';
  bucket_id: string; object_path: string; updated_at: string;
  byte_size?: number | null;
  metadata: Record<string, unknown> | null;
};
type ArtworkRow = {
  media_id: string; slot: string; object_path: string | null;
  storage_provider?: 'supabase' | 's3' | null; bucket_id?: string | null;
};

async function allRows<T>(query: { range: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }> }) {
  const data: T[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await query.range(offset, offset + 499);
    if (page.error) return { data: null, error: page.error };
    data.push(...(page.data || []));
    if (!page.data || page.data.length < 500) return { data, error: null };
  }
}
async function rowsForIds<T>(ids: string[], query: (batch: string[]) => { range: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }> }) {
  const data: T[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const result = await allRows(query(ids.slice(offset, offset + 100)));
    if (result.error) return { data: null, error: result.error };
    data.push(...(result.data || []));
  }
  return { data, error: null };
}
async function pullNormalized(userId: string) {
  const resolver = createAssetResolver();
  const signedAssetUrl = resolver.signOne;
  const { data: memberships, error: membershipError } = await allRows(supabase
    .from('sanctum_library')
    .select('media_id,status,favorite,user_title,user_cover_path,updated_at,metadata,deleted_at')
    .eq('user_id', userId)
    .order('media_id', { ascending: true }));
  if (membershipError) throw membershipError;
  const deleted = ((memberships || []) as LibraryRow[]).filter(row => row.deleted_at).map(row => row.media_id);
  if (!memberships?.length) return { books: [], warnings: [] as string[], deleted };

  const library = (memberships as LibraryRow[]).filter(row => !row.deleted_at && row.status !== 'archived');
  const ids = library.map((row) => row.media_id);
  const [{ data: media, error: mediaError }, { data: progress, error: progressError }, { data: assets, error: assetsError }] =
    await Promise.all([
      rowsForIds(ids, batch => supabase.from('sanctum_media')
        .select('id,kind,title,creator,description,cover_path,metadata').in('id', batch).order('id')),
      rowsForIds(ids, batch => supabase.from('sanctum_progress')
        .select('media_id,unit_index,position_ms,fraction,location_cfi,completed,playback_rate,metadata,client_updated_at')
        .eq('user_id', userId).in('media_id', batch).order('media_id')),
      rowsForIds(ids, batch => supabase.from('sanctum_assets')
        .select('media_id,role,bucket_id,object_path,updated_at,metadata,byte_size')
        .eq('user_id', userId).in('media_id', batch)
        .order('object_path', { ascending: true })),
    ]);
  if (mediaError) throw mediaError;
  if (progressError) throw progressError;
  if (assetsError) throw assetsError;

  const artworkV3 = await rowsForIds(ids, batch => supabase.from('sanctum_artwork')
    .select('media_id,slot,object_path,storage_provider,bucket_id').eq('user_id', userId).in('media_id', batch).order('media_id').order('slot'));
  let artworkRows = (artworkV3.data || []) as ArtworkRow[];
  let artworkError = artworkV3.error;
  if (['42703', 'PGRST204'].includes(artworkError?.code || '')) {
    const legacyArtwork = await rowsForIds(ids, batch => supabase.from('sanctum_artwork')
      .select('media_id,slot,object_path').eq('user_id', userId).in('media_id', batch).order('media_id').order('slot'));
    artworkRows = (legacyArtwork.data || []) as ArtworkRow[];
    artworkError = legacyArtwork.error;
  }
  if (artworkError && !['42P01', 'PGRST205'].includes(artworkError.code || '')) throw artworkError;
  const mediaById = new Map(((media ?? []) as MediaRow[]).map((row) => [row.id, row]));
  const progressById = new Map(((progress ?? []) as ProgressRow[]).map((row) => [row.media_id, row]));
  const assetsByMedia = new Map<string, AssetRow[]>();
  for (const asset of (assets ?? []) as AssetRow[]) {
    const current = assetsByMedia.get(asset.media_id) ?? [];
    current.push(asset);
    assetsByMedia.set(asset.media_id, current);
  }
  const { data: units, error: unitsError } = await rowsForIds(ids, batch => supabase
    .from('sanctum_units').select('media_id,ordinal').in('media_id', batch).order('id'));
  if (unitsError) throw unitsError;
  const totals = new Map<string, number>();
  for (const unit of (units ?? []) as { media_id: string; ordinal: number }[]) {
    totals.set(unit.media_id, Math.max(totals.get(unit.media_id) ?? 0, unit.ordinal + 1));
  }

  const items = await Promise.all(library.map(async (membership) => {
    const item = mediaById.get(membership.media_id);
    if (!item || !['book', 'audiobook', 'manhwa'].includes(item.kind)) return null;
    const manifest = membership.metadata?.desktopManifest;
    const storedReading = progressById.get(item.id);
    const reading = !manifest?.contentRevision || storedReading?.metadata?.contentRevision === manifest.contentRevision ? storedReading : undefined;
    const itemAssets = (assetsByMedia.get(item.id) ?? []).sort((a,b) => b.updated_at.localeCompare(a.updated_at)).filter(asset => !manifest || manifest.assetPaths.includes(asset.object_path));
    const coverAsset = itemAssets.find((asset) => asset.role === 'cover');
    const playableAsset = itemAssets.find((asset) =>
      item.kind === 'book'
        ? asset.role === 'publication'
        : item.kind === 'audiobook' && (asset.role === 'audio' || asset.role === 'chapter'),
    );
    const audioAssets = itemAssets
      .filter((asset) => asset.role === 'audio' || asset.role === 'chapter')
      .sort((left, right) => Number(left.metadata?.ordinal ?? 0) - Number(right.metadata?.ordinal ?? 0));
    let audioTracks: MobileBook['audioTracks'] = [];
    if (item.kind === 'audiobook' && audioAssets.length) {
      const urls = await resolver.signMany(audioAssets.map(asset => ({ bucketId: asset.bucket_id, objectPath: asset.object_path })));
      audioTracks = audioAssets.map((asset, index) => ({
        uri: urls[index] || '', bucketId: asset.bucket_id, objectPath: asset.object_path, updatedAt: asset.updated_at,
        title: String(asset.metadata?.title || `Chapter ${index + 1}`), ordinal: Number(asset.metadata?.ordinal ?? index),
        chapterIndex: Number(asset.metadata?.chapterIndex ?? index), partIndex: Number(asset.metadata?.partIndex ?? 0),
        startMs: asset.metadata?.startMs == null ? undefined : Number(asset.metadata.startMs),
        durationMs: asset.metadata?.durationMs == null ? undefined : Number(asset.metadata.durationMs),
      }));
    }

    const itemArtwork = artworkRows.filter(row => row.media_id === item.id);
    const artworkBySlot = new Map(itemArtwork.map(row => [row.slot, row]));
    const coverArtwork = artworkBySlot.get('cover');
    const coverPath = coverArtwork?.object_path || (manifest ? coverAsset?.object_path || (item.cover_path?.startsWith('http') ? item.cover_path : null) : membership.user_cover_path || item.cover_path || coverAsset?.object_path) || null;
    const coverBucket = coverArtwork?.bucket_id || coverAsset?.bucket_id || 'sanctum-media';
    const coverUri = await signedAssetUrl(coverPath, coverBucket);
    const [listCoverUri, shelfCoverUri, galleryCoverUri] = await Promise.all([
      artworkBySlot.get('list')?.object_path
        ? signedAssetUrl(artworkBySlot.get('list')!.object_path, artworkBySlot.get('list')?.bucket_id || 'sanctum-media')
        : coverUri,
      signedAssetUrl(artworkBySlot.get('shelf')?.object_path || null, artworkBySlot.get('shelf')?.bucket_id || 'sanctum-media'),
      artworkBySlot.get('gallery')?.object_path
        ? signedAssetUrl(artworkBySlot.get('gallery')!.object_path, artworkBySlot.get('gallery')?.bucket_id || 'sanctum-media')
        : coverUri,
    ]);
    const audioPosition = resolveAudioPosition(audioTracks, reading);
    const savedTrackIndex = audioPosition.trackIndex;
    const resolvedTrackOrdinal = audioTracks[savedTrackIndex]?.ordinal ?? 0;
    return {
      id: item.id, kind: item.kind,
      title: membership.user_title || item.title || 'Untitled',
      creator: item.creator || 'Unknown creator', description: item.description || '',
      coverUri, coverPath, listCoverUri, shelfCoverUri, galleryCoverUri,
      mediaUri: playableAsset
        ? await signedAssetUrl(playableAsset.object_path, playableAsset.bucket_id)
        : null,
      publicationAsset: playableAsset?.role === 'publication' ? {
        bucketId: playableAsset.bucket_id, objectPath: playableAsset.object_path,
        byteSize: Number(playableAsset.byte_size) || undefined,
      } : undefined,
      mediaRole: playableAsset?.role === 'publication'
        ? 'publication'
        : playableAsset?.role === 'audio' || playableAsset?.role === 'chapter'
          ? playableAsset.role
          : null,
      audioTracks,
      panelChapters: item.kind === 'manhwa' ? await Promise.all(itemAssets.filter(asset => asset.role === 'chapter')
        .sort((a, b) => Number(a.metadata?.ordinal || 0) - Number(b.metadata?.ordinal || 0))
        .map(async asset => ({ id: String(asset.metadata?.unitId || ''), ordinal: Number(asset.metadata?.ordinal || 0),
          title: String(asset.metadata?.title || 'Chapter'), uri: await signedAssetUrl(asset.object_path, asset.bucket_id),
          updatedAt: asset.updated_at, bucketId: asset.bucket_id, objectPath: asset.object_path,
        }))) : [],
      status: membership.status, favorite: membership.favorite,
      unitIndex: Number(reading?.metadata?.chapterIndex ?? reading?.unit_index ?? 0),
      trackOrdinal: resolvedTrackOrdinal,
      positionMs: item.kind === 'audiobook' ? audioPosition.positionMs : Number(reading?.position_ms ?? 0),
      totalUnits: item.kind === 'audiobook' && audioTracks.length
        ? new Set(audioTracks.map((track) => track.chapterIndex)).size
        : totals.get(item.id) ?? Math.max(0, Number(item.metadata?.chapterCount) || 0),
      fraction: item.kind === 'audiobook' ? audioPosition.fraction : reading?.fraction ?? null,
      overallFraction: item.kind === 'audiobook' && audioTracks.length
        ? Math.max(0, Math.min(1, (
            savedTrackIndex
            + Math.max(0, Math.min(1, Number(audioPosition.fraction ?? 0)))
          ) / audioTracks.length))
        : item.kind === 'manhwa' && (totals.get(item.id) || Number(item.metadata?.chapterCount))
          ? Math.max(0, Math.min(1, ((reading?.unit_index || 0) + (reading?.fraction || 0)) / (totals.get(item.id) || Number(item.metadata?.chapterCount))))
          : reading?.fraction ?? null,
      playbackRate: Number(reading?.playback_rate || 1),
      completed: reading?.completed ?? false,
      locationCfi: reading?.location_cfi ?? null,
      updatedAt: membership.updated_at,
      mediaUpdatedAt: playableAsset?.updated_at || null,
      contentRevision: manifest?.contentRevision || null,
      assetPaths: manifest?.assetPaths || [],
      lastPlayedAt: reading?.client_updated_at,
    } satisfies MobileBook;
  }));
  const confirmation = await allRows(supabase.from('sanctum_library').select('media_id,updated_at,deleted_at,status,metadata')
    .eq('user_id', userId).order('media_id'));
  if (confirmation.error) throw confirmation.error;
  const signature = (rows: Pick<LibraryRow,'media_id'|'deleted_at'|'status'|'metadata'>[]) => JSON.stringify(rows.map(row => [row.media_id,row.deleted_at,row.status === 'archived',
    row.metadata?.desktopManifest?.contentRevision,row.metadata?.desktopManifest?.assetPaths]));
  if (signature(memberships as LibraryRow[]) !== signature(confirmation.data || [])) throw new Error('Library changed during sync. Refreshing the latest revision.');
  return { books: items.filter((value): value is NonNullable<typeof value> => value !== null), warnings: [...resolver.warnings], deleted };
}

export async function refreshAudioTracks(book: MobileBook) {
  if (book.kind !== 'audiobook' || !book.audioTracks.length) return book;
  const resolver = createAssetResolver();
  const urls = await resolver.signMany(book.audioTracks.map(track => ({ bucketId: track.bucketId, objectPath: track.objectPath })));
  const audioTracks = book.audioTracks.map((track, index) => ({
    ...track,
    uri: urls[index] || track.uri,
  }));
  return { ...book, audioTracks };
}

async function loadAllBooks(userId: string, kind?: MediaKind): Promise<LibraryLoadResult> {
  try {
    const { data: auth, error: authError } = await supabase.auth.getSession();
    if (authError || auth.session?.user.id !== userId) throw new Error('Sign in again when connected to resume cloud sync. Your saved library is available.');
    const deletionWarning = await flushLibraryDeletions(userId);
    await flushQueuedProgress(userId);
    let remote: Awaited<ReturnType<typeof pullNormalized>> | undefined;
    for (let attempt = 0; ; attempt++) {
      try { remote = await pullNormalized(userId); break; }
      catch (error) {
        if (attempt >= 2 || !(error instanceof Error) || !error.message.startsWith('Library changed during sync.')) throw error;
      }
    }
    let all = remote.books
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const cached = await readCachedBooks(userId);
    for (const book of all) {
      const local = cached.find(item => item.id === book.id && item.kind === book.kind);
      if (local && local.contentRevision === book.contentRevision) {
        if (!book.mediaUri && book.mediaRole === 'publication' && book.mediaUpdatedAt === local.mediaUpdatedAt) book.mediaUri = local.mediaUri;
        if (!book.coverUri && book.coverPath && book.coverPath === local.coverPath) book.coverUri = local.coverUri;
        book.audioTracks = book.audioTracks.map(track => ({ ...track, uri: track.uri || local.audioTracks?.find(old => old.bucketId === track.bucketId && old.objectPath === track.objectPath)?.uri || '' }));
        book.panelChapters = book.panelChapters?.map(chapter => ({ ...chapter, uri: chapter.uri || local.panelChapters?.find(old =>
          old.bucketId === chapter.bucketId && old.objectPath === chapter.objectPath && old.updatedAt === chapter.updatedAt)?.uri || null }));
      }
      if (local?.contentRevision === book.contentRevision && local?.lastPlayedAt && local.lastPlayedAt > (book.lastPlayedAt || '')) {
        Object.assign(book, { lastPlayedAt: local.lastPlayedAt, unitIndex: local.unitIndex, trackOrdinal: local.trackOrdinal, positionMs: local.positionMs, fraction: local.fraction, overallFraction: local.overallFraction, playbackRate: local.playbackRate, locationCfi: local.locationCfi, status: local.status, completed: local.completed });
      }
    }
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getSession();
    if (currentAuthError || currentAuth.session?.user.id !== userId) throw new Error('Cloud sign-in changed during sync. Keeping the saved collection.');
    const hidden = await reconcileLibraryDeletions(userId, remote.deleted, cached.filter(book => !all.some(item => item.id === book.id)).map(book => book.id));
    all = all.filter(book => !hidden.has(book.id));
    await replaceCachedBooks(userId, all);
    publishLibrary({ userId, books: all });
    if (remote.deleted.length) void retryCloudMediaCleanup(userId).catch(() => undefined);
    return { books: all.filter((item) => !kind || item.kind === kind), source: 'cloud', warning: deletionWarning || remote.warnings.slice(0, 2).join(' ') || null };
  } catch (error) {
    const books = await readCachedBooks(userId, kind);
    const detail = error instanceof Error ? error.message : String((error as { message?: string })?.message || 'The collection could not be reached.');
    return {
      books, source: 'cache',
      warning: books.length
        ? `Showing the saved collection. ${detail}`
        : detail,
    };
  }
}

const pulls = new Map<string, Promise<LibraryLoadResult>>();
export async function loadBooks(userId: string, kind?: MediaKind): Promise<LibraryLoadResult> {
  let pending = pulls.get(userId);
  if (!pending) {
    pending = loadAllBooks(userId).finally(() => { pulls.delete(userId); });
    pulls.set(userId, pending);
  }
  const result = await pending;
  return { ...result, books: result.books.filter(book => !kind || book.kind === kind) };
}
