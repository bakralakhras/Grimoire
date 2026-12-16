export type LibraryStatus = 'unstarted' | 'in_progress' | 'completed' | 'archived';
export type MediaKind = 'book' | 'audiobook' | 'manhwa';

export type MobileBook = {
  id: string;
  kind: MediaKind;
  title: string;
  creator: string;
  description: string;
  coverUri: string | null;
  coverPath: string | null;
  listCoverUri?: string | null;
  shelfCoverUri?: string | null;
  galleryCoverUri?: string | null;
  mediaUri: string | null;
  publicationAsset?: { bucketId: string; objectPath: string; byteSize?: number };
  mediaRole: 'publication' | 'audio' | 'chapter' | null;
  audioTracks: {
    uri: string;
    bucketId: string;
    objectPath: string;
    updatedAt: string;
    title: string;
    ordinal: number;
    chapterIndex: number;
    partIndex: number;
    startMs?: number;
    durationMs?: number;
  }[];
  panelChapters?: { id: string; ordinal: number; title: string; uri: string | null; updatedAt: string; bucketId: string; objectPath: string }[];
  status: LibraryStatus;
  favorite: boolean;
  unitIndex: number;
  trackOrdinal: number;
  positionMs: number;
  totalUnits: number;
  fraction: number | null;
  overallFraction?: number | null;
  playbackRate?: number;
  locationCfi: string | null;
  completed: boolean;
  updatedAt: string;
  mediaUpdatedAt?: string | null;
  contentRevision?: string | null;
  assetPaths?: string[];
  lastPlayedAt?: string;
};

export type LibraryLoadResult = {
  books: MobileBook[];
  source: 'cloud' | 'cache';
  warning: string | null;
};
