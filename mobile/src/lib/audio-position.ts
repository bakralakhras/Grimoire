import type { MobileBook } from '@/types/sanctum';

type Track = Pick<MobileBook['audioTracks'][number], 'ordinal' | 'chapterIndex' | 'partIndex' | 'startMs' | 'durationMs'>;
type Reading = { unit_index: number; position_ms: number; fraction?: number | null; metadata?: Record<string, unknown> | null };
// Compatibility with publications made before explicit part timing was stored.
const legacyPartMs = 900_000;
export function audioTrackOffsetMs(track: Track) {
  return Number.isFinite(track.startMs) && track.startMs! >= 0 ? track.startMs! : Math.max(0, track.partIndex || 0) * legacyPartMs;
}
export function audioProgressMetadata(track: Track, seconds: number) {
  const chapterOffsetMs = audioTrackOffsetMs(track);
  return { player: 'sanctum-android', positionBasis: 'part', chapterIndex: track.chapterIndex, trackOrdinal: track.ordinal,
    chapterOffsetMs, chapterPositionMs: chapterOffsetMs + Math.max(0, Math.round(seconds * 1000)) };
}
export function resolveAudioPosition(tracks: Track[], reading?: Reading) {
  let trackIndex = 0;
  let positionMs = Math.max(0, Number(reading?.position_ms) || 0);
  const metadata = reading?.metadata;
  const partRelative = metadata?.positionBasis === 'part' || (metadata?.player === 'sanctum-android' && metadata.positionBasis !== 'chapter');
  if (reading && tracks.length) {
    const chapter = Number(metadata?.chapterIndex ?? reading.unit_index);
    if (partRelative && metadata?.trackOrdinal != null) trackIndex = tracks.findIndex(track => track.ordinal === Number(metadata.trackOrdinal));
    else {
      const candidates = tracks.map((track, index) => ({ track, index })).filter(item => item.track.chapterIndex === chapter);
      const chosen = candidates.filter(item => audioTrackOffsetMs(item.track) <= positionMs).at(-1) || candidates[0];
      trackIndex = chosen?.index ?? 0;
      positionMs = Math.max(0, positionMs - audioTrackOffsetMs(tracks[trackIndex]));
    }
    if (trackIndex < 0) trackIndex = Math.max(0, tracks.findIndex(track => track.chapterIndex === chapter));
  }
  const duration = tracks[trackIndex]?.durationMs;
  const fraction = !reading ? null : duration && duration > 0 ? Math.min(1, positionMs / duration)
    : partRelative ? reading.fraction ?? 0 : Math.min(1, positionMs / legacyPartMs);
  return { trackIndex, positionMs, fraction };
}
