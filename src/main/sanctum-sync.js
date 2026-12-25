const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const { inferMediaKind, assertMediaKind, ARTWORK_SLOTS } = require('../media-contract');

function numberOr(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeClientTimestamp(value) {
  const parsed = new Date(value || Date.now());
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

function portableArtworkPath(value) {
  const candidate = typeof value === 'string' ? value.trim() : '';
  // Filesystem paths belong to the device, never to a cloud media record.
  if (!candidate || /^(?:[a-z]:[\\/]|file:|\\\\|\/)/i.test(candidate)) return null;
  return candidate;
}

function normalizeProgressOperation(operation = {}) {
  const mediaId = String(operation.mediaId ?? operation.media_id ?? operation.bookId ?? operation.book_id ?? '').trim();
  if (!mediaId) return null;
  const unitIndex = Math.max(0, Math.trunc(numberOr(
    operation.unitIndex ?? operation.unit_index ?? operation.chapterIndex ?? operation.chapter_index,
    0,
  )));
  const positionMs = Math.max(0, Math.round(numberOr(
    operation.positionMs ?? operation.position_ms,
    numberOr(operation.position, 0) * 1000,
  )));
  const fractionValue = operation.fraction ?? operation.percentage ?? operation.progress;
  const fraction = fractionValue == null || fractionValue === ''
    ? null
    : clamp(numberOr(fractionValue, 0), 0, 1);
  const playbackRate = clamp(numberOr(
    operation.playbackRate ?? operation.playback_rate ?? operation.speed,
    1,
  ), 0.25, 4);

  return {
    mediaId,
    mediaKind: inferMediaKind(operation),
    mediaTitle: String(operation.mediaTitle ?? operation.media_title ?? operation.bookTitle ?? operation.book_title ?? 'Untitled').trim() || 'Untitled',
    creator: String(operation.creator ?? operation.author ?? '').trim(),
    description: String(operation.description ?? '').trim(),
    coverPath: portableArtworkPath(operation.coverPath ?? operation.cover_path),
    backdropPath: portableArtworkPath(operation.backdropPath ?? operation.backdrop_path),
    externalIds: operation.externalIds && typeof operation.externalIds === 'object'
      ? operation.externalIds
      : (operation.external_ids && typeof operation.external_ids === 'object' ? operation.external_ids : {}),
    unitId: operation.unitId ?? operation.unit_id ?? null,
    unitIndex,
    positionMs,
    locationCfi: operation.locationCfi ?? operation.location_cfi ?? operation.cfi ?? null,
    fraction,
    playbackRate,
    completed: Boolean(operation.completed),
    deviceId: operation.deviceId ?? operation.device_id ?? null,
    clientUpdatedAt: normalizeClientTimestamp(operation.clientUpdatedAt ?? operation.client_updated_at ?? operation.updatedAt ?? operation.updated_at),
    metadata: operation.metadata && typeof operation.metadata === 'object' ? operation.metadata : {},
  };
}

function progressRowToLegacy(row = {}, units = []) {
  const metadata = row.metadata || {};
  const partRelative = metadata.positionBasis === 'part' || (metadata.player === 'sanctum-android' && metadata.positionBasis !== 'chapter');
  const unit = units.find(item => item.media_id === row.media_id && (metadata.trackOrdinal != null
    ? Number(item.ordinal) === Number(metadata.trackOrdinal) : item.id === row.unit_id));
  const preceding = unit ? units.filter(item => item.media_id === row.media_id && item.metadata?.chapterIndex === unit.metadata?.chapterIndex
    && Number(item.metadata?.partIndex) < Number(unit.metadata?.partIndex)) : [];
  const measuredOffset = unit && preceding.length === Number(unit.metadata?.partIndex) && preceding.every(item => Number(item.duration_ms) > 0)
    ? preceding.reduce((sum, item) => sum + Number(item.duration_ms), 0) : null;
  const offsetMs = metadata.chapterOffsetMs ?? unit?.metadata?.startMs ?? measuredOffset ?? Math.max(0, numberOr(unit?.metadata?.partIndex, 0)) * 900000;
  const rawMs = Math.max(0, numberOr(row.position_ms, 0));
  const chapterMs = partRelative ? metadata.chapterPositionMs == null
    ? rawMs + Math.max(0, numberOr(offsetMs, 0)) : Math.max(0, numberOr(metadata.chapterPositionMs, rawMs)) : rawMs;
  return {
    bookId: String(row.media_id || ''),
    unitId: row.unit_id || null,
    chapterIndex: Math.max(0, Math.trunc(numberOr(row.unit_index, 0))),
    position: chapterMs / 1000,
    speed: clamp(numberOr(row.playback_rate, 1), 0.25, 4),
    updatedAt: row.client_updated_at || row.server_updated_at || new Date(0).toISOString(),
    cfi: row.location_cfi || null,
    fraction: row.fraction == null ? null : clamp(numberOr(row.fraction, 0), 0, 1),
    completed: Boolean(row.completed),
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {},
    serverUpdatedAt: row.server_updated_at || null,
    deviceId: row.device_id || null,
  };
}

async function pullAllRows(query) {
  const rows = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await query.range(start, start + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 500) return rows;
  }
}

function isSchemaUnavailable(error) {
  const code = String(error?.code || '');
  const message = String(error?.message || error || '');
  return code === '42P01'
    || code === 'PGRST202'
    || code === 'PGRST205'
    || /sanctum_(media|library|progress|bookmarks|preferences).*does not exist/i.test(message)
    || /could not find.*sanctum_/i.test(message);
}

function atomicWriteJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function loadOrCreateDeviceId(filePath) {
  try {
    const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (/^[0-9a-f-]{36}$/i.test(String(existing?.id || ''))) return existing.id;
  } catch {}
  const id = crypto.randomUUID();
  atomicWriteJson(filePath, { id, createdAt: new Date().toISOString() });
  return id;
}

class SanctumSync {
  constructor({ supabase, getUser, getLocalMedia, deviceId, onProgress = () => {}, log = () => {} }) {
    this.supabase = supabase;
    this.getUser = getUser;
    this.getLocalMedia = getLocalMedia;
    this.deviceId = deviceId;
    this.log = log;
    this.available = null;
    this.onProgress = onProgress;
    this.progressChannel = null;
  }

  async probe({ force = false } = {}) {
    if (!this.supabase || !this.getUser()?.id) return false;
    if (!force && this.available != null) return this.available;
    const { error } = await this.supabase
      .from('sanctum_progress')
      .select('media_id')
      .limit(1);
    if (!error) {
      this.available = true;
      return true;
    }
    if (isSchemaUnavailable(error)) {
      this.available = false;
      return false;
    }
    throw error;
  }

  async registerDevice({ name = '', platform = process.platform, appVersion = '' } = {}) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const user = this.getUser();
    const { error } = await this.supabase.from('sanctum_devices').upsert({
      id: this.deviceId,
      user_id: user.id,
      name,
      platform,
      app_version: appVersion,
      last_seen_at: new Date().toISOString(),
    }, { onConflict: 'user_id,id' });
    if (error) throw error;
    this.watchProgress();
    return { ok: true };
  }

  stopProgressWatch() {
    if (this.progressChannel) void this.supabase.removeChannel(this.progressChannel);
    this.progressChannel = null;
  }

  watchProgress() {
    this.stopProgressWatch();
    const owner = this.getUser()?.id;
    if (!owner || typeof this.supabase.channel !== 'function') return;
    this.progressChannel = this.supabase.channel(`desktop-progress:${owner}:${this.deviceId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sanctum_progress', filter: `user_id=eq.${owner}` }, () => {
        if (this.getUser()?.id === owner) this.onProgress();
      }).subscribe();
  }

  normalizeOperation(operation = {}) {
    const id = operation.mediaId || operation.media_id || operation.bookId || operation.book_id;
    const local = this.getLocalMedia?.(id);
    const mediaKind = local ? inferMediaKind(local) : inferMediaKind(operation);
    if (operation.mediaKind || operation.media_kind || operation.mediaType || operation.media_type || operation.kind) {
      assertMediaKind(id, mediaKind, inferMediaKind(operation));
    }
    return normalizeProgressOperation({ ...operation, mediaKind });
  }

  async ensureMediaAndLibrary(progress, { updateStatus = false, restoreLibrary = false } = {}) {
    const user = this.getUser();
    const local = this.getLocalMedia?.(progress.mediaId) || {};
    const mediaKind = inferMediaKind({ ...local, ...progress });
    const title = String(local.title || progress.mediaTitle || 'Untitled').trim() || 'Untitled';
    const creator = String(local.author || local.creator || progress.creator || '').trim();

    const { data: existing, error: findError } = await this.supabase
      .from('sanctum_media')
      .select('id,kind')
      .eq('id', progress.mediaId)
      .maybeSingle();
    if (findError) throw findError;
    assertMediaKind(progress.mediaId, existing?.kind, mediaKind);
    if (!existing) {
      const { error: mediaError } = await this.supabase.from('sanctum_media').insert({
        id: progress.mediaId,
        owner_id: user.id,
        kind: mediaKind,
        title,
        creator,
        description: progress.description,
        cover_path: progress.coverPath,
        backdrop_path: progress.backdropPath,
        external_ids: progress.externalIds,
        visibility: 'private',
        metadata: {
          source: 'desktop',
          legacyCatalogId: local.sourceCatalogId || local.catalogId || null,
          ...progress.metadata,
        },
      });
      if (mediaError) {
        if (mediaError.code !== '23505') throw mediaError;
        // Re-read a concurrent insert before attaching state to its identity.
        const { data: raced, error: raceError } = await this.supabase.from('sanctum_media')
          .select('id,kind').eq('id', progress.mediaId).maybeSingle();
        if (raceError) throw raceError;
        if (!raced) throw mediaError;
        assertMediaKind(progress.mediaId, raced.kind, mediaKind);
      }
    }

    const { data: libraryEntry, error: libraryFindError } = await this.supabase
      .from('sanctum_library')
      .select('media_id,deleted_at')
      .eq('user_id', user.id)
      .eq('media_id', progress.mediaId)
      .maybeSingle();
    if (libraryFindError) throw libraryFindError;

    const started = progress.unitIndex > 0 || progress.positionMs > 0 || Number(progress.fraction) > 0;
    if (!libraryEntry) {
      const { error: libraryInsertError } = await this.supabase.from('sanctum_library').insert({
        user_id: user.id,
        media_id: progress.mediaId,
        status: progress.completed ? 'completed' : (started ? 'in_progress' : 'unstarted'),
        updated_at: progress.clientUpdatedAt,
        deleted_at: null,
        metadata: { desktopManifest: { version: 1, assetPaths: [], contentRevision: null } },
      });
      if (libraryInsertError && libraryInsertError.code !== '23505') throw libraryInsertError;
    } else if (libraryEntry.deleted_at && !restoreLibrary) {
      const error = new Error('This title was removed on desktop.'); error.permanent = true; throw error;
    } else if (updateStatus || restoreLibrary) {
      const { error: libraryUpdateError } = await this.supabase
        .from('sanctum_library')
        .update({
          ...(updateStatus ? { status: progress.completed ? 'completed' : (started ? 'in_progress' : 'unstarted') } : {}),
          ...(restoreLibrary ? { deleted_at: null } : {}),
        })
        .eq('user_id', user.id)
        .eq('media_id', progress.mediaId);
      if (libraryUpdateError) throw libraryUpdateError;
    }
  }

  async pushProgress(operation) {
    const progress = this.normalizeOperation({
      ...operation,
      deviceId: operation?.deviceId || this.deviceId,
    });
    if (!progress) return { ok: false, permanent: true, error: 'Invalid media progress payload.' };
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };

    await this.ensureMediaAndLibrary(progress);
    const { data: membership, error: membershipError } = await this.supabase.from('sanctum_library').select('metadata').eq('user_id', this.getUser().id).eq('media_id', progress.mediaId).maybeSingle();
    if (membershipError) throw membershipError;
    const revision = membership?.metadata?.desktopManifest?.contentRevision;
    progress.metadata = { ...progress.metadata, positionBasis: progress.metadata.positionBasis || 'chapter' };
    if (revision && !Object.prototype.hasOwnProperty.call(progress.metadata,'contentRevision')) progress.metadata = { ...progress.metadata, contentRevision: revision };
    const { data, error } = await this.supabase.rpc('sanctum_upsert_progress', {
      p_media_id: progress.mediaId,
      p_unit_id: progress.unitId,
      p_unit_index: progress.unitIndex,
      p_position_ms: progress.positionMs,
      p_location_cfi: progress.locationCfi,
      p_fraction: progress.fraction,
      p_playback_rate: progress.playbackRate,
      p_completed: progress.completed,
      p_device_id: progress.deviceId,
      p_client_updated_at: progress.clientUpdatedAt,
      p_metadata: progress.metadata,
    });
    if (error) throw error;
    let units = [];
    if (data && data.metadata?.positionBasis === 'part' && data.metadata?.chapterPositionMs == null) {
      units = await pullAllRows(this.supabase.from('sanctum_units').select('*').eq('media_id', data.media_id).order('ordinal'));
    }
    return { ok: true, progress: data ? progressRowToLegacy(data, units) : null };
  }

  async pushLibraryItem(operation = {}) {
    const progress = this.normalizeOperation(operation);
    if (!progress) return { ok: false, permanent: true, error: 'Invalid library item payload.' };
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    await this.ensureMediaAndLibrary(progress);
    const user = this.getUser();
    const { data: existing, error: findError } = await this.supabase
      .from('sanctum_media')
      .select('owner_id,kind,metadata')
      .eq('id', progress.mediaId)
      .maybeSingle();
    if (findError) throw findError;
    if (existing?.owner_id === user.id) {
      const { error: updateError } = await this.supabase
        .from('sanctum_media')
        .update({
          title: progress.mediaTitle,
          creator: progress.creator,
          description: progress.description,
          ...(progress.coverPath ? { cover_path: progress.coverPath } : {}),
          ...(progress.backdropPath ? { backdrop_path: progress.backdropPath } : {}),
          external_ids: progress.externalIds,
          metadata: {
            ...(existing.metadata || {}),
            ...progress.metadata,
          },
        })
        .eq('id', progress.mediaId)
        .eq('owner_id', user.id);
      if (updateError) throw updateError;
    }
    const { error: libraryError } = await this.supabase.from('sanctum_library').update({ user_title: progress.mediaTitle })
      .eq('user_id', user.id).eq('media_id', progress.mediaId);
    if (libraryError) throw libraryError;
    return { ok: true };
  }

  async prepareDesktopMedia(mediaId) {
    const userId = this.getUser().id;
    const { data: membership, error } = await this.supabase.from('sanctum_library').select('metadata').eq('user_id', userId).eq('media_id', mediaId).single();
    if (error) throw error;
    if (membership.metadata?.desktopManifest) return;
    const assets = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error: assetsError } = await this.supabase.from('sanctum_assets').select('object_path').eq('user_id', userId).eq('media_id', mediaId).order('id').range(offset, offset + 499);
      if (assetsError) throw assetsError;
      assets.push(...(data || []));
      if (!data || data.length < 500) break;
    }
    const { error: updateError } = await this.supabase.from('sanctum_library').update({ metadata: { ...membership.metadata,
      desktopManifest: { version: 1, assetPaths: (assets || []).map(asset => asset.object_path), contentRevision: null },
    } }).eq('user_id', userId).eq('media_id', mediaId);
    if (updateError) throw updateError;
  }

  async commitDesktopMedia(mediaId, units, assetPaths, contentRevision) {
    const { error } = await this.supabase.rpc('sanctum_commit_desktop_media', { p_media_id: mediaId, p_units: units, p_asset_paths: assetPaths, p_content_revision: contentRevision });
    if (error) throw error;
    return { ok: true };
  }

  async removeLibraryItem(mediaId) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const id = String(mediaId || '').trim();
    if (!id) return { ok: false, permanent: true, error: 'A media id is required.' };
    const { error } = await this.supabase.rpc('sanctum_delete_media', { p_media_id: id });
    if (error) throw error;
    const { data, error: cleanupError } = await this.supabase.functions.invoke('s3-media-delete', { body: { mediaId: id } });
    if (cleanupError) throw cleanupError;
    if (!data?.ok) throw Error(data?.failures?.[0]?.error || 'Cloud file deletion is waiting to retry.');
    return { ok: true };
  }

  async pushUnits(mediaId, units = []) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const id = String(mediaId || '').trim();
    if (!id || !Array.isArray(units)) {
      return { ok: false, permanent: true, error: 'Valid media units are required.' };
    }

    const { data: existingRows, error: existingError } = await this.supabase
      .from('sanctum_units')
      .select('id,kind,ordinal')
      .eq('media_id', id);
    if (existingError) throw existingError;
    const existingByPosition = new Map((existingRows || []).map(row => [
      `${row.kind}:${Number(row.ordinal)}`,
      String(row.id),
    ]));
    const rows = units.map((unit, index) => {
      const kind = ['chapter', 'page-set', 'episode', 'feature'].includes(unit.kind) ? unit.kind : 'chapter';
      const ordinal = Math.max(0, Number(unit.ordinal ?? index) || 0);
      return {
        id: existingByPosition.get(`${kind}:${ordinal}`) || String(unit.id || `${id}:unit:${index}`),
        media_id: id,
        kind,
        ordinal,
        season_number: unit.seasonNumber == null ? null : Math.max(0, Number(unit.seasonNumber) || 0),
        episode_number: unit.episodeNumber == null ? null : Math.max(0, Number(unit.episodeNumber) || 0),
        title: String(unit.title || ''),
        duration_ms: unit.durationMs == null
          ? null
          : Math.round(Math.max(0, Number(unit.durationMs) || 0)),
        metadata: unit.metadata && typeof unit.metadata === 'object' ? unit.metadata : {},
      };
    });
    if (rows.length) {
      const { error } = await this.supabase.from('sanctum_units').upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }
    const keep = new Set(rows.map(row => row.id));
    for (const row of existingRows || []) {
      if (keep.has(row.id)) continue;
      const { error } = await this.supabase.from('sanctum_units').delete().eq('media_id', id).eq('id', row.id);
      if (error) throw error;
    }
    return { ok: true, units: rows.length };
  }

  async pushLibraryItems(operations = []) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const user = this.getUser();
    const items = operations.map(operation => this.normalizeOperation(operation)).filter(Boolean);
    if (!items.length) return { ok: true, inserted: 0, updated: 0 };
    const ids = [...new Set(items.map(item => item.mediaId))];
    const { data: existingRows, error: existingError } = await this.supabase
      .from('sanctum_media')
      .select('id,owner_id,kind,title,creator,metadata')
      .in('id', ids);
    if (existingError) throw existingError;
    const existing = new Map((existingRows || []).map(row => [String(row.id), row]));

    const seen = new Map();
    for (const item of items) {
      assertMediaKind(item.mediaId, existing.get(item.mediaId)?.kind, item.mediaKind);
      assertMediaKind(item.mediaId, seen.get(item.mediaId), item.mediaKind);
      seen.set(item.mediaId, item.mediaKind);
    }
    const inserts = [...new Map(items.map(item => [item.mediaId, item])).values()]
      .filter(item => !existing.has(item.mediaId))
      .map(item => ({
        id: item.mediaId,
        owner_id: user.id,
        kind: item.mediaKind,
        title: item.mediaTitle,
        creator: item.creator,
        description: item.description,
        cover_path: item.coverPath,
        backdrop_path: item.backdropPath,
        external_ids: item.externalIds,
        visibility: 'private',
        metadata: { source: 'desktop-bootstrap', ...item.metadata },
      }));
    if (inserts.length) {
      const { error } = await this.supabase
        .from('sanctum_media')
        .insert(inserts);
      if (error) throw error;
    }

    let updated = 0;
    for (const item of items) {
      const current = existing.get(item.mediaId);
      if (!current || current.owner_id !== user.id) continue;
      const mediaPatch = {
        title: item.mediaTitle,
        creator: item.creator,
        description: item.description,
        external_ids: item.externalIds,
        metadata: { ...(current.metadata || {}), ...item.metadata },
      };
      // A desktop bootstrap frequently knows only the local filesystem path.
      // Never erase an already-published storage asset with that absence.
      if (item.coverPath) mediaPatch.cover_path = item.coverPath;
      if (item.backdropPath) mediaPatch.backdrop_path = item.backdropPath;
      const { error } = await this.supabase
        .from('sanctum_media')
        .update(mediaPatch)
        .eq('id', item.mediaId)
        .eq('owner_id', user.id);
      if (error) throw error;
      updated += 1;
    }

    const { data: libraryRows, error: libraryError } = await this.supabase
      .from('sanctum_library')
      .select('media_id')
      .eq('user_id', user.id)
      .in('media_id', ids);
    if (libraryError) throw libraryError;
    const libraryIds = new Set((libraryRows || []).map(row => String(row.media_id)));
    const libraryInserts = ids
      .filter(mediaId => !libraryIds.has(mediaId))
      .map(mediaId => ({ user_id: user.id, media_id: mediaId }));
    if (libraryInserts.length) {
      const { error } = await this.supabase.from('sanctum_library').insert(libraryInserts);
      if (error) throw error;
    }
    return { ok: true, inserted: inserts.length, updated, libraryInserted: libraryInserts.length };
  }

  async pushBookmark(operation = {}) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const progress = this.normalizeOperation({
      ...operation,
      mediaId: operation.mediaId || operation.bookId,
      mediaTitle: operation.mediaTitle || operation.bookTitle,
    });
    if (!progress || !operation.id) {
      return { ok: false, permanent: true, error: 'Invalid bookmark payload.' };
    }
    await this.ensureMediaAndLibrary(progress);
    const { error } = await this.supabase.from('sanctum_bookmarks').upsert({
      id: String(operation.id),
      user_id: this.getUser().id,
      media_id: progress.mediaId,
      unit_id: progress.unitId,
      unit_index: progress.unitIndex,
      position_ms: progress.positionMs,
      location_cfi: progress.locationCfi,
      label: String(operation.label ?? operation.name ?? ''),
      metadata: progress.metadata,
      created_at: operation.createdAt || operation.created_at || progress.clientUpdatedAt,
    });
    if (error) throw error;
    return { ok: true };
  }

  async deleteBookmark(bookmarkId) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const { error } = await this.supabase
      .from('sanctum_bookmarks')
      .delete()
      .eq('id', String(bookmarkId))
      .eq('user_id', this.getUser().id);
    if (error) throw error;
    return { ok: true };
  }

  async pushRating(operation = {}) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const progress = this.normalizeOperation({
      ...operation,
      mediaId: operation.mediaId || operation.bookId,
      mediaTitle: operation.mediaTitle || operation.bookTitle,
    });
    if (!progress) return { ok: false, permanent: true, error: 'Invalid rating payload.' };
    await this.ensureMediaAndLibrary(progress);
    const rawRating = operation.rating;
    const rating = rawRating == null ? null : clamp(numberOr(rawRating, 0), 0, 5);
    const { error } = await this.supabase.from('sanctum_library').upsert({
      user_id: this.getUser().id,
      media_id: progress.mediaId,
      rating,
      updated_at: progress.clientUpdatedAt,
    }, { onConflict: 'user_id,media_id' });
    if (error) throw error;
    return { ok: true };
  }

  async pushFavorite(operation = {}) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const progress = this.normalizeOperation({
      ...operation,
      mediaId: operation.mediaId || operation.bookId,
      mediaTitle: operation.mediaTitle || operation.bookTitle,
    });
    if (!progress) return { ok: false, permanent: true, error: 'Invalid favorite payload.' };
    await this.ensureMediaAndLibrary(progress);
    const { error } = await this.supabase
      .from('sanctum_library')
      .update({ favorite: Boolean(operation.favorite) })
      .eq('user_id', this.getUser().id)
      .eq('media_id', progress.mediaId);
    if (error) throw error;
    return { ok: true };
  }

  async pushPreference(namespace, value) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const { error } = await this.supabase.from('sanctum_preferences').upsert({
      user_id: this.getUser().id,
      namespace: String(namespace),
      value: value && typeof value === 'object' ? value : {},
    }, { onConflict: 'user_id,namespace' });
    if (error) throw error;
    return { ok: true };
  }

  async pushArtwork(operation) {
    if (!ARTWORK_SLOTS.has(operation.slot)) throw new Error('Unknown artwork slot.');
    const progress = this.normalizeOperation(operation);
    if (!progress) throw new Error('Artwork requires a media identity.');
    await this.ensureMediaAndLibrary(progress);
    const { error } = await this.supabase.rpc('sanctum_upsert_artwork_v3', {
      p_media_id: progress.mediaId,
      p_slot: operation.slot,
      p_object_path: operation.objectPath || null,
      p_client_updated_at: operation.updatedAt,
      p_storage_provider: operation.storageProvider || null,
      p_bucket_id: operation.bucketId || null,
    });
    if (error) {
      if (['42883', 'PGRST202'].includes(error.code)) {
        throw new Error('The S3 media-pointer migration has not been installed in Supabase.');
      }
      throw error;
    }
    return { ok: true };
  }

  async pullProgress() {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const userId = this.getUser().id;
    const [members, rows] = await Promise.all([
      pullAllRows(this.supabase.from('sanctum_library').select('media_id,metadata,deleted_at').eq('user_id', userId).order('media_id')),
      pullAllRows(this.supabase.from('sanctum_progress').select('*').eq('user_id', userId).order('media_id')),
    ]);
    const memberships = new Map(members.filter(row => !row.deleted_at).map(row => [String(row.media_id), row]));
    const progress = rows.filter(row => {
      const member = memberships.get(String(row.media_id));
      if (!member) return false;
      const revision = member.metadata?.desktopManifest?.contentRevision;
      return !revision || row.metadata?.contentRevision === revision;
    });
    const legacyIds = [...new Set(progress.filter(row => row.metadata?.chapterPositionMs == null
      && (row.metadata?.positionBasis === 'part' || (row.metadata?.player === 'sanctum-android' && row.metadata?.positionBasis !== 'chapter')))
      .map(row => row.media_id))];
    const units = [];
    for (let start = 0; start < legacyIds.length; start += 100) {
      units.push(...await pullAllRows(this.supabase.from('sanctum_units').select('*')
        .in('media_id', legacyIds.slice(start, start + 100)).order('media_id').order('ordinal')));
    }
    if (this.getUser()?.id !== userId) throw new Error('Account changed during sync. Pull discarded.');
    return { ok: true, progress: progress.map(row => progressRowToLegacy(row, units)) };
  }

  async pull({ attempt = 0 } = {}) {
    if (!(await this.probe())) return { skipped: true, reason: 'schema-unavailable' };
    const userId = this.getUser().id;
    const [members, progress, bookmarks, preferences] = await Promise.all([
      pullAllRows(this.supabase
        .from('sanctum_library')
        .select('*, media:sanctum_media(*)')
        .eq('user_id', userId).order('media_id')),
      pullAllRows(this.supabase.from('sanctum_progress').select('*').eq('user_id', userId).order('media_id')),
      pullAllRows(this.supabase.from('sanctum_bookmarks').select('*').eq('user_id', userId).order('id')),
      pullAllRows(this.supabase.from('sanctum_preferences').select('*').eq('user_id', userId).order('namespace')),
    ]);
    const library = members.filter(entry => !entry.deleted_at);
    const deleted = members.filter(entry => entry.deleted_at).map(entry => String(entry.media_id));
    const memberships = new Map(library.map(entry => [String(entry.media_id), entry]));
    const currentRevision = row => {
      const membership = memberships.get(String(row.media_id));
      if (!membership) return false;
      const revision = membership.metadata?.desktopManifest?.contentRevision;
      return !revision || row.metadata?.contentRevision === revision;
    };
    const validProgress = progress.filter(currentRevision);
    // Old phone clients stored only the streamed part's ordinal. Recover its
    // chapter offset from the manifest. New clients include the exact offset.
    const unitMedia = [...new Set(library.filter(row => row.status !== 'archived').map(row => row.media_id))];
    const units = [], assets = [];
    for (let start = 0; start < unitMedia.length; start += 100) {
      const ids = unitMedia.slice(start, start + 100);
      const [unitRows, assetRows] = await Promise.all([
        pullAllRows(this.supabase.from('sanctum_units').select('*').in('media_id', ids).order('media_id').order('ordinal').order('id')),
        pullAllRows(this.supabase.from('sanctum_assets').select('*').eq('user_id', userId).in('media_id', ids).order('object_path').order('id')),
      ]);
      units.push(...unitRows); assets.push(...assetRows);
    }
    let artwork = [];
    // v1 clients remain usable while the additive artwork migration is deployed.
    try { artwork = await pullAllRows(this.supabase.from('sanctum_artwork').select('*').eq('user_id', userId).order('media_id').order('slot')); }
    catch (error) { if (!isSchemaUnavailable(error)) throw error; }
    const confirmed = await pullAllRows(this.supabase.from('sanctum_library').select('media_id,updated_at,metadata,deleted_at,status')
      .eq('user_id', userId).order('media_id'));
    // Playback heartbeats from older clients touch updated_at every few seconds.
    // Only membership/content changes can make the fetched file set inconsistent.
    const signature = rows => JSON.stringify(rows.map(row => [row.media_id, row.deleted_at,
      row.status === 'archived',row.metadata?.desktopManifest?.contentRevision,row.metadata?.desktopManifest?.assetPaths]));
    if (signature(members) !== signature(confirmed)) {
      if (attempt < 2 && this.getUser()?.id === userId) return this.pull({ attempt: attempt + 1 });
      throw new Error('Library changed during sync. Retry to load the latest files.');
    }
    if (this.getUser()?.id !== userId) throw new Error('Account changed during sync. Pull discarded.');
    return {
      ok: true,
      library,
      deleted,
      units,
      assets,
      artwork,
      progress: validProgress.map(row => progressRowToLegacy(row, units)),
      bookmarks: bookmarks.filter(row => memberships.has(String(row.media_id))).map(row => ({ ...row,
        position_ms: Math.round(progressRowToLegacy(row, units).position * 1000),
      })),
      preferences,
    };
  }
}

module.exports = {
  SCHEMA_VERSION,
  SanctumSync,
  inferMediaKind,
  isSchemaUnavailable,
  loadOrCreateDeviceId,
  normalizeProgressOperation,
  progressRowToLegacy,
};
