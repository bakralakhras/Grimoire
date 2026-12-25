import { resolveAudioPosition } from '@/lib/audio-position';
import { MobileBook } from '@/types/sanctum';
export type RemoteProgress = {
  media_id: string; unit_index: number; position_ms: number; location_cfi: string | null;
  fraction: number | null; completed: boolean; playback_rate: number;
  client_updated_at: string; metadata?: Record<string, unknown> | null;
};
export function mergeLibraryProgress(book: MobileBook, row: RemoteProgress): MobileBook | null {
  const time=Date.parse(row.client_updated_at);
  if(!Number.isFinite(time)||time<=(Date.parse(book.lastPlayedAt||'')||0))return null;
  if(book.contentRevision&&row.metadata?.contentRevision!==book.contentRevision)return null;
  const audio=book.kind==='audiobook'?resolveAudioPosition(book.audioTracks,row):null;
  const unitIndex=Number(row.metadata?.chapterIndex??row.unit_index??0),fraction=audio?audio.fraction:row.fraction;
  const positionMs=audio?audio.positionMs:row.position_ms;
  return {...book,unitIndex,fraction,positionMs,locationCfi:row.location_cfi,
    trackOrdinal:audio?book.audioTracks[audio.trackIndex]?.ordinal||0:book.trackOrdinal,
    overallFraction:audio?(audio.trackIndex+(fraction||0))/Math.max(1,book.audioTracks.length):book.kind==='manhwa'?(unitIndex+(fraction||0))/Math.max(1,book.totalUnits):fraction,
    playbackRate:row.playback_rate||1,completed:row.completed,
    status:row.completed?'completed':unitIndex>0||positionMs>0||(fraction||0)>0?'in_progress':'unstarted',lastPlayedAt:new Date(time).toISOString()};
}
