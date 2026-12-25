(function (root, factory) {
  const contract = factory();
  if (typeof module === 'object' && module.exports) module.exports = contract;
  else root.SanctumMedia = contract;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MEDIA_KINDS = new Set(['book', 'audiobook', 'manhwa', 'movie', 'show']);
  const ARTWORK_SLOTS = new Set(['cover', 'list', 'shelf', 'gallery']);

  function inferMediaKind(record = {}) {
    const explicit = String(record.mediaKind || record.media_kind || record.mediaType || record.media_type || record.kind || '').toLowerCase();
    if (MEDIA_KINDS.has(explicit)) return explicit;
    if (record.seriesId || record.chapterId || record.manhwa) return 'manhwa';
    if (record.seasonNumber != null || record.episodeNumber != null) return 'show';
    if (record.videoPath || record.videoUrl) return 'movie';
    // Legacy audio may have a companion EPUB. It remains one audiobook.
    if (record.chapters?.some(ch => ch.filepath || ch.filename || Number(ch.duration) > 0)) return 'audiobook';
    if (record.hasEpub || record.has_epub || record.epubPath || record.epubKey || record.epub_key || record.locationCfi || record.location_cfi) return 'book';
    return 'audiobook';
  }

  function assertMediaKind(id, existingKind, requestedKind) {
    if (existingKind && existingKind !== requestedKind) {
      const error = new Error(`Media ${id} belongs to ${existingKind}; it cannot be reused as ${requestedKind}. Import the other format separately.`);
      error.code = 'MEDIA_KIND_CONFLICT';
      error.permanent = true;
      throw error;
    }
  }

  function artworkPath(item, slot = 'cover') {
    if (!ARTWORK_SLOTS.has(slot)) throw new Error('Unknown artwork slot.');
    const artwork = item?.artwork || {};
    const value = key => artwork[key]?.localPath || artwork[key]?.uri || artwork[key]?.path || null;
    if (value(slot)) return value(slot);
    // A spine needs its own composition; otherwise render the title fallback.
    if (slot === 'shelf') return null;
    return value('cover') || item?.coverPath || item?.coverUrl || null;
  }

  return { MEDIA_KINDS, ARTWORK_SLOTS, inferMediaKind, assertMediaKind, artworkPath };
});
