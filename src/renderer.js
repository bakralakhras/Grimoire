'use strict';

const DEBUG_PLAYER = true;
const DEBUG_PLAYBACK = DEBUG_PLAYER;
const playbackDebug = (...args) => {
  if (DEBUG_PLAYER) console.debug('[playback-controller]', ...args);
};

// ── DOM helpers ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const show = el => el.classList.remove('hidden');
const hide = el => el.classList.add('hidden');
const toggle = (el, on) => el.classList.toggle('hidden', !on);

// ── State ────────────────────────────────────────────────────────────────────
const S = {
  books: [],
  collections: [],
  activeCollectionId: null,
  sidebarCollectionPreset: null,
  collectionDraftBookIds: [],
  currentBook: null,
  chapterIndex: 0,
  bookmarks: [],
  isPlaying: false,
  isSeeking: false,
  isChapterTransition: false,
  playbackClock: null,
  playerLoadToken: 0,
  activePlayerLoadToken: 0,
  pendingProgressTiming: null,
  seekTrackId: null,
  pendingSeekTime: null,
  seekRaf: null,
  volume: 1,
  speed: 1,
  searchQuery: '',
  view: 'library',
  ctxBookId: null,
  ctxTranscript: null,
  ctxArchive: false,
  ctxEcho: false,
  ctxSplitMode: 'local',
  sleepTimer: null,
  sleepTimerEnd: null,
  sleepInterval: null,
  saveInterval: null,
  syncInterval: null,
  libraryFilter: 'all',
  librarySort: 'recent',
  };

const SCREEN = {
  items: [],
  selectedId: '',
  query: '',
  filter: 'all',
  searchResults: [],
  ready: false,
  playerMediaId: '',
  playerUnitId: '',
  saveTimer: null,
  controlsTimer: null,
};

const SMART_SYNC_UI = {
  byBookId: {},
  startingBookIds: new Set(),
  progressListenerAttached: false,
  refreshToken: 0,
};

const COMMENTS = {
  byBookId: {},
  pollTimer: null,
  requestToken: 0,
  triggeredIds: new Set(),
  toastQueue: [],
  activeToast: null,
  toastShowTimer: null,
  toastHideTimer: null,
  lastBookId: null,
  lastChapterIndex: 0,
  lastPlaybackTime: 0,
  composerContext: null,
  activeDetailCommentId: null,
  activeDetailAnchor: null,
  epubSelection: null,
};

// ── Auth / sync state ─────────────────────────────────────────────────────────
let authUser = null;      // { id, email, username } when logged in
let _progressPushTimer = null;

// ── EPUB state ────────────────────────────────────────────────────────────────
const EPUB_DEFAULT_SETTINGS = {
  fontFamily:       'Georgia',
  fontSize:         18,
  lineHeight:       1.7,
  letterSpacing:    0,
  wordSpacing:      0,
  paragraphSpacing: 20,
  marginH:          80,
  textAlign:        'left',
  bgColor:          '#1a1625',
  textColor:        '#e8e0d0',
  columnWidth:      'medium',
  hyphenation:      true,
};
const EPUB_COLUMN_WIDTHS = { single: 0, narrow: 520, medium: 680, wide: 860 };
const EPUB_FONTS = [
  { label: 'Georgia',       value: 'Georgia, serif' },
  { label: 'Palatino',      value: '"Palatino Linotype", Palatino, serif' },
  { label: 'Crimson',       value: '"Crimson Text", serif' },
  { label: 'Garamond',      value: '"EB Garamond", serif' },
  { label: 'Lora',          value: 'Lora, serif' },
  { label: 'Open Sans',     value: '"Open Sans", sans-serif' },
  { label: 'Source Sans',   value: '"Source Sans 3", sans-serif' },
  { label: 'Roboto',        value: 'Roboto, sans-serif' },
  { label: 'Courier New',   value: '"Courier New", monospace' },
  { label: 'iA Writer Mono',value: '"iA Writer Mono", "IBM Plex Mono", monospace' },
];
const EPUB_BG_PRESETS = [
  { label: 'Black',      color: '#0a0a0f' },
  { label: 'Dark',       color: '#1a1625' },
  { label: 'Sepia',      color: '#f4ecd8' },
  { label: 'Warm White', color: '#faf8f5' },
  { label: 'White',      color: '#ffffff' },
  { label: 'Dark Blue',  color: '#0d1117' },
];
const EPUB_TEXT_PRESETS = [
  { label: 'Warm',    color: '#e8e0d0' },
  { label: 'White',   color: '#ffffff' },
  { label: 'Muted',   color: '#c0b8ac' },
  { label: 'Dark',    color: '#1a1008' },
  { label: 'Sepia',   color: '#5c4a2a' },
];

const EPUB = {
  chapters: [],
  frontMatterCount: 0,
  backMatterCount: 0,
  storyStartIndex: 0,
  currentChapter: 0,
  isOpen: false,
  tocOpen: true,
  appSidebarOpen: true,
  audioPanelsOpen: true,
  readerOnly: false,
  readingPos: {},
  sectionEls: [],
  currentScrollSource: 'user',
  scrollReleaseAt: 0,
  activeRaf: null,
  searchQuery: '',
  searchResults: [],
  searchIndex: -1,
  lastPosition: null,
  _saveTimer: null,
  _scrollTimer: null,
  _resizeTimer: null,
  settings: { ...EPUB_DEFAULT_SETTINGS },
};

const SANCTUM_READER_DEFAULTS = {
  flow: 'paginated',
  spread: 'auto',
  width: 'comfortable',
  showProgress: true,
  fontFamily: 'Georgia, serif',
  fontSize: 100,
  lineHeight: 1.6,
  theme: 'paper',
};
const SANCTUM_READER = {
  book: null,
  rendition: null,
  volume: null,
  settings: { ...SANCTUM_READER_DEFAULTS },
  saveTimer: null,
  openToken: 0,
  searchToken: 0,
  restoring: false,
  bookmarks: [],
  history: [],
  historyIndex: -1,
  navigatingHistory: false,
  readerState: {},
  isNovel: false,
  bookFlow: 'paginated',
  chapters: [],
  chapterTitles: new Map(),
  chapterIndex: -1,
  chapterNavigation: false,
};
const ARCHIVE_EPUB_META = new Map();
const ECHO = {
  query: '',
  waveformKey: '',
  selectedBookId: '',
};
const MANHWA = {
  library: [],
  detailId: null,
  query: '',
  searchToken: 0,
  searchMode: 'manhwa',
  selection: null,
  readerStateCache: new Map(),
  readerSettings: null,
  downloadJobs: new Map(),
  sourceHubStatus: null,
  sourceExtensions: [],
  sourceFilter: '',
  reader: {
    seriesId: null,
    chapterId: null,
    pages: [],
    index: 0,
    scrollFraction: 0,
    mode: 'webtoon',
    restoring: false,
    busy: false,
  },
};
const MANHWA_READER_WIDTHS = [600, 720, 820, 960, 1120];

// ── Audio ────────────────────────────────────────────────────────────────────
const audio = new Audio();

// ── Karaoke state ─────────────────────────────────────────────────────────────
const KARAOKE = {
  enabled:         false,
  rafId:           null,
  lastActive:      null,
  // chapterIndex (number) → [{span, start, end}] sorted by start time
  index:           {},
  // All chapters appended so far — used to re-render in fullscreen
  chapters:        [],   // [{num, title, text, words}]
  loadedBookId:    null,
  loadedBookTitle: '',
  isFullscreen:    false,
};

// ── Utilities ────────────────────────────────────────────────────────────────
function fmt(secs) {
  if (!secs || isNaN(secs)) return '0:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  return `${m}:${String(s).padStart(2,'0')}`;
}

function normalizeChapterIndex(book, chapterIndex) {
  const count = book?.chapters?.length || 0;
  if (!count) return 0;
  const index = Math.trunc(Number(chapterIndex) || 0);
  return Math.max(0, Math.min(count - 1, index));
}

const PROGRESS_END_EPSILON = 0.75;
const MEDIA_TIMELINE_EPSILON = 0.5;

function chapterAudioKey(chapter) {
  return String(chapter?.filepath || chapter?.filename || '').trim();
}

function normalizeAudioSourceKey(value) {
  return String(value || '')
    .trim()
    .replace(/^file:\/\/\/?/i, '')
    .replace(/\\/g, '/')
    .replace(/^\/([A-Za-z]:\/)/, '$1')
    .toLowerCase();
}

function chapterHasExplicitOffsets(chapter) {
  const start = Number(chapter?.startTime);
  const end = Number(chapter?.endTime);
  return Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start;
}

function chaptersShareAudioSource(book, chapterIndex) {
  const chapters = book?.chapters || [];
  const index = normalizeChapterIndex(book, chapterIndex);
  const chapter = chapters[index];
  if (!chapter) return false;

  const key = normalizeAudioSourceKey(chapterAudioKey(chapter));
  if (!key) return false;
  return chapters.some((other, otherIndex) => {
    if (otherIndex === index) return false;
    return normalizeAudioSourceKey(chapterAudioKey(other)) === key;
  });
}

function isSplitChapterFile(book, chapterIndex) {
  const chapters = book?.chapters || [];
  const index = normalizeChapterIndex(book, chapterIndex);
  const chapter = chapters[index];
  if (!chapter) return false;

  const currentPath = normalizeAudioSourceKey(chapter.filepath);
  if (currentPath) {
    return !chapters.some((other, otherIndex) => (
      otherIndex !== index && normalizeAudioSourceKey(other?.filepath) === currentPath
    ));
  }

  const currentFilename = normalizeAudioSourceKey(chapter.filename);
  if (!currentFilename) return false;
  return !chapters.some((other, otherIndex) => (
    otherIndex !== index && normalizeAudioSourceKey(other?.filename) === currentFilename
  ));
}

function chapterUsesMergedAudio(book, chapterIndex) {
  return !isSplitChapterFile(book, chapterIndex) && chaptersShareAudioSource(book, chapterIndex);
}

function mediaSeekableStart(media = audio) {
  try {
    if (media?.seekable?.length) {
      const start = Number(media.seekable.start(0));
      return Number.isFinite(start) ? start : 0;
    }
  } catch {}
  return 0;
}

function mediaHasPreservedTimeline(media = audio) {
  return mediaSeekableStart(media) > MEDIA_TIMELINE_EPSILON;
}

function actualDurationExceedsStoredDuration(book, chapterIndex, media = audio) {
  const chapter = book?.chapters?.[normalizeChapterIndex(book, chapterIndex)];
  const stored = Number(chapter?.duration) || 0;
  const actual = Number(media?.duration) || 0;
  return stored > 0 && actual > stored + Math.max(5, stored * 0.05);
}

function cumulativeChapterOffset(book, chapterIndex) {
  const chapters = book?.chapters || [];
  const index = normalizeChapterIndex(book, chapterIndex);
  let offset = 0;
  for (let i = 0; i < index; i++) {
    const duration = Number(chapters[i]?.duration) || 0;
    if (duration > 0) offset += duration;
  }
  return offset;
}

function getChapterDuration(book, chapterIndex) {
  const index = normalizeChapterIndex(book, chapterIndex);
  const chapter = book?.chapters?.[index];
  if (!chapter) return 0;

  const start = Number(chapter.startTime);
  const end = Number(chapter.endTime);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return end - start;

  const stored = Number(chapter.duration) || 0;
  if (stored > 0) return stored;

  const canUseLoadedMedia = book?.id === S.currentBook?.id && index === S.chapterIndex;
  const mediaDuration = canUseLoadedMedia ? (Number(audio.duration) || 0) : 0;
  if (!mediaDuration) return 0;
  if (isSplitChapterFile(book, index)) {
    const mediaStart = getMediaStart(book, index, audio);
    return mediaStart > MEDIA_TIMELINE_EPSILON && mediaDuration > mediaStart
      ? Math.max(0, mediaDuration - mediaStart)
      : mediaDuration;
  }
  if (!chapterUsesMergedAudio(book, index)) return mediaDuration;

  const offset = getMediaStart(book, index, audio);
  const nextStart = book?.chapters?.[index + 1] ? getMediaStart(book, index + 1, audio) : 0;
  if (nextStart > offset) return nextStart - offset;
  return Math.max(0, mediaDuration - offset);
}

function detectMediaMode(book, chapterIndex, media = audio) {
  const index = normalizeChapterIndex(book, chapterIndex);
  if (S.cloudStream?.bookId === book?.id && S.cloudStream.chapterIndex === index) return 'cloud-part';
  if (isSplitChapterFile(book, index)) {
    if (mediaHasPreservedTimeline(media) || actualDurationExceedsStoredDuration(book, index, media)) return 'absolute-file';
    return 'relative-file';
  }
  if (chaptersShareAudioSource(book, index)) return 'merged-file';
  if (mediaHasPreservedTimeline(media)) return 'absolute-file';
  return 'relative-file';
}

function getMediaStart(book, chapterIndex, media = audio) {
  const index = normalizeChapterIndex(book, chapterIndex);
  if (S.cloudStream?.bookId === book?.id && S.cloudStream.chapterIndex === index) return -S.cloudStream.partStart;
  const chapter = book?.chapters?.[index];
  if (!chapter) return 0;

  if (isSplitChapterFile(book, index)) {
    const seekableStart = mediaSeekableStart(media);
    if (seekableStart > MEDIA_TIMELINE_EPSILON) return seekableStart;
    if (actualDurationExceedsStoredDuration(book, index, media)) {
      const stored = Number(chapter.duration) || 0;
      const actual = Number(media?.duration) || 0;
      const inferredStart = actual - stored;
      return inferredStart > MEDIA_TIMELINE_EPSILON ? inferredStart : 0;
    }
    return 0;
  }

  if (chaptersShareAudioSource(book, index)) {
    const explicitStart = Number(chapter.startTime);
    if (Number.isFinite(explicitStart) && explicitStart >= 0) return explicitStart;
    return cumulativeChapterOffset(book, index);
  }

  const seekableStart = mediaSeekableStart(media);
  if (seekableStart > MEDIA_TIMELINE_EPSILON) return seekableStart;

  return 0;
}

function clampProgress(position, duration) {
  const safeDuration = Math.max(0, Number(duration) || 0);
  const safePosition = Math.max(0, Number(position) || 0);
  return safeDuration > 0 ? Math.min(safePosition, safeDuration) : safePosition;
}

function buildPlaybackClock(book, chapterIndex, media = audio, optionalChapterPosition) {
  const index = normalizeChapterIndex(book, chapterIndex);
  const chapterDuration = getChapterDuration(book, index);
  const mediaMode = detectMediaMode(book, index, media);
  const mediaStart = getMediaStart(book, index, media);
  const mediaEnd = mediaStart + chapterDuration;
  const rawPosition = Number.isFinite(Number(optionalChapterPosition))
    ? Number(optionalChapterPosition)
    : toChapterPosition({ chapterDuration, mediaStart }, Number(media?.currentTime) || 0);
  const chapterPosition = clampProgress(rawPosition, chapterDuration);
  const mediaTime = mediaStart + chapterPosition;
  return {
    bookId: book?.id || null,
    chapterIndex: index,
    chapterDuration,
    chapterPosition,
    mediaStart,
    mediaEnd,
    mediaMode,
    mediaTime,
  };
}

function toChapterPosition(clock, audioCurrentTime) {
  return clampProgress((Number(audioCurrentTime) || 0) - (Number(clock?.mediaStart) || 0), Number(clock?.chapterDuration) || 0);
}

function toMediaTime(clock, chapterPosition) {
  return (Number(clock?.mediaStart) || 0) + clampProgress(chapterPosition, Number(clock?.chapterDuration) || 0);
}

function currentMediaTime(media = audio) {
  return Number(media?.currentTime) || 0;
}

function setMediaCurrentTime(media, mediaTime) {
  media.currentTime = Math.max(0, Number(mediaTime) || 0);
}

function mediaTimeSettled(media, mediaTime, tolerance = 0.25) {
  return Math.abs(currentMediaTime(media) - (Number(mediaTime) || 0)) <= tolerance;
}

function logPlaybackDetection(book, chapterIndex, media, clock) {
  if (!DEBUG_PLAYER) return;
  const index = normalizeChapterIndex(book, chapterIndex);
  const chapter = book?.chapters?.[index];
  const previous = book?.chapters?.[index - 1];
  const next = book?.chapters?.[index + 1];
  playbackDebug('media-detection', {
    chapterIndex: index,
    filename: chapter?.filename || null,
    filepath: chapter?.filepath || null,
    previousFilepath: previous?.filepath || previous?.filename || null,
    nextFilepath: next?.filepath || next?.filename || null,
    audioSrc: media?.src || '',
    detectedMediaMode: clock?.mediaMode,
    mediaStart: clock?.mediaStart,
    chapterDuration: clock?.chapterDuration,
    audioDuration: Number(media?.duration) || 0,
    audioCurrentTime: currentMediaTime(media),
    seekableLength: Number(media?.seekable?.length) || 0,
    seekableStart: mediaSeekableStart(media),
    seekableEnd: (() => {
      try {
        return media?.seekable?.length ? media.seekable.end(0) : null;
      } catch {
        return null;
      }
    })(),
    isSplitChapterFile: isSplitChapterFile(book, index),
    chaptersShareAudioSource: chaptersShareAudioSource(book, index),
    actualDurationExceedsStoredDuration: actualDurationExceedsStoredDuration(book, index, media),
  });
}

function normalizeProgressForBook(book, progress) {
  if (!book || !progress) return { chapterIndex: 0, position: 0, speed: Number(progress?.speed) || S.speed || 1 };
  let chapterIndex = normalizeChapterIndex(book, progress.chapter_index ?? progress.chapterIndex ?? 0);
  let duration = getChapterDuration(book, chapterIndex);
  let position = clampProgress(progress.position, duration);

  if (duration > 0 && position >= Math.max(0, duration - PROGRESS_END_EPSILON)) {
    if (chapterIndex < (book.chapters?.length || 1) - 1) {
      chapterIndex += 1;
      duration = getChapterDuration(book, chapterIndex);
      position = 0;
    } else {
      position = Math.max(duration - 1, 0);
    }
  }

  return {
    bookId: book.id,
    chapterIndex,
    position,
    speed: Number(progress.speed) || S.speed || 1,
    updatedAt: progress.updated_at || progress.updatedAt || null,
  };
}

function getCurrentPlaybackSnapshot(reason = 'snapshot') {
  if (!S.currentBook) return null;
  const existing = S.playbackClock && S.playbackClock.bookId === S.currentBook.id && S.playbackClock.chapterIndex === S.chapterIndex
    ? S.playbackClock
    : buildPlaybackClock(S.currentBook, S.chapterIndex, audio, 0);
  const position = S.isChapterTransition && S.pendingProgressTiming
    ? S.pendingProgressTiming.chapterPosition
    : toChapterPosition(existing, currentMediaTime(audio) || existing.mediaTime || 0);
  const clock = buildPlaybackClock(S.currentBook, S.chapterIndex, audio, position);
  S.playbackClock = clock;
  return { ...clock, remaining: Math.max(0, clock.chapterDuration - clock.chapterPosition), reason };
}

function activeChapterDuration() {
  return S.playbackClock?.chapterIndex === S.chapterIndex
    ? S.playbackClock.chapterDuration
    : getChapterDuration(S.currentBook, S.chapterIndex);
}

function chapterStartOffset(index = S.chapterIndex) {
  return S.playbackClock?.chapterIndex === index
    ? S.playbackClock.mediaStart
    : getMediaStart(S.currentBook, index, audio);
}

function chapterRelativeTime(value) {
  const clock = S.playbackClock || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, 0);
  const mediaTime = Number.isFinite(Number(value)) ? Number(value) : currentMediaTime(audio);
  return toChapterPosition(clock, mediaTime);
}

function chapterAbsoluteTime(value = 0) {
  const clock = S.playbackClock || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, value);
  return toMediaTime(clock, value);
}

function getCurrentChapterDuration(book = S.currentBook, chapterIndex = S.chapterIndex) {
  return getChapterDuration(book, chapterIndex);
}

function getChapterStartOffset(book, chapterIndex) {
  return getMediaStart(book, chapterIndex, audio);
}

function seekToChapterRelativePosition(book, chapterIndex, positionSeconds) {
  const clock = buildPlaybackClock(book, chapterIndex, audio, positionSeconds);
  setMediaCurrentTime(audio, toMediaTime(clock, clock.chapterPosition));
  S.playbackClock = clock;
  return { ...clock, requestedPosition: positionSeconds };
}

function getNormalizedPlaybackTiming(options = {}) {
  const book = options.book || S.currentBook;
  const chapterIndex = normalizeChapterIndex(book, options.chapterIndex ?? S.chapterIndex);
  const clock = buildPlaybackClock(book, chapterIndex, audio, options.position);
  return { book, ...clock, remaining: Math.max(0, clock.chapterDuration - clock.chapterPosition), absoluteAudioTime: clock.mediaTime, chapterStart: clock.mediaStart, chapterEnd: clock.mediaEnd, usesOffsets: clock.mediaStart > 0 || clock.mediaMode === 'merged-file' };
}

function debugProgress(action, data = {}) {
  playbackDebug(action, data);
}

// ── Playback Controller ─────────────────────────────────────────────────────
const PlaybackController = {
  audio,
  boundAudioEvents: false,
  boundSeekBars: false,

  loadBook(book, initialProgress = {}) {
    if (!book) return null;
    const progress = normalizeProgressForBook(book, initialProgress || { chapterIndex: 0, position: 0, speed: S.speed || 1 });
    S.currentBook = book;
    S.chapterIndex = progress.chapterIndex;
    S.speed = progress.speed || S.speed || 1;
    S.playbackClock = buildPlaybackClock(book, S.chapterIndex, this.audio, progress.position);
    S.pendingProgressTiming = null;
    S.progressDirty = false;
    playbackDebug('loadBook', { bookId: book.id, progress, snapshot: this.getSnapshot() });
    return progress;
  },

  async playChapter(chapterIndex, position = 0) {
    return controllerPlayChapter(chapterIndex, position);
  },

  async play() {
    if (!S.currentBook) return;
    const book = S.currentBook;
    const request = S.playRequest = (S.playRequest || 0) + 1;
    await refreshPlaybackProgress({ applyToPlayer: false });
    if (request !== S.playRequest || S.currentBook?.id !== book.id) return;
    const fresh = S.books.find(item => item.id === book.id);
    if (fresh && (Date.parse(fresh.playback?.updatedAt) || 0) > (Date.parse(book.playback?.updatedAt) || 0)) {
      const progress = this.loadBook(fresh, fresh.playback);
      return controllerPlayChapter(progress.chapterIndex, progress.position, true);
    }
    this.audio.play().catch(console.error);
  },

  pause() {
    S.playRequest = (S.playRequest || 0) + 1;
    this.audio.pause();
  },

  togglePlay() {
    if (!S.currentBook) return;
    if (this.audio.paused) return this.play();
    else this.pause();
  },

  seekTo(positionSeconds, options = {}) {
    return controllerSeekTo(positionSeconds, options);
  },

  skipBy(deltaSeconds) {
    const snapshot = this.getSnapshot();
    return this.seekTo((snapshot?.chapterPosition || 0) + deltaSeconds);
  },

  nextChapter() {
    if (!S.currentBook) return;
    const next = S.chapterIndex + 1;
    if (next < S.currentBook.chapters.length) return this.playChapter(next, 0);
  },

  previousChapter() {
    if (!S.currentBook) return;
    const snapshot = this.getSnapshot();
    if ((snapshot?.chapterPosition || 0) > 3) return this.seekTo(0);
    if (S.chapterIndex > 0) return this.playChapter(S.chapterIndex - 1, 0);
  },

  getSnapshot(reason = 'controller') {
    const timing = getCurrentPlaybackSnapshot(reason);
    if (!timing || !S.currentBook) return null;
    const chapter = S.currentBook.chapters?.[timing.chapterIndex];
    const duration = Math.max(0, Number(timing.chapterDuration) || 0);
    const position = clampProgress(timing.chapterPosition, duration);
    return {
      bookId: timing.bookId,
      chapterIndex: timing.chapterIndex,
      chapterTitle: chapter ? cleanChapterTitle(chapter.title, S.currentBook.title, timing.chapterIndex) : '',
      chapterDuration: duration,
      chapterPosition: position,
      remaining: Math.max(0, duration - position),
      progressRatio: duration > 0 ? position / duration : 0,
      isPlaying: !this.audio.paused,
      speed: S.speed,
      mediaMode: timing.mediaMode,
    };
  },

  saveProgress(reason = 'controller', options = {}) {
    return saveCanonicalProgress({ reason, ...options });
  },

  buildSyncPayload(overrides = {}) {
    return buildProgressSyncPayload(overrides);
  },

  render(snapshot = this.getSnapshot('render')) {
    if (!snapshot) return;
    renderProgressUI({
      book: S.currentBook,
      chapterIndex: snapshot.chapterIndex,
      chapterDuration: snapshot.chapterDuration,
      chapterPosition: snapshot.chapterPosition,
      remaining: snapshot.remaining,
      mediaMode: snapshot.mediaMode,
    });
    updatePlayerBarInfo();
  },

  bindAudioEvents() {
    if (this.boundAudioEvents) return;
    this.boundAudioEvents = true;

    this.audio.addEventListener('play', () => {
      S.isPlaying = true;
      S.progressDirty = true;
      updatePlayButton(true);
      clearInterval(S.saveInterval);
      S.saveInterval = setInterval(() => this.saveProgress('interval', { syncMode: 'none' }), 2000);
      clearInterval(S.syncInterval);
      S.syncInterval = null;
      if (!S.isChapterTransition) void this.saveProgress('play', { syncMode: 'immediate' }).catch(console.error);
      playbackDebug('play', this.getSnapshot('play'));
    });

    this.audio.addEventListener('pause', () => {
      const wasPlaying = S.isPlaying;
      S.isPlaying = false;
      updatePlayButton(false);
      clearInterval(S.saveInterval);
      clearInterval(S.syncInterval);
      if (S.isChapterTransition) return;
      if (wasPlaying) S.progressDirty = true;
      void this.saveProgress('pause', { syncMode: 'immediate' }).catch(console.error);
      playbackDebug('pause', this.getSnapshot('pause'));
    });

    this.audio.addEventListener('ended', () => {
      clearInterval(S.saveInterval);
      clearInterval(S.syncInterval);
      if (S.currentBook && S.cloudStream?.bookId === S.currentBook.id && S.cloudStream.hasNextPart) {
        this.playChapter(S.chapterIndex,S.cloudStream.partEnd); return;
      }
      const next = S.chapterIndex + 1;
      if (S.currentBook && next < S.currentBook.chapters.length) {
        this.playChapter(next, 0);
      } else {
        S.isPlaying = false;
        updatePlayButton(false);
        this.saveProgress('ended-final');
      }
    });

    this.audio.addEventListener('timeupdate', () => {
      if (S.isChapterTransition) {
        debugProgress('timeupdate-ignored', {
          ...(S.pendingProgressTiming || getNormalizedPlaybackTiming()),
          ignored: true,
          reason: 'chapter-transition',
        });
        return;
      }
      if (advanceEmbeddedChapterIfNeeded()) return;
      if (!this.audio.paused) S.progressDirty = true;
      if (!S.isSeeking) this.render(this.getSnapshot('timeupdate'));
      enqueueTimedComments();
    });

    this.audio.addEventListener('error', e => {
      S.isChapterTransition = false;
      console.error('Audio error:', e);
    });
  },

  bindSeekBars() {
    if (this.boundSeekBars) return;
    this.boundSeekBars = true;
    bindControllerSeekBars();
  },
};

function pathToUrl(p) {
  if (!p) return '';
  // Windows C:\... -> file:///C:/...
  return 'file:///' + p.replace(/\\/g, '/');
}

function bookColor(title) {
  let h = 5381;
  for (let i = 0; i < title.length; i++) { h = ((h << 5) + h) ^ title.charCodeAt(i); h = h & h; }
  const hue = Math.abs(h % 360);
  return {
    bg: `linear-gradient(145deg, hsl(${hue},30%,16%) 0%, hsl(${(hue+50)%360},22%,9%) 100%)`,
    text: `hsl(${hue},65%,72%)`,
  };
}

function initials(title) {
  return (title || '?').split(/\s+/).filter(w => w.length > 1).slice(0, 2).map(w => w[0].toUpperCase()).join('') || title[0].toUpperCase();
}

function displayUsername(user = authUser) {
  if (!user) return 'Not signed in';
  return user.username || (user.email ? user.email.split('@')[0] : 'User');
}

function truncateText(value, max = 64) {
  const text = String(value || '').trim();
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

function avatarHue(seed) {
  const text = String(seed || 'user');
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash) + text.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash % 360);
}

function commentTimeLabel(comment) {
  return `Ch ${Number(comment.chapterIndex || 0) + 1} · ${fmt(comment.audioTimestampSeconds || 0)}`;
}

function normalizeLibraryBookMatchText(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function linkedCatalogBookId(book) {
  if (!book) return null;
  return book.sourceCatalogId || book.catalogId || (book.isCatalog ? book.id : null);
}

function setEditBookGenres(selectedGenres = []) {
  const selected = new Set((Array.isArray(selectedGenres) ? selectedGenres : []).map(String));
  document.querySelectorAll('#edit-book-genres input[type="checkbox"]').forEach(input => {
    input.checked = selected.has(input.value);
  });
}

function getEditBookGenres() {
  return Array.from(document.querySelectorAll('#edit-book-genres input[type="checkbox"]:checked'))
    .map(input => input.value);
}

function libraryBooksMatch(localBook, catalogBook) {
  if (!localBook || !catalogBook) return false;
  if (SanctumMedia.inferMediaKind(localBook) !== SanctumMedia.inferMediaKind(catalogBook)) return false;
  return localBook.id === catalogBook.id || linkedCatalogBookId(localBook) === catalogBook.id;
}

function mergeVisibleLibraryBooks(localBooks, catalogBooks) {
  const merged = localBooks.map(localBook => {
    const catalogTwin = catalogBooks.find(catalogBook => libraryBooksMatch(localBook, catalogBook));
    if (!catalogTwin) return localBook;

    return {
      ...catalogTwin,
      ...localBook,
      playback: localBook.playback || catalogTwin.playback || null,
      sourceCatalogId: localBook.sourceCatalogId || localBook.catalogId || catalogTwin.id,
      catalogId: localBook.catalogId || catalogTwin.id,
      downloadedLocally: true,
      isCatalog: false,
    };
  });

  for (const catalogBook of catalogBooks) {
    const hasLocalTwin = localBooks.some(localBook => libraryBooksMatch(localBook, catalogBook));
    if (!hasLocalTwin) merged.push(catalogBook);
  }
  const unique = new Map();
  for (const book of merged) {
    const kind = SanctumMedia.inferMediaKind(book);
    const linkedId = linkedCatalogBookId(book);
    const identity = `${kind}:${linkedId || book.id}`;
    const current = unique.get(identity);
    if (!current || (!book.isCatalog && current.isCatalog)) unique.set(identity, book);
  }
  return [...unique.values()];
}

function catalogBookIsInLibrary(catalogBookId) {
  return S.books.some(book =>
    book?.id === catalogBookId || linkedCatalogBookId(book) === catalogBookId
  );
}

function catalogBookHasLocalCopy(catalogBookId) {
  return S.books.some(book =>
    !book?.isCatalog && (book?.id === catalogBookId || linkedCatalogBookId(book) === catalogBookId)
  );
}

function getLibraryRemovalCatalogId(book) {
  const linkedId = linkedCatalogBookId(book);
  if (!linkedId) return null;
  if (book?.isCatalog) return book.id;
  if (book?.managedFolder) return linkedId;
  return null;
}

function findLocalLibraryTwin(bookOrId) {
  const sourceBook = typeof bookOrId === 'object'
    ? bookOrId
    : S.books.find(book => String(book.id) === String(bookOrId));
  if (!sourceBook) return null;

  const linkedId = linkedCatalogBookId(sourceBook);
  if (linkedId) {
    const linkedMatch = S.books.find(book =>
      !book?.isCatalog && (String(book.id) === String(linkedId) || String(linkedCatalogBookId(book) || '') === String(linkedId))
    );
    if (linkedMatch) return linkedMatch;
  }

  if (sourceBook.isCatalog) {
    return S.books.find(book => !book?.isCatalog && libraryBooksMatch(book, sourceBook)) || null;
  }

  return sourceBook;
}

function bookHasLocalAudio(book) {
  return !!(book?.chapters?.length && book.chapters.every(ch => !!ch?.filepath));
}
function bookHasProcessableAudio(book) {
  return bookHasLocalAudio(book) || !!(book?.cloudSource && book.chapters?.length && book.chapters.every(ch=>ch.cloudParts?.length));
}
function dismissAudioPlayer() {
  if(S.currentBook)void PlaybackController.saveProgress('dismiss',{syncMode:'immediate'}).catch(console.error);
  clearTimeout(_progressPushTimer);clearInterval(S.saveInterval);clearInterval(S.syncInterval);
  S.currentBook=null;S.cloudStream=null;S.isChapterTransition=false;S.pendingProgressTiming=null;
  S.activePlayerLoadToken=++S.playerLoadToken;
  audio.pause();audio.removeAttribute('src');audio.load();S.isPlaying=false;
  hide($('player-bar'));hide($('chapter-sidebar'));hide($('bookmarks-sidebar'));
  $('nav-player').disabled=true;document.body.classList.remove('has-mini-player');
  window.SanctumDesign?.refresh();
}

// ── Star rating helpers ───────────────────────────────────────────────────────
function starsStaticHTML(rating) {
  let html = '<div class="star-row">';
  for (let i = 1; i <= 5; i++) {
    if (rating >= i) html += '<span class="star star-full">★</span>';
    else if (rating >= i - 0.5) html += '<span class="star star-half">★</span>';
    else html += '<span class="star star-empty">★</span>';
  }
  html += '</div>';
  return html;
}

function starsInputHTML() {
  return [1,2,3,4,5].map(i =>
    `<span class="si empty" data-pos="${i}">★</span>`
  ).join('') + '<span class="star-tip"></span>';
}

function renderStarElements(els, value) {
  els.forEach((si, i) => {
    const pos = i + 1;
    const base = si.className.replace(/\s*(full|half|empty)/, '');
    const state = value >= pos ? 'full' : (value >= pos - 0.5 ? 'half' : 'empty');
    si.className = `${base} ${state}`;
  });
}

function renderCardStars(card, value) {
  const sis = Array.from(card.querySelectorAll('.book-stars-input .si'));
  renderStarElements(sis, value);
  const tip = card.querySelector('.star-tip');
  if (tip) tip.textContent = value > 0 ? `${value}/5` : '';
}

async function rateBook(bookId, rating) {
  await api.setRating({ bookId, rating });
  const book = S.books.find(b => b.id === bookId);
  if (book) book.rating = rating;
  if (S.currentBook?.id === bookId) {
    S.currentBook.rating = rating;
    renderNowStars(rating);
  }
  renderLibrary();
  api.sync.push({ type: 'rating', bookId, rating });
}

async function clearRating(bookId) {
  await api.setRating({ bookId, rating: null });
  const book = S.books.find(b => b.id === bookId);
  if (book) delete book.rating;
  if (S.currentBook?.id === bookId) {
    delete S.currentBook.rating;
    renderNowStars(0);
  }
  renderLibrary();
  api.sync.push({ type: 'rating', bookId, rating: null });
}

async function setFavorite(bookId, favorite) {
  await api.setFavorite({ bookId, favorite });

  const targetId = String(bookId);
  S.books.forEach(book => {
    if (String(book.id) === targetId || String(linkedCatalogBookId(book) || '') === targetId) {
      if (favorite) book.favorite = true;
      else delete book.favorite;
    }
  });

  if (S.currentBook) {
    const currentMatches = String(S.currentBook.id) === targetId
      || String(linkedCatalogBookId(S.currentBook) || '') === targetId;
    if (currentMatches) {
      if (favorite) S.currentBook.favorite = true;
      else delete S.currentBook.favorite;
    }
  }

  renderLibrary();
}

function renderNowStars(value) {
  const sis = Array.from($('now-stars').querySelectorAll('.si-now'));
  renderStarElements(sis, value);
}

// Strip book-title noise from chapter filenames and format as "Chapter N".
//
// Handles two common audiobook naming patterns:
//   "Book Title Series Blurb 007"  → "Chapter 7"   (trailing track number)
//   "Book Title - Chapter Name"    → "Chapter Name" (meaningful subtitle)
function cleanChapterTitle(rawTitle, bookTitle, index) {
  let t = rawTitle.trim();

  // 1. Strip book title prefix using alphanumeric-only comparison so punctuation is ignored.
  //    "Morning Star Book III…" with book "Morning Star" → "Book III…"
  if (bookTitle) {
    const norm   = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normT  = norm(t);
    const normB  = norm(bookTitle);
    if (normB && normT.startsWith(normB)) {
      // Walk the original string, counting alphanumeric chars until we've matched normB.length
      let matched = 0;
      let i = 0;
      while (i < t.length && matched < normB.length) {
        if (/[a-z0-9]/i.test(t[i])) matched++;
        i++;
      }
      // Skip any trailing separator chars (space, dash, colon, etc.)
      while (i < t.length && /[\s\-_:.,]/.test(t[i])) i++;
      t = t.slice(i).trim();
    }
  }

  // 2. Pure number (e.g. after stripping the prefix we get "007") → "Chapter N"
  if (/^\d+$/.test(t)) return `Chapter ${parseInt(t, 10)}`;

  // 3. Trailing number (e.g. "Book III of the Red Rising Trilogy 007" or
  //    what's left after a partial strip) → "Chapter N"
  const endNum = t.match(/\s(\d{1,4})\s*$/);
  if (endNum) return `Chapter ${parseInt(endNum[1], 10)}`;

  // 4. Explicit "Chapter N …" or "Ch. N …" prefix with a subtitle → just the subtitle
  const chPfx = t.match(/^ch(?:apter)?\.?\s*(\d+)[\s\-:_.]+(.+)/i);
  if (chPfx) return chPfx[2].trim();

  // 5. Explicit "Chapter N" with no subtitle → normalise number
  const chOnly = t.match(/^ch(?:apter)?\.?\s*(\d+)\s*$/i);
  if (chOnly) return `Chapter ${parseInt(chOnly[1], 10)}`;

  // 6. Nothing to clean — return as-is (it's already a meaningful chapter name)
  return t || `Chapter ${index + 1}`;
}

function bookProgress(book) {
  const pb = book.playback;
  if (!pb || !book.chapters?.length) return 0;
  const total = book.chapters.reduce((s, c) => s + (c.duration || 0), 0);
  if (total > 0) {
    let elapsed = book.chapters.slice(0, pb.chapterIndex).reduce((s, c) => s + (c.duration || 0), 0);
    elapsed += pb.position || 0;
    return Math.min(elapsed / total, 1);
  }
  return pb.chapterIndex / book.chapters.length;
}

function bookDurationLabel(book) {
  if (!book?.chapters?.length) return '';
  const total = book.chapters.reduce((sum, chapter) => sum + (Number(chapter?.duration) || 0), 0);
  if (!total) return '';
  const hours = Math.floor(total / 3600);
  const mins = Math.round((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function getCollectionById(collectionId = S.activeCollectionId) {
  return S.collections.find(collection => collection.id === collectionId) || null;
}

function getBooksForCollection(collection) {
  if (!collection) return [];
  return (collection.bookIds || []).map(bookId => S.books.find(book => String(book.id) === String(bookId))).filter(Boolean);
}

function collectionCoverImage(book) {
  if (!book) return null;
  return book.coverPath ? pathToUrl(book.coverPath) : (book.coverUrl || null);
}

function collectionCardHTML(collection) {
  const books = getBooksForCollection(collection);
  const customCover = collection.coverPath ? pathToUrl(collection.coverPath) : null;
  const collageUrls = books.map(collectionCoverImage).filter(Boolean).slice(0, 4);
  let coverHtml = '';
  let extraClass = '';
  if (customCover) {
    extraClass = ' custom-cover';
    coverHtml = '';
  } else if (collageUrls.length) {
    coverHtml = `<div class="collection-cover-collage">${
      collageUrls.map(url => `<div class="collection-cover-tile" style="background-image:url('${url}')"></div>`).join('')
    }</div>`;
  } else {
    coverHtml = `<div class="collection-cover-fallback"><div class="collection-cover-folder">▣</div><div class="collection-cover-initials">${escHtml(initials(collection.name || 'C'))}</div></div>`;
  }
  const coverStyle = customCover ? ` style="background-image:url('${customCover}')"` : '';

  return `
    <div class="collection-card" data-collection-id="${collection.id}">
      <div class="collection-cover${extraClass}"${coverStyle}>${coverHtml}</div>
      <div class="collection-card-info">
        <div class="collection-card-title">${escHtml(collection.name || 'Untitled Collection')}</div>
        <div class="collection-card-meta">${books.length} book${books.length === 1 ? '' : 's'}</div>
      </div>
    </div>
  `;
}

function renderCollectionGrid(collections) {
  const grid = $('collection-grid');
  if (!grid) return;
  if (S.activeCollectionId) {
    grid.innerHTML = '';
    hide(grid);
    return;
  }
  if (!collections.length) {
    grid.innerHTML = '';
    hide(grid);
    return;
  }
  grid.innerHTML = collections.map(collectionCardHTML).join('');
  show(grid);
  grid.querySelectorAll('.collection-card').forEach(card => {
    card.addEventListener('click', () => {
      const collection = getCollectionById(card.dataset.collectionId);
      openCollection(card.dataset.collectionId, {
        autoManageIfEmpty: !(collection?.bookIds || []).length,
      });
    });
  });
}

function syncLibraryHeader() {
  const activeCollection = getCollectionById();
  const visibleBooks = filteredLibraryBooks();
  const inProgressCount = visibleBooks.filter(book => {
    const progress = bookProgress(book);
    return progress > 0 && progress < 1;
  }).length;
  const activePreset = getActiveSidebarCollectionPreset();
  $('library-title').textContent = activeCollection
    ? activeCollection.name
    : (activePreset?.name || 'My Library');
  $('library-subtitle').textContent = `${visibleBooks.length} ${visibleBooks.length === 1 ? 'Tome' : 'Tomes'} · ${inProgressCount} In Progress`;
  toggle($('collection-back-btn'), !!activeCollection || !!activePreset);
  toggle($('collection-actions'), !!activeCollection);
  $('remove-collection-cover-btn').disabled = !activeCollection?.coverPath;
  $('manage-collection-books-btn').disabled = !activeCollection;
  $('change-collection-cover-btn').disabled = !activeCollection;
  $('rename-collection-btn').disabled = !activeCollection;
  $('delete-collection-btn').disabled = !activeCollection;
}

function sidebarCollectionPresets() {
  return [
    {
      id: 'currently-reading',
      name: 'Currently Reading',
      sigil: '◉',
      matches: book => {
        const progress = bookProgress(book);
        return progress > 0 && progress < 1;
      },
    },
    {
      id: 'midnight-shelf',
      name: 'Midnight Shelf',
      sigil: '◉',
      matches: () => true,
    },
    {
      id: 'tomes-to-finish',
      name: 'Tomes to Finish',
      sigil: '△',
      matches: book => (bookProgress(book) || 0) < 1,
    },
    {
      id: 'favourites',
      name: 'Favourites',
      sigil: '✦',
      matches: book => !!book.favorite,
    },
  ];
}

function getActiveSidebarCollectionPreset() {
  return sidebarCollectionPresets().find(preset => preset.id === S.sidebarCollectionPreset) || null;
}

function renderSidebarCollections() {
  const wrap = $('sidebar-collections-wrap');
  const list = $('sidebar-collections-list');
  if (!wrap || !list) return;

  const showCollections = (S.view === 'library' || S.view === 'player') && !S.activeCollectionId;
  toggle(wrap, showCollections);
  if (!showCollections) return;

  const presets = sidebarCollectionPresets().map(preset => ({
    ...preset,
    count: S.books.filter(book => preset.matches(book)).length,
  }));

  const items = S.collections.length
    ? S.collections.map((collection, index) => ({
        id: collection.id,
        name: collection.name || 'Untitled Collection',
        sigil: ['◉', '◉', '△', '✦'][index % 4],
        count: (collection.bookIds || []).length,
      }))
    : presets;

  list.innerHTML = items.map(item => `
    <button class="sidebar-collection-item${item.id && String(item.id) === String(S.activeCollectionId) ? ' active' : ''}${item.id === S.sidebarCollectionPreset ? ' active' : ''}" type="button"${item.id ? ` data-collection-id="${item.id}"` : ''}>
      <span class="sidebar-collection-sigil">${item.sigil}</span>
      <span class="sidebar-collection-name">${escHtml(item.name)}</span>
      <span class="sidebar-collection-count">${item.count}</span>
    </button>
  `).join('');

  list.querySelectorAll('.sidebar-collection-item').forEach((button, index) => {
    button.addEventListener('click', () => {
      if (S.collections.length) {
        openCollection(button.dataset.collectionId, { autoManageIfEmpty: false });
        return;
      }
      S.activeCollectionId = null;
      S.sidebarCollectionPreset = presets[index]?.id || null;
      renderLibrary();
    });
  });
}

function filteredLibraryBooks() {
  const q = S.searchQuery;
  const activePreset = getActiveSidebarCollectionPreset();
  let books = S.activeCollectionId ? getBooksForCollection(getCollectionById()) : S.books;
  if (!S.activeCollectionId && activePreset) {
    books = books.filter(book => activePreset.matches(book));
  }
  if (q) {
    books = books.filter(book => matchesSearchRecord([
      book.title,
      book.author,
      book.series,
      ...(book.tags || []),
    ], q));
  }
  books = books.filter(matchesLibraryFilter);
  books = sortLibraryBooks(books);
  return books;
}

function isDownloadedLibraryBook(book) {
  return !!(
    book
    && (
      !book.isCatalog
      || book.downloadedLocally
      || book.localPath
      || book.folderPath
      || book.coverPath
      || book.chapters?.some(ch => !!ch?.filepath)
    )
  );
}

function matchesLibraryFilter(book) {
  switch (S.libraryFilter) {
    case 'audiobooks':
      return SanctumMedia.inferMediaKind(book) === 'audiobook';
    case 'epub':
      return SanctumMedia.inferMediaKind(book) === 'book';
    case 'downloaded':
      return isDownloadedLibraryBook(book);
    case 'in-progress': {
      const progress = bookProgress(book);
      return progress > 0 && progress < 1;
    }
    case 'finished':
      return bookProgress(book) >= 1;
    case 'all':
    default:
      return true;
  }
}

function sortLibraryBooks(books) {
  const items = [...books];
  switch (S.librarySort) {
    case 'title':
      return items.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
    case 'author':
      return items.sort((a, b) => String(a.author || '').localeCompare(String(b.author || '')) || String(a.title || '').localeCompare(String(b.title || '')));
    case 'progress':
      return items.sort((a, b) => bookProgress(b) - bookProgress(a) || String(a.title || '').localeCompare(String(b.title || '')));
    case 'recent':
    default:
      return items;
  }
}

function syncLibraryToolbar() {
  document.querySelectorAll('.library-chip').forEach(button => {
    button.classList.toggle('active', button.dataset.filter === S.libraryFilter);
  });
  const sortLabel = $('library-sort-label');
  if (!sortLabel) return;
  sortLabel.textContent = (
    {
      recent: 'Recently added',
      title: 'Title',
      author: 'Author',
      progress: 'Progress',
    }[S.librarySort] || 'Recently added'
  );
}

function filteredCollections() {
  if (S.activeCollectionId || S.sidebarCollectionPreset) return [];
  const q = S.searchQuery;
  if (!q) return S.collections;
  return S.collections.filter(collection => matchesSearchRecord([collection.name], q));
}

function openCollection(collectionId, { autoManageIfEmpty = false } = {}) {
  S.sidebarCollectionPreset = null;
  S.activeCollectionId = collectionId;
  renderLibrary();
  const collection = getCollectionById(collectionId);
  if (autoManageIfEmpty && collection && !(collection.bookIds || []).length) {
    requestAnimationFrame(() => openCollectionManageModal());
  }
}

// ── Transcript panel ─────────────────────────────────────────────────────────

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function searchTokens(value) {
  return normalizeSearchText(value).split(' ').filter(Boolean);
}

function searchRecordScore(fields, query) {
  const wanted = normalizeSearchText(query);
  if (!wanted) return 1;
  const values = fields.map(normalizeSearchText).filter(Boolean);
  if (!values.length) return 0;
  if (values.some(value => value === wanted)) return 1000;
  if (values.some(value => value.startsWith(wanted))) return 800;
  if (values.some(value => value.includes(wanted))) return 650;
  const tokens = searchTokens(wanted);
  if (!tokens.length) return 0;
  const joined = values.join(' ');
  if (!tokens.every(token => joined.includes(token))) return 0;
  return 300 + tokens.reduce((score, token) =>
    score + (values[0]?.split(' ').some(word => word.startsWith(token)) ? 20 : 8), 0);
}

function matchesSearchRecord(fields, query) {
  return searchRecordScore(fields, query) > 0;
}

function openTranscriptPanel(book) {
  $('tp-book-title').textContent = book.title;
  $('tp-status').textContent = '';
  $('tp-status').classList.remove('active');
  $('tp-body').innerHTML = '';
  KARAOKE.chapters        = [];
  KARAOKE.index           = {};
  KARAOKE.lastActive      = null;
  KARAOKE.loadedBookId    = book.id;
  KARAOKE.loadedBookTitle = book.title;
  $('transcript-panel').classList.add('open');
  $('player-view').classList.add('panel-open');
  $('btn-transcript').classList.add('tp-active');
}

function closeTranscriptPanel() {
  if (KARAOKE.isFullscreen) closeReaderFullscreen();
  stopKaraoke();
  $('transcript-panel').classList.remove('open');
  $('player-view').classList.remove('panel-open');
  $('btn-transcript').classList.remove('tp-active');
}

// ── Karaoke helpers ───────────────────────────────────────────────────────────

function _buildSectionIndex(chIdx, section) {
  const entries = [];
  section.querySelectorAll('.tp-word').forEach(span => {
    entries.push({ span, start: parseFloat(span.dataset.start), end: parseFloat(span.dataset.end) });
  });
  KARAOKE.index[chIdx] = entries; // already in DOM order = start-time order
}

function _rebuildIndexFromContainer(container) {
  KARAOKE.index = {};
  if (KARAOKE.lastActive) { KARAOKE.lastActive.classList.remove('active'); KARAOKE.lastActive = null; }
  const byChapter = {};
  container.querySelectorAll('.tp-word[data-chapter]').forEach(span => {
    const ci = parseInt(span.dataset.chapter, 10);
    if (!byChapter[ci]) byChapter[ci] = [];
    byChapter[ci].push({ span, start: parseFloat(span.dataset.start), end: parseFloat(span.dataset.end) });
  });
  Object.assign(KARAOKE.index, byChapter);
}

function _findWordAt(chIdx, t) {
  const words = KARAOKE.index[chIdx];
  if (!words || !words.length) return null;
  if (t < words[0].start || t > words[words.length - 1].end) return null;
  let lo = 0, hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (w.end <= t) lo = mid + 1;
    else if (w.start > t) hi = mid - 1;
    else return w.span;
  }
  return null;
}

function karaokeStep() {
  if (!KARAOKE.enabled) return;
  const span = _findWordAt(S.chapterIndex, getCurrentPlaybackSnapshot('karaoke')?.chapterPosition || 0);
  if (span !== KARAOKE.lastActive) {
    if (KARAOKE.lastActive) KARAOKE.lastActive.classList.remove('active');
    KARAOKE.lastActive = span;
    if (span) {
      span.classList.add('active');
      span.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
  KARAOKE.rafId = requestAnimationFrame(karaokeStep);
}

function startKaraoke() {
  KARAOKE.enabled = true;
  if (KARAOKE.rafId) cancelAnimationFrame(KARAOKE.rafId);
  KARAOKE.rafId = requestAnimationFrame(karaokeStep);
  $('tp-follow-btn').classList.add('active');
  $('rfs-follow-btn').classList.add('active');
}

function stopKaraoke() {
  KARAOKE.enabled = false;
  if (KARAOKE.rafId) { cancelAnimationFrame(KARAOKE.rafId); KARAOKE.rafId = null; }
  if (KARAOKE.lastActive) { KARAOKE.lastActive.classList.remove('active'); KARAOKE.lastActive = null; }
  $('tp-follow-btn').classList.remove('active');
  $('rfs-follow-btn').classList.remove('active');
}

function toggleKaraoke() {
  if (KARAOKE.enabled) stopKaraoke(); else startKaraoke();
}

// ── Fullscreen reader ─────────────────────────────────────────────────────────

function _appendChapterToEl(container, num, title, text, words) {
  const chIdx = num - 1;
  const section = document.createElement('div');
  section.className = 'tp-chapter';

  let textHTML;
  if (words && words.length) {
    textHTML = words.map(w =>
      `<span class="tp-word" data-chapter="${chIdx}" data-start="${w.start}" data-end="${w.end}">${escHtml(w.word)}</span>`
    ).join('');
  } else {
    textHTML = escHtml(text || '(no text)');
  }

  // Suppress the title suffix if it is just "Chapter N" / "Chapter 002" —
  // the heading already starts with "Chapter N", repeating it is redundant.
  const titleSuffix = (() => {
    if (!title) return '';
    const m = title.match(/^ch(?:apter)?\.?\s*0*(\d+)\s*$/i);
    if (m && parseInt(m[1], 10) === num) return '';
    return ': ' + escHtml(title);
  })();

  section.innerHTML =
    `<p class="tp-ch-heading">Chapter ${num}${titleSuffix}</p>` +
    `<p class="tp-ch-text">${textHTML}</p>`;
  container.appendChild(section);

  if (words && words.length) _buildSectionIndex(chIdx, section);
}

function openReaderFullscreen() {
  const body = $('rfs-body');
  body.innerHTML = '';
  KARAOKE.index = {};
  if (KARAOKE.lastActive) { KARAOKE.lastActive.classList.remove('active'); KARAOKE.lastActive = null; }

  KARAOKE.chapters.forEach(ch => _appendChapterToEl(body, ch.num, ch.title, ch.text, ch.words));

  $('rfs-title').textContent = KARAOKE.loadedBookTitle;
  // Sync follow-along button state
  $('rfs-follow-btn').classList.toggle('active', KARAOKE.enabled);
  renderCommentMarkers();

  show($('reader-fullscreen'));
  KARAOKE.isFullscreen = true;
}

function closeReaderFullscreen() {
  hide($('reader-fullscreen'));
  KARAOKE.isFullscreen = false;
  // Rebuild karaoke index from the still-populated panel body
  _rebuildIndexFromContainer($('tp-body'));
}

// ── Transcript rendering ──────────────────────────────────────────────────────

function appendChapter(num, title, text, words) {
  KARAOKE.chapters.push({ num, title, text, words });
  _appendChapterToEl($('tp-body'), num, title, text, words);
  $('tp-body').scrollTop = $('tp-body').scrollHeight;
  renderCommentMarkers();
}

function hasTranscriptChapter(num) {
  return KARAOKE.chapters.some(ch => ch.num === num);
}

function appendChapterIfMissing(num, title, text, words) {
  if (hasTranscriptChapter(num)) return;
  appendChapter(num, title, text, words);
}

function describeTranscribeState(data) {
  const payload = data?.payload || {};
  const progress = data?.progress || {};
  switch (data?.event) {
    case 'queued':
      return payload.reused ? 'Transcription already running…' : 'Queued for smart sync…';
    case 'cache-hit':
      return payload.alignmentComplete
        ? 'Loaded transcript and alignment from cache.'
        : 'Loaded transcript from cache.';
    case 'transcription-start':
      if (payload.device) {
        return payload.device === 'cuda'
          ? `Transcribing on GPU (${payload.computeType || 'float16'})…`
          : `Transcribing on CPU (${payload.computeType || 'int8'})…`;
      }
      return 'Starting transcription…';
    case 'model-loading':
      return payload.message || 'Loading Whisper model…';
    case 'transcription-progress':
      if (payload.chapterIndex != null && payload.text) {
        return `Transcribed chapter ${payload.chapterIndex + 1} of ${progress.total || '?'}…`;
      }
      if (payload.chapterIndex != null) {
        return `Transcribing chapter ${payload.chapterIndex + 1} of ${progress.total || '?'}…`;
      }
      return 'Transcribing…';
    case 'transcript-complete':
      return 'Transcript cached. Preparing alignment…';
    case 'alignment-start':
      return 'Building alignment cache…';
    case 'alignment-progress':
      return payload.message || 'Updating alignment cache…';
    case 'alignment-complete':
      return payload.stub
        ? 'Transcript ready. Alignment stub cached for future upgrades.'
        : 'Alignment cache complete.';
    case 'completed':
      return payload.cacheHit ? 'Loaded from cache.' : 'Smart sync complete.';
    case 'failed':
      return data?.error || (payload.cancelled ? 'Transcription cancelled.' : 'Smart sync failed.');
    default:
      return '';
  }
}

function handleTranscribeProgressEvent(book, data) {
  if (!data || data.bookId !== book.id) return;
  const payload = data.payload || {};

  if (data.event === 'transcription-progress' && payload.text && payload.chapterIndex != null) {
    const title = payload.chapterTitle || book.chapters?.[payload.chapterIndex]?.title || `Chapter ${payload.chapterIndex + 1}`;
    appendChapterIfMissing(payload.chapterIndex + 1, title, payload.text, payload.words || null);
  }

  const isActive = !['completed', 'failed', 'cache-hit'].includes(data.event);
  setTranscriptStatus(describeTranscribeState(data), isActive);
}

function describeLegacyTranscribeState(data) {
  switch (data?.type) {
    case 'model_load':
      return 'Loading Whisper model…';
    case 'device':
      return data.device === 'cuda'
        ? `Running on GPU (${data.compute_type || 'float16'})`
        : `Running on CPU (${data.compute_type || 'int8'})`;
    case 'chapter':
      return `Transcribed chapter ${data.chapterIndex + 1} of ${data.total}…`;
    default:
      return '';
  }
}

function handleLegacyTranscribeProgressEvent(book, data) {
  if (!data || data.bookId !== book.id || !data.type) return;
  if (data.type === 'chapter') {
    appendChapterIfMissing(
      data.chapterIndex + 1,
      data.chapterTitle || book.chapters?.[data.chapterIndex]?.title || `Chapter ${data.chapterIndex + 1}`,
      data.text || '',
      data.words || null
    );
  }
  const active = data.type !== 'chapter' || (data.chapterIndex + 1) < data.total;
  setTranscriptStatus(describeLegacyTranscribeState(data), active);
}

function renderFullTranscript(fullText) {
  $('tp-body').innerHTML = '';
  const sections = fullText.split(/\n\n---\n\n/);
  for (const section of sections) {
    const m = section.match(/^=== Chapter (\d+): (.*?) ===\n\n([\s\S]*)/);
    if (m) {
      appendChapter(parseInt(m[1], 10), m[2].trim(), m[3].trim(), null);
    } else if (section.trim()) {
      const div = document.createElement('div');
      div.className = 'tp-chapter';
      div.innerHTML = `<p class="tp-ch-text">${escHtml(section.trim())}</p>`;
      $('tp-body').appendChild(div);
    }
  }
}

async function loadAndShowTranscript(book) {
  const [transcript, wordsData] = await Promise.all([
    api.getTranscript(book.id),
    api.getTranscriptWords(book.id),
  ]);
  if (!transcript && !wordsData) return false;

  openTranscriptPanel(book);
  setTranscriptStatus('', false);

  if (wordsData) {
    for (let i = 0; i < book.chapters.length; i++) {
      const chWords = wordsData[String(i)];
      if (!chWords) continue;
      const title = book.chapters[i].title;
      const text  = chWords.map(w => w.word).join('');
      appendChapter(i + 1, title, text, chWords);
    }
  } else {
    renderFullTranscript(transcript);
  }
  return true;
}

async function runContextMenuTranscription(book, { force = false } = {}) {
  openTranscriptPanel(book);

  if (!force) {
    const transcriptState = await api.transcriptExists(book.id);
    if (transcriptState?.exists) {
      const loaded = await loadAndShowTranscript(book);
      if (!loaded) {
        setTranscriptStatus('Transcript exists on disk but could not be loaded.', false);
        return { error: 'Transcript exists on disk but could not be loaded.' };
      }
      setTranscriptStatus(
        transcriptState.source === 'legacy' ? 'Loaded transcript from disk.' : 'Loaded transcript from cache.',
        false
      );
      S.ctxTranscript = true;
      return { cacheHit: true };
    }
  }

  openTranscriptPanel(book);
  setTranscriptStatus(
    `Starting transcription of ${book.chapterCount || book.chapters.length} chapter${(book.chapterCount || book.chapters.length) !== 1 ? 's' : ''}…`,
    true
  );

  const unsubscribe = api.onTranscribeProgress((data) => handleLegacyTranscribeProgressEvent(book, data));
  try {
    const result = await (force ? api.retranscribe(book.id) : api.transcribe(book.id));
    unsubscribe?.();

    if (result?.error) {
      setTranscriptStatus('Error: ' + result.error, false);
      return result;
    }

    await loadAndShowTranscript(book);
    setTranscriptStatus('Transcription complete', false);
    S.ctxTranscript = result;
    return result;
  } catch (error) {
    unsubscribe?.();
    const message = error?.message || String(error);
    setTranscriptStatus('Error: ' + message, false);
    return { error: message };
  }
}

async function toggleTranscriptPanel() {
  if ($('transcript-panel').classList.contains('open')) {
    closeTranscriptPanel();
    return;
  }
  const book = S.currentBook;
  if (!book) return;

  // If we already have content for this book loaded, just re-open
  if (KARAOKE.loadedBookId === book.id && $('tp-body').children.length > 0) {
    $('transcript-panel').classList.add('open');
    $('player-view').classList.add('panel-open');
    $('btn-transcript').classList.add('tp-active');
    return;
  }

  if (await loadAndShowTranscript(book)) return;

  const job = await api.getTranscribeJob(book.id);
  if (job && (job.status === 'queued' || job.status === 'running')) {
    openTranscriptPanel(book);
    setTranscriptStatus(describeTranscribeState({
      event: job.status === 'queued' ? 'queued' : `${job.stage}-start`,
      stage: job.stage,
      progress: job.progress,
      payload: {},
    }), true);
  }
}

function setTranscriptStatus(msg, active = false) {
  const el = $('tp-status');
  el.textContent = msg;
  el.classList.toggle('active', active);
}

function smartSyncButtonState(bookId) {
  return SMART_SYNC_UI.byBookId[String(bookId)] || { status: 'idle' };
}

function setSmartSyncButtonStatus(bookId, status, label = '') {
  SMART_SYNC_UI.byBookId[String(bookId)] = { status, label };
  updateSmartSyncButton();
}

function ensureSmartSyncProgressListener() {
  if (SMART_SYNC_UI.progressListenerAttached) return;
  SMART_SYNC_UI.progressListenerAttached = true;
  api.onTranscribeProgress((data) => {
    const activeBook = data?.bookId === S.currentBook?.id
      ? S.currentBook
      : S.books.find(b => b.id === data?.bookId) || null;

    if (activeBook) {
      handleTranscribeProgressEvent(activeBook, data);
    }

    if (!data?.bookId) return;
    const trackedBookId = String(data.bookId);
    if (data.event === 'queued' || data.event === 'transcription-start' || data.event === 'model-loading'
      || data.event === 'transcription-progress' || data.event === 'alignment-start' || data.event === 'alignment-progress') {
      SMART_SYNC_UI.startingBookIds.add(trackedBookId);
      setSmartSyncButtonStatus(trackedBookId, 'running', 'Generating...');
    } else if (data.event === 'cache-hit' || data.event === 'completed') {
      SMART_SYNC_UI.startingBookIds.delete(trackedBookId);
      setSmartSyncButtonStatus(trackedBookId, 'completed', 'Completed');
    } else if (data.event === 'failed') {
      SMART_SYNC_UI.startingBookIds.delete(trackedBookId);
      setSmartSyncButtonStatus(trackedBookId, 'idle', 'Generate Smart Sync');
    }
  });
}

async function refreshSmartSyncButton() {
  const book = S.currentBook;
  const refreshToken = ++SMART_SYNC_UI.refreshToken;
  if (!book) {
    updateSmartSyncButton();
    return;
  }
  const job = await api.getTranscribeJob(book.id);
  if (refreshToken !== SMART_SYNC_UI.refreshToken || S.currentBook?.id !== book.id) {
    return;
  }
  if (SMART_SYNC_UI.startingBookIds.has(String(book.id))) {
    updateSmartSyncButton();
    return;
  }
  if (job && (job.status === 'queued' || job.status === 'running')) {
    setSmartSyncButtonStatus(book.id, 'running', 'Generating...');
  } else if (smartSyncButtonState(book.id).status === 'running') {
    setSmartSyncButtonStatus(book.id, 'idle', 'Generate Smart Sync');
  } else {
    updateSmartSyncButton();
  }
}

function updateSmartSyncButton() {
  const btn = $('btn-smart-sync');
  const book = S.currentBook;
  if (!btn) return;
  if (!book) {
    btn.disabled = true;
    btn.textContent = 'Generate Smart Sync';
    return;
  }
  const state = smartSyncButtonState(book.id);
  btn.disabled = state.status === 'running';
  btn.textContent =
    state.label ||
    (state.status === 'running' ? 'Generating...' :
     state.status === 'completed' ? 'Completed' :
     'Generate Smart Sync');
}

async function startSmartSyncForBook(book) {
  if (!book) return;
  const bookId = String(book.id);
  SMART_SYNC_UI.startingBookIds.add(bookId);
  setSmartSyncButtonStatus(book.id, 'running', 'Generating...');
  ensureSmartSyncProgressListener();

  try {
    const result = await api.book.transcribe(book.id);

    if (result?.error) {
      SMART_SYNC_UI.startingBookIds.delete(bookId);
      setSmartSyncButtonStatus(book.id, 'idle', 'Generate Smart Sync');
      setTranscriptStatus('Error: ' + result.error, false);
      showPlayerMessage('Smart sync failed: ' + result.error, true);
      return result;
    }

    SMART_SYNC_UI.startingBookIds.delete(bookId);
    setSmartSyncButtonStatus(book.id, 'completed', 'Completed');
    return result;
  } catch (error) {
    SMART_SYNC_UI.startingBookIds.delete(bookId);
    setSmartSyncButtonStatus(book.id, 'idle', 'Generate Smart Sync');
    setTranscriptStatus('Error: ' + (error?.message || String(error)), false);
    showPlayerMessage('Smart sync failed.', true);
    return { error: error?.message || String(error) };
  }
}

// ── View switching ───────────────────────────────────────────────────────────
function showView(name) {
  S.view = name;
  document.body.classList.toggle('player-view-active', name === 'player');
  toggle($('library-view'),  name === 'library');
  toggle($('player-view'),   name === 'player');
  setPlayerSidebarVisibility();
  toggle($('catalog-view'),  name === 'catalog');
  syncPlayerBarMode();
  updateTitlebarLabel();

  $('nav-library').classList.toggle('active', name === 'library');
  $('nav-player').classList.toggle('active', name === 'player');
  if ($('nav-catalog')) $('nav-catalog').classList.toggle('active', name === 'catalog');

  if (name === 'library')  renderLibrary();
  if (name === 'catalog') renderCatalog();
  if (S.currentBook) updatePlayerBarInfo();
}

function updateTitlebarLabel() {
  const el = $('titlebar-name');
  if (!el) return;
  if (S.view === 'player') {
    el.textContent = 'Now Playing';
    return;
  }
  if (S.view === 'catalog') {
    el.textContent = 'Marketplace';
    return;
  }
  el.textContent = 'Sanctum';
}

function syncPlayerBarMode() {
  const playerBar = $('player-bar');
  if (!playerBar) return;
  playerBar.classList.toggle('player-bar-compact', S.view !== 'player');
}

// ── Library ──────────────────────────────────────────────────────────────────
function publishLibraryChange() {
  renderLibrary();
  window.SanctumDesign?.refresh();
}

async function loadLibrary() {
  const libraryUserId = authUser?.id;
  const collectionsPromise = api.collections.getAll();
  if (authUser) {
    const [catRes, localBooks, collections] = await Promise.all([
      api.catalog.getUserLibrary(),
      api.getLibrary(),
      collectionsPromise,
    ]);
    if (authUser?.id !== libraryUserId) return;
    S.books = mergeVisibleLibraryBooks(localBooks || [], catRes.books || [])
      .map(book => book?.playback ? { ...book, playback: normalizeProgressForBook(book, book.playback) } : book);
    S.collections = collections || [];
  } else {
    // No account: show local books only
    const [books, collections] = await Promise.all([
      api.getLibrary(),
      collectionsPromise,
    ]);
    S.books = (books || []).map(book => book?.playback ? { ...book, playback: normalizeProgressForBook(book, book.playback) } : book);
    S.collections = collections || [];
  }
  if (S.activeCollectionId && !getCollectionById(S.activeCollectionId)) S.activeCollectionId = null;
  renderLibrary();
  if ($('archive-realm') && !$('archive-realm').classList.contains('hidden')) {
    renderArchiveRealm();
  }
  if ($('echo-realm') && !$('echo-realm').classList.contains('hidden')) {
    renderEchoCollection();
  }
  window.SanctumDesign?.loaded();
}

let sharedLibraryRefresh = null;
async function applySharedPlayback(fresh) {
  const current = S.currentBook;
  if (!fresh || !current || fresh.id !== current.id || S.isChapterTransition) return;
  const changed = fresh.cloudSource?.revision !== current.cloudSource?.revision;
  const newer = (Date.parse(fresh.playback?.updatedAt || '') || 0) > (Date.parse(current.playback?.updatedAt || '') || 0);
  if (!changed && (!audio.paused || !newer)) return;
  clearTimeout(_progressPushTimer);
  S.progressDirty = false;
  const progress = PlaybackController.loadBook(fresh,fresh.playback || {chapterIndex:0,position:0,speed:S.speed});
  $('speed-select').value = String(S.speed);
  if ($('echo-speed')) $('echo-speed').value = String(S.speed);
  await controllerPlayChapter(progress.chapterIndex,progress.position,false);
}

let playbackProgressRefresh = null;
async function acceptPlaybackProgress(progress) {
  const id = String(progress?.bookId || '');
  if (!id) return;
  const current = S.currentBook?.id === id ? S.currentBook : null;
  const book = S.books.find(item => item.id === id);
  const incomingTime = Date.parse(progress.updatedAt) || 0;
  const currentTime = Date.parse(current?.playback?.updatedAt) || 0;
  if (book && incomingTime > (Date.parse(book.playback?.updatedAt) || 0)) {
    S.books[S.books.indexOf(book)] = { ...book, playback: { ...progress } };
  }
  if (!current || incomingTime <= currentTime || S.isChapterTransition || progress.fromThisDevice) return;
  // A different device has taken over. Pause without publishing this player's
  // stale position, then load the accepted cloud checkpoint without starting it.
  const fresh = { ...current, playback: { ...progress } };
  S.isChapterTransition = true;
  S.progressDirty = false;
  clearTimeout(_progressPushTimer);
  audio.pause();
  S.isChapterTransition = false;
  await applySharedPlayback(fresh);
}

async function refreshPlaybackProgress({ applyToPlayer = true } = {}) {
  if (!authUser || !navigator.onLine || !api.sync.pullProgress) return;
  const owner = authUser.id;
  if (!playbackProgressRefresh || playbackProgressRefresh.owner !== owner) {
    const promise = api.sync.pullProgress().finally(() => {
      if (playbackProgressRefresh?.promise === promise) playbackProgressRefresh = null;
    });
    playbackProgressRefresh = { owner, promise };
  }
  try {
    const result = await playbackProgressRefresh.promise;
    if (authUser?.id !== owner) return;
    if (result?.error) { updateSyncDot({ status: 'offline', detail: result.error }); return; }
    for (const progress of result?.progress || []) {
      if (applyToPlayer) await acceptPlaybackProgress(progress);
      else {
        const book = S.books.find(item => item.id === progress.bookId);
        if (book && (Date.parse(progress.updatedAt) || 0) > (Date.parse(book.playback?.updatedAt) || 0)) {
          // Keep the loaded player separate so resume can detect a newer save.
          const index = S.books.indexOf(book);
          S.books[index] = { ...book, playback: { ...progress } };
        }
      }
    }
    if (result?.success) updateSyncDot({ status: result.status || 'synced' });
  } catch (error) { updateSyncDot({ status: 'offline', detail: error.message }); }
}

function bindPlaybackSync() {
  if (bindPlaybackSync.bound) return;
  bindPlaybackSync.bound = true;
  const refresh = () => { void refreshPlaybackProgress(); };
  window.addEventListener('focus', refresh);
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
    else if (!audio.paused) void saveCanonicalProgress({ reason: 'background', syncMode: 'immediate' }).catch(console.error);
  });
  api.sync.onProgress?.(progress => {
    if (!authUser) return;
    if (progress) void acceptPlaybackProgress(progress).catch(console.error);
    else refresh();
  });
  setInterval(refresh, 3000);
  refresh();
}
async function refreshSharedLibrary() {
  if (!authUser || !navigator.onLine || document.visibilityState === 'hidden') return;
  if (sharedLibraryRefresh) return sharedLibraryRefresh;
  const userId = authUser.id;
  sharedLibraryRefresh = (async () => {
    const result = await api.sync.pull();
    if (authUser?.id !== userId) return;
    if (result?.error) { updateSyncDot({ status: 'offline', detail: result.error }); return; }
    await loadLibrary();
    if (authUser?.id !== userId) return;
    if (S.currentBook && !S.books.some(book => book.id === S.currentBook.id)) {
      S.currentBook = null;
      audio.pause(); audio.removeAttribute('src'); audio.load();
      clearInterval(S.saveInterval); S.saveInterval = null;
      $('nav-player').disabled = true;
      hide($('player-bar')); hide($('chapter-sidebar')); hide($('bookmarks-sidebar'));
      showView('library');
    } else if (S.currentBook) await applySharedPlayback(S.books.find(book=>book.id===S.currentBook.id));
    MANHWA.library = await api.manhwa.getLibrary();
    renderManhwaWall();
    if (MANHWA.detailId && !MANHWA.reader.seriesId) {
      const current = MANHWA.library.find(item => item.id === MANHWA.detailId);
      if (current) renderManhwaLedger(current);
    }
  })().catch(error => updateSyncDot({ status: 'offline', detail: error.message })).finally(() => { sharedLibraryRefresh = null; });
  return sharedLibraryRefresh;
}
// Incoming changes are loaded by the user's Refresh library action.

function renderLibrary() {
  syncLibraryHeader();
  syncLibraryToolbar();
  renderSidebarCollections();
  const collections = filteredCollections();
  const books = filteredLibraryBooks();
  renderCollectionGrid(collections);
  const emptyTitle = $('empty-library').querySelector('h2');
  const emptyBody = $('empty-library').querySelector('p');

  const showEmptyRoot = !S.activeCollectionId && collections.length === 0 && books.length === 0 && !S.searchQuery;
  if (showEmptyRoot) {
    emptyTitle.textContent = 'Your library is empty';
    emptyBody.textContent = 'Browse the Marketplace to add audiobooks, or import a local folder.';
    $('import-btn-empty').textContent = 'Import local folder';
    hide($('book-grid')); show($('empty-library'));
    return;
  }
  const showEmptySearch = !!S.searchQuery && collections.length === 0 && books.length === 0;
  if (showEmptySearch) {
    emptyTitle.textContent = 'No matching results';
    emptyBody.textContent = S.activeCollectionId
      ? 'Try a different search inside this collection.'
      : 'Try a different search in your library.';
    $('import-btn-empty').textContent = S.activeCollectionId ? 'Manage collection' : 'Import local folder';
    hide($('book-grid')); show($('empty-library'));
    return;
  }
  const showEmptyCollection = !!S.activeCollectionId && books.length === 0;
  if (showEmptyCollection) {
    emptyTitle.textContent = 'This collection is empty';
    emptyBody.textContent = 'Use Manage Books to add titles, then use Change Cover if you want a custom cover image.';
    $('import-btn-empty').textContent = 'Manage collection';
    hide($('book-grid')); show($('empty-library'));
    return;
  }
  emptyTitle.textContent = 'Your library is empty';
  emptyBody.textContent = 'Browse the Marketplace to add audiobooks, or import a local folder.';
  $('import-btn-empty').textContent = 'Import local folder';
  show($('book-grid')); hide($('empty-library'));

  $('book-grid').innerHTML = books.map(bookCardHTML).join('');

  $('book-grid').querySelectorAll('.book-card').forEach(card => {
    const id   = card.dataset.id;
    const book = S.books.find(b => b.id === id);
    if (!book) return;

    // Initialise input stars to current rating
    if (!book.isCatalog) {
      renderCardStars(card, book?.rating || 0);

      card.querySelectorAll('.book-stars-input .si').forEach(si => {
        si.addEventListener('mousemove', e => {
          const pos = parseInt(si.dataset.pos, 10);
          const val = e.offsetX < si.offsetWidth / 2 ? pos - 0.5 : pos;
          renderCardStars(card, val);
        });
      });
      card.querySelector('.book-stars-input')?.addEventListener('mouseleave', () => {
        renderCardStars(card, book?.rating || 0);
      });
    }

    card.addEventListener('click', e => {
      if (e.target.closest('.book-stars-input')) {
        const si = e.target.closest('.si');
        if (!si) return;
        const pos = parseInt(si.dataset.pos, 10);
        const val = e.offsetX < si.offsetWidth / 2 ? pos - 0.5 : pos;
        rateBook(id, val);
        return;
      }
      openBook(id);
    });

    // Context menu: catalog books get a simplified menu (remove from library only)
    card.addEventListener('contextmenu', e => showContextMenu(e, id));
  });
}

function bookCardHTML(book) {
  const col     = bookColor(book.title);
  const pct     = Math.max(0, Math.min(100, Math.round(bookProgress(book) * 100)));
  const isNow   = S.currentBook?.id === book.id;
  const isCat   = !!book.isCatalog;
  // Catalog books: derive cover URL deterministically; local books use coverPath
  const imgUrl  = isCat
    ? `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${book.id}/cover.jpg`
    : (book.coverUrl || (book.coverPath ? pathToUrl(book.coverPath) : null));

  const coverStyle = isCat
    ? `background: url('${imgUrl}') center/cover no-repeat, url('../assets/no-cover.jpg') center/cover no-repeat`
    : imgUrl
      ? `background: url('${imgUrl}') center/cover no-repeat`
      : `background:${col.bg}; color:${col.text}`;
  const coverInner = (!isCat && !imgUrl) ? initials(book.title) : '';

  const chStr = book.chapterCount ? `${book.chapterCount} ch.` : '';
  const durationStr = bookDurationLabel(book);
  const metaLine = isCat
    ? [book.narrator || book.author, chStr].filter(Boolean).join(' · ')
    : `${book.chapterCount} chapter${book.chapterCount !== 1 ? 's' : ''}`;

  const cloudBadge = isCat && !book.downloadedLocally
    ? '<span class="catalog-cloud-badge" title="Not downloaded on this device">↓</span>'
    : '';

  const favoriteBadge = book.favorite
    ? '<span class="book-favorite-badge" title="Favourite">✦</span>'
    : '';

  const authorLabel = escHtml(book.author || book.narrator || 'Unknown Author').toUpperCase();
  const overlayTitle = escHtml(book.title || 'Untitled');
  const authorMeta = escHtml(book.author || book.narrator || '');
  const bottomMeta = [
    authorMeta ? `<span>${authorMeta}</span>` : '',
    chStr ? `<span>${escHtml(chStr)}</span>` : '',
    durationStr ? `<span>${escHtml(durationStr)}</span>` : '',
    `<span class="book-card-progress-inline">${pct}%</span>`,
  ].filter(Boolean).join('<span class="book-card-dot">&middot;</span>');

  return `
  <div class="book-card${isNow ? ' now-playing' : ''}${isCat ? ' catalog-card' : ''}" data-id="${book.id}">
    ${isNow ? '<span class="now-playing-badge">Now Playing</span>' : ''}
    <div class="book-cover" style="${coverStyle}">
      ${coverInner}
      <div class="book-cover-topline">${authorLabel}</div>
      <div class="book-cover-progress-track" aria-hidden="true">
        <div class="book-cover-progress-fill" style="width:${pct}%"></div>
      </div>
      <div class="book-cover-play" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="8 5 19 12 8 19 8 5"/></svg>
      </div>
      ${favoriteBadge}
      ${cloudBadge}
      ${isNow ? `<div class="book-cover-eq"><div class="eq-bars${S.isPlaying ? '' : ' paused'}" style="transform:scale(0.8)"><span></span><span></span><span></span><span></span></div></div>` : ''}
    </div>
    <div class="book-card-info">
      <p class="book-card-title">${overlayTitle}</p>
      <p class="book-card-meta">${bottomMeta || escHtml(metaLine)}</p>
      ${book.rating ? `<div class="book-stars-static">${starsStaticHTML(book.rating)}</div>` : ''}
      ${!isCat ? `<div class="book-stars-input">${starsInputHTML()}</div>` : ''}
    </div>
  </div>`;
}

function upsertCollection(collection) {
  const next = S.collections.filter(item => item.id !== collection.id);
  next.push(collection);
  S.collections = next.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

async function createCollection() {
  const name = window.prompt('Collection name');
  if (name == null) return;
  const result = await api.collections.create({ name });
  if (result.error) { showToast(result.error, true); return; }
  upsertCollection(result.collection);
  openCollection(result.collection.id, { autoManageIfEmpty: true });
}

async function renameActiveCollection() {
  const collection = getCollectionById();
  if (!collection) return;
  const name = window.prompt('Rename collection', collection.name || '');
  if (name == null) return;
  const result = await api.collections.rename({ collectionId: collection.id, name });
  if (result.error) { showToast(result.error, true); return; }
  upsertCollection(result.collection);
  renderLibrary();
}

async function deleteActiveCollection() {
  const collection = getCollectionById();
  if (!collection) return;
  if (!window.confirm(`Delete "${collection.name}"?`)) return;
  const result = await api.collections.delete({ collectionId: collection.id });
  if (result.error) { showToast(result.error, true); return; }
  S.collections = S.collections.filter(item => item.id !== collection.id);
  S.activeCollectionId = null;
  hideCollectionManageModal();
  renderLibrary();
  window.SanctumDesign?.refresh();
}

async function changeActiveCollectionCover() {
  const collection = getCollectionById();
  if (!collection) return;
  const sourcePath = await api.openImageFile();
  if (!sourcePath) return;
  const result = await api.collections.setCover({ collectionId: collection.id, sourcePath });
  if (result.error) { showToast(result.error, true); return; }
  upsertCollection(result.collection);
  renderLibrary();
}

async function removeActiveCollectionCover() {
  const collection = getCollectionById();
  if (!collection?.coverPath) return;
  const result = await api.collections.removeCover({ collectionId: collection.id });
  if (result.error) { showToast(result.error, true); return; }
  upsertCollection(result.collection);
  renderLibrary();
}

function openCollectionManageModal() {
  const collection = getCollectionById();
  if (!collection) return;
  S.collectionDraftBookIds = [...(collection.bookIds || [])];
  renderCollectionManageList();
  show($('collection-manage-modal'));
}

function hideCollectionManageModal() {
  S.collectionDraftBookIds = [];
  hide($('collection-manage-modal'));
}

function renderCollectionManageList() {
  const list = $('collection-manage-list');
  const collection = getCollectionById();
  if (!list || !collection) return;
  const selected = new Set(S.collectionDraftBookIds);
  const orderedBooks = S.collectionDraftBookIds
    .map(id => S.books.find(book => String(book.id) === String(id)))
    .filter(Boolean);
  const remainingBooks = S.books.filter(book => SanctumMedia.inferMediaKind(book) === collection.mediaKind && !selected.has(String(book.id)));
  const rows = [...orderedBooks, ...remainingBooks];
  list.innerHTML = rows.map(book => {
    const selectedNow = selected.has(String(book.id));
    const img = collectionCoverImage(book);
    const idx = S.collectionDraftBookIds.findIndex(id => String(id) === String(book.id));
    return `
      <div class="collection-manage-row">
        <input type="checkbox" class="collection-manage-check" data-book-id="${book.id}" ${selectedNow ? 'checked' : ''}>
        <div class="collection-manage-thumb"${img ? ` style="background-image:url('${img}')"` : ''}></div>
        <div class="collection-manage-info">
          <div class="collection-manage-name">${escHtml(book.title)}</div>
          <div class="collection-manage-meta">${escHtml(book.author || `${book.chapterCount || 0} chapters`)}</div>
        </div>
        <div class="collection-manage-order">
          <button type="button" data-move-book-id="${book.id}" data-dir="-1" ${!selectedNow || idx <= 0 ? 'disabled' : ''}>↑</button>
          <button type="button" data-move-book-id="${book.id}" data-dir="1" ${!selectedNow || idx < 0 || idx >= S.collectionDraftBookIds.length - 1 ? 'disabled' : ''}>↓</button>
        </div>
      </div>
    `;
  }).join('');

  list.querySelectorAll('.collection-manage-check').forEach(input => {
    input.addEventListener('change', e => {
      const bookId = e.target.dataset.bookId;
      if (e.target.checked) {
        if (!S.collectionDraftBookIds.includes(bookId)) S.collectionDraftBookIds.push(bookId);
      } else {
        S.collectionDraftBookIds = S.collectionDraftBookIds.filter(id => id !== bookId);
      }
      renderCollectionManageList();
    });
  });

  list.querySelectorAll('[data-move-book-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const bookId = btn.dataset.moveBookId;
      const dir = parseInt(btn.dataset.dir, 10);
      const index = S.collectionDraftBookIds.findIndex(id => id === bookId);
      const target = index + dir;
      if (index < 0 || target < 0 || target >= S.collectionDraftBookIds.length) return;
      const next = [...S.collectionDraftBookIds];
      [next[index], next[target]] = [next[target], next[index]];
      S.collectionDraftBookIds = next;
      renderCollectionManageList();
    });
  });
}

async function saveCollectionManageModal() {
  const collection = getCollectionById();
  if (!collection) return;
  const result = await api.collections.updateBooks({
    collectionId: collection.id,
    bookIds: S.collectionDraftBookIds,
  });
  if (result.error) { showToast(result.error, true); return; }
  upsertCollection(result.collection);
  hideCollectionManageModal();
  renderLibrary();
  window.SanctumDesign?.refresh();
}

// ── Open book ────────────────────────────────────────────────────────────────
async function openBook(bookId) {
  await refreshPlaybackProgress({ applyToPlayer: false });
  // Check if it's a catalog book (in S.books with isCatalog flag)
  const catBook = S.books.find(b => String(b.id) === String(bookId) && b.isCatalog);
  if (catBook) return openCatalogBook(catBook);

  const book = await api.getBook(bookId);
  if (!book) return;

  // If the transcript panel is open showing a different book, close it so
  // stale content from the previous book is never visible while playing this one.
  if ($('transcript-panel').classList.contains('open') && KARAOKE.loadedBookId !== book.id) {
    closeTranscriptPanel();
  }

  if (S.currentBook) await saveCanonicalProgress({ reason: 'switch-book', syncMode: 'immediate' });
  const pb = PlaybackController.loadBook(book, book.playback || { chapterIndex: 0, position: 0, speed: 1 });
  S.bookmarks = await api.getBookmarks(bookId);

  // Enable Now Playing nav
  $('nav-player').disabled = false;

  renderChapterList();
  renderBookmarks();
  updatePlayerBarInfo();
  showView('player');
  updateNowPlayingDisplay();
  refreshSmartSyncButton();
  clearCommentNotificationState();
  closeCommentComposer();
  hideEpubSelectionPopup();
  resetCommentPlaybackState(pb.position || 0, S.chapterIndex);
  refreshCurrentBookComments();

  PlaybackController.playChapter(S.chapterIndex, pb.position || 0);
}

async function openCatalogBook(book) {
  await refreshPlaybackProgress({ applyToPlayer: false });
  if (!book.downloadedLocally) {
    // No streaming — prompt to download first
    const ok = confirm(`"${book.title}" hasn't been downloaded on this device yet.\n\nDownload now to play?`);
    if (ok) downloadBookWithProgress(book);
    return;
  }

  // Chapters should have filepaths from catalog:getUserLibrary.
  // If missing (e.g. just downloaded in this session before library reload),
  // build them from localPath + filename.
  if (book.chapters?.length && !book.chapters[0]?.filepath && book.localPath) {
    book.chapters = book.chapters.map(ch => ({
      ...ch,
      filepath: book.localPath + '\\' + ch.filename,
    }));
  }

  if ($('transcript-panel').classList.contains('open') && KARAOKE.loadedBookId !== book.id) {
    closeTranscriptPanel();
  }

  const freshBook = S.books.find(b => b.id === book.id) || book;
  const rawPlayback = await api.getPlayback(freshBook.id);
  if (S.currentBook) await saveCanonicalProgress({ reason: 'switch-book', syncMode: 'immediate' });
  const pb = PlaybackController.loadBook(freshBook, rawPlayback || { chapterIndex: 0, position: 0, speed: 1 });
  freshBook.playback = pb || null;
  S.bookmarks = await api.getBookmarks(freshBook.id);

  $('nav-player').disabled = false;
  renderChapterList();
  renderBookmarks();
  updatePlayerBarInfo();
  showView('player');
  updateNowPlayingDisplay();
  refreshSmartSyncButton();
  clearCommentNotificationState();
  closeCommentComposer();
  hideEpubSelectionPopup();
  resetCommentPlaybackState(pb.position || 0, S.chapterIndex);
  refreshCurrentBookComments();
  PlaybackController.playChapter(S.chapterIndex, pb.position || 0);
}

// ── Player ───────────────────────────────────────────────────────────────────
async function controllerPlayChapter(index, startPos = 0, autoPlay = true, { saveOnLoad = false } = {}) {
  const book = S.currentBook;
  if (!book) return;

  index = normalizeChapterIndex(book, index);
  const normalizedStart = normalizeProgressForBook(book, { chapterIndex: index, position: startPos, speed: S.speed });
  index = normalizedStart.chapterIndex;
  const chapter = book.chapters[index];
  if (!chapter) return;
  const estimatedDuration = getChapterDuration(book, index) || 1;
  const requestedStart = normalizedStart.position;
  const loadToken = ++S.playerLoadToken;
  S.cloudStream = null;

  S.isChapterTransition = true;
  S.activePlayerLoadToken = loadToken;
  S.playbackClock = buildPlaybackClock(book, index, audio, requestedStart);
  S.pendingProgressTiming = { book, ...S.playbackClock, remaining: Math.max(0, S.playbackClock.chapterDuration - S.playbackClock.chapterPosition) };
  debugProgress('playChapter-request', {
    ...S.pendingProgressTiming,
    loadToken,
    requestedPosition: requestedStart,
  });
  clearInterval(S.saveInterval);
  clearInterval(S.syncInterval);
  audio.pause();

  S.chapterIndex = index;
  audio.playbackRate = S.speed;
  audio.volume = S.volume;

  // Reset the visible player state immediately so chapter changes do not
  // keep showing stale time/progress from the previous chapter while the
  // next file is loading.
  renderProgressUI(S.pendingProgressTiming);
  renderChapterList();

  // Resolve audio source
  let src;
  if (book.isCatalog && book.downloadedLocally && chapter.filepath) {
    // Downloaded catalog book — play from local file
    src = pathToUrl(chapter.filepath);
  } else if (book.isCatalog && !book.downloadedLocally) {
    // Not downloaded — this shouldn't normally be reached (openCatalogBook guards it),
    // but fall back to streaming for legacy cloud-only books
    if (!navigator.onLine) {
      showPlayerMessage('No internet connection. Cannot stream this audiobook.', true);
      return;
    }
    showPlayerMessage('Loading…', false);
    const res = await api.catalog.getPresignedUrl({ s3Prefix: book.s3Prefix, filename: chapter.filename });
    if (res.error) {
      showPlayerMessage('Stream failed: ' + res.error, true);
      return;
    }
    src = res.url;
    clearPlayerMessage();
  } else if (chapter.filepath && !book.isCloudOnly) {
    src = pathToUrl(chapter.filepath);
  } else {
    // Legacy cloud-only book — fetch presigned URL via old handler
    if (!navigator.onLine && !book.cloudSource) {
      showPlayerMessage('No internet connection. Cannot stream cloud audio.', true);
      return;
    }
    showPlayerMessage('Loading from cloud…', false);
    const res = await api.s3.getPresignedUrl({ bookId: book.id, chapterIndex: index, position: requestedStart });
    if (res.error) {
      showPlayerMessage('Cloud playback failed: ' + res.error, true);
      return;
    }
    src = res.url;
    if (res.cloudStream) S.cloudStream = { ...res, bookId: book.id, chapterIndex: index };
    clearPlayerMessage();
  }

  if (loadToken !== S.activePlayerLoadToken || book.id !== S.currentBook?.id) return;
  audio.src = src;
  audio.load();
  renderSeekBarCommentDots();

  audio.addEventListener('canplay', () => {
    if (loadToken !== S.activePlayerLoadToken || index !== S.chapterIndex) {
      debugProgress('canplay-ignored', {
        book,
        chapterIndex: index,
        loadToken,
        ignored: true,
        reason: 'stale-load-token',
      });
      return;
    }
    debugProgress('canplay', {
      ...(S.pendingProgressTiming || getNormalizedPlaybackTiming({ book, chapterIndex: index, position: requestedStart })),
      loadToken,
    });
  }, { once: true });

  audio.addEventListener('loadedmetadata', () => {
    if (loadToken !== S.activePlayerLoadToken || index !== S.chapterIndex) {
      debugProgress('loadedmetadata-ignored', {
        book,
        chapterIndex: index,
        loadToken,
        ignored: true,
        reason: 'stale-load-token',
      });
      return;
    }
    const loadedClock = buildPlaybackClock(book, index, audio, requestedStart);
    S.playbackClock = loadedClock;
    S.pendingProgressTiming = { book, ...loadedClock, remaining: Math.max(0, loadedClock.chapterDuration - loadedClock.chapterPosition) };
    logPlaybackDetection(book, index, audio, loadedClock);
    debugProgress('loadedmetadata', { loadToken, ...S.pendingProgressTiming });

    const finalizePlaybackStart = (relativeStart = 0) => {
      if (loadToken !== S.activePlayerLoadToken || index !== S.chapterIndex) {
        debugProgress('chapter-start-finalize-ignored', {
          book,
          chapterIndex: index,
          loadToken,
          ignored: true,
          reason: 'stale-load-token',
        });
        return;
      }
      const clock = buildPlaybackClock(book, index, audio, relativeStart);
      S.playbackClock = clock;
      const safeStart = clock.chapterPosition;
      resetCommentPlaybackState(safeStart, index);
      S.isChapterTransition = false;
      S.pendingProgressTiming = null;
      if (saveOnLoad) {
        S.progressDirty = true;
        void saveCanonicalProgress({ reason: 'seek', syncMode: 'immediate' }).catch(console.error);
      }
      renderProgressUI({ book, ...clock, remaining: Math.max(0, clock.chapterDuration - clock.chapterPosition) });
      renderSeekBarCommentDots();
      if (autoPlay) audio.play().catch(err => console.error('Play error:', err));
    };

    const duration = loadedClock.chapterDuration || estimatedDuration;
    const resumeStart = clampProgress(requestedStart, duration);
    const startClock = buildPlaybackClock(book, index, audio, resumeStart);
    S.playbackClock = startClock;
    const mediaStartTime = toMediaTime(startClock, resumeStart);
    debugProgress('chapter-start', {
      book,
      chapterIndex: index,
      loadToken,
      duration,
      requestedPosition: resumeStart,
      mediaTime: mediaStartTime,
    });

    let finalized = false;
    let settleAttempts = 0;
    const finishAfterSeek = () => {
      if (finalized) return;
      const settled = mediaTimeSettled(audio, mediaStartTime);
      if (!settled && settleAttempts < 20) {
        settleAttempts += 1;
        try { setMediaCurrentTime(audio, mediaStartTime); } catch {}
        setTimeout(finishAfterSeek, 50);
        return;
      }
      finalized = true;
      finalizePlaybackStart(resumeStart);
    };

    audio.addEventListener('seeked', finishAfterSeek, { once: true });
    try {
      setMediaCurrentTime(audio, mediaStartTime);
    } catch (err) {
      console.warn('Initial chapter seek failed:', err);
    }
    setTimeout(finishAfterSeek, 80);

    // Trust stored chapter durations when we already have them. Some M4B files
    // report misleading browser durations after metadata loads.
    if (!book.isCloudOnly && !chapter.duration && audio.duration > 0) {
      const inferredDuration = getChapterDuration(book, index);
      chapter.duration = inferredDuration;
      api.updateChapterDuration({ bookId: book.id, chapterId: index, duration: inferredDuration });
      const lb = S.books.find(b => b.id === book.id);
      if (lb?.chapters?.[index]) lb.chapters[index].duration = inferredDuration;
    }
  }, { once: true });

  updateNowPlayingDisplay();
  updatePlayerBarInfo();
}

function showPlayerMessage(msg, isError) {
  let el = $('player-msg');
  if (!el) return;
  el.textContent = msg;
  el.className = 'player-msg' + (isError ? ' player-msg-error' : '');
  show(el);
  if (!isError) setTimeout(clearPlayerMessage, 3000);
}
function clearPlayerMessage() {
  const el = $('player-msg');
  if (el) hide(el);
}

function togglePlay() {
  return PlaybackController.togglePlay();
}

function playChapter(index, startPos = 0) {
  return PlaybackController.playChapter(index, startPos);
}

function controllerSeekTo(position, { fromScrub = false } = {}) {
  const snapshot = getCurrentPlaybackSnapshot('seekToTime') || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, position);
  const duration = snapshot.chapterDuration || Math.max(0, position);
  const nextRelative = clampProgress(position, duration);
  if (S.cloudStream?.bookId === S.currentBook?.id && (nextRelative < S.cloudStream.partStart || nextRelative >= S.cloudStream.partEnd)) {
    return controllerPlayChapter(S.chapterIndex,nextRelative,!audio.paused,{ saveOnLoad: true });
  }
  if (fromScrub && Math.abs(snapshot.chapterPosition - nextRelative) < 0.016) return;
  const clock = buildPlaybackClock(S.currentBook, S.chapterIndex, audio, nextRelative);
  clock.mediaStart = snapshot.mediaStart;
  clock.mediaEnd = snapshot.mediaEnd;
  clock.mediaMode = snapshot.mediaMode;
  clock.mediaTime = toMediaTime(clock, nextRelative);
  setMediaCurrentTime(audio, clock.mediaTime);
  S.playbackClock = clock;
  S.progressDirty = true;
  void saveCanonicalProgress({ chapterIndex: S.chapterIndex, position: nextRelative, reason: 'seek', syncMode: 'immediate' }).catch(console.error);
  debugProgress(fromScrub ? 'scrub-seek' : 'seek', { book: S.currentBook, ...clock });
  resetCommentPlaybackState(nextRelative, S.chapterIndex);
  if (!S.isSeeking || !fromScrub) updateSeekBar();
  return PlaybackController.getSnapshot('seekTo');
}

function seekToTime(position, options = {}) {
  return PlaybackController.seekTo(position, options);
}

function skip(secs) {
  return PlaybackController.skipBy(secs);
}

function prevChapter() {
  return PlaybackController.previousChapter();
}

function nextChapter() {
  return PlaybackController.nextChapter();
}

function advanceEmbeddedChapterIfNeeded() {
  if (!S.currentBook || S.isSeeking || S.isChapterTransition || !chapterUsesMergedAudio(S.currentBook, S.chapterIndex)) return false;
  const duration = activeChapterDuration();
  if (!duration) return false;
  const next = S.chapterIndex + 1;
  if (next >= S.currentBook.chapters.length) return false;
  const snapshot = getCurrentPlaybackSnapshot('advanceEmbeddedChapterIfNeeded');
  if ((snapshot?.chapterPosition || 0) < duration - 0.1) return false;
  playChapter(next, 0);
  return true;
}

function setVolume(v) {
  S.volume = Math.max(0, Math.min(1, v));
  audio.volume = S.volume;
  updateVolSlider();
}

function setSpeed(v) {
  S.speed = parseFloat(v);
  S.progressDirty = true;
  audio.playbackRate = S.speed;
  $('speed-select').value = String(S.speed);
  if ($('echo-speed')) $('echo-speed').value = String(S.speed);
  savePlayback();
}

// ── Display updates ──────────────────────────────────────────────────────────
function updateNowPlayingDisplay() {
  const book = S.currentBook;
  if (!book) return;
  const chapter = book.chapters[S.chapterIndex];
  const col = bookColor(book.title);

  // ── Album art thumbnail ──────────────────────────────────────────────────
  const artUrl = echoCoverUrl(book);
  if (artUrl) {
    $('book-art').style.background = book.isCatalog
      ? `url('${artUrl}') center/cover no-repeat, url('../assets/no-cover.jpg') center/cover no-repeat`
      : `url('${artUrl}') center/cover no-repeat`;
    $('book-art-text').style.display = 'none';
  } else {
    $('book-art').style.background = col.bg;
    $('book-art-text').style.display = '';
    $('book-art-text').style.color = col.text;
    $('book-art-text').textContent = initials(book.title);
  }

  // ── Immersive blurred background ─────────────────────────────────────────
  const bgSrc = book.bgPath || (book.isCatalog
    ? `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${book.id}/cover.jpg`
    : (book.coverUrl || book.coverPath || null));
  const bg = $('player-bg');
  if (bgSrc) {
    bg.style.cssText = [
      'position:absolute', 'inset:-80px', 'z-index:0',
      `background-image:url('${bgSrc.startsWith('http') ? bgSrc : pathToUrl(bgSrc)}')`,
      'background-size:cover', 'background-position:center',
      'filter:blur(60px) brightness(0.25) saturate(1.4)',
    ].join(';') + ';';
  } else {
    // No image — derive a vivid gradient from book hue so colour shows at low brightness
    let h = 5381;
    for (let i = 0; i < book.title.length; i++) { h = ((h << 5) + h) ^ book.title.charCodeAt(i); h = h & h; }
    const hue = Math.abs(h % 360);
    bg.style.cssText = [
      'position:absolute', 'inset:-80px', 'z-index:0',
      `background-image:linear-gradient(145deg,hsl(${hue},70%,55%) 0%,hsl(${(hue+40)%360},60%,38%) 100%)`,
      'background-size:cover',
      'filter:blur(80px) brightness(0.38) saturate(1.6)',
    ].join(';') + ';';
  }

  $('now-context').textContent = `Now Playing / ${String(book.title || '').toUpperCase()}`;
  $('now-counts').textContent = `Chapter ${S.chapterIndex + 1} · ${book.chapters.length} total`;
  $('now-progress-copy').textContent = `Chapter ${S.chapterIndex + 1} / ${book.chapters.length}`;
  $('now-title').textContent = book.title;
  const chapterLabel = book.chapters.length === 1
    ? ''
    : (chapter ? cleanChapterTitle(chapter.title, book.title, S.chapterIndex) : '');
  $('now-chapter').textContent = chapterLabel;
  const authorParts = [];
  if (book.author) authorParts.push(book.author);
  if (book.narrator) authorParts.push(`Narrated by ${book.narrator}`);
  $('now-authorline').textContent = authorParts.join(' · ');
  const reviewCount = Number(book.reviewCount || book.reviews || 0);
  $('now-rating-copy').textContent = book.rating
    ? `${Number(book.rating).toFixed(1)}${reviewCount ? ` · ${reviewCount.toLocaleString()} reviews` : ''}`
    : '';

  renderNowStars(book.rating || 0);
  updateSmartSyncButton();
  if ($('echo-player') && !$('echo-player').classList.contains('hidden')) renderEchoPlayer();
}

function updatePlayerBarInfo() {
  const book = S.currentBook;
  if (!book) return;
  const chapter = book.chapters[S.chapterIndex];
  const col = bookColor(book.title);

  const miniArtUrl = echoCoverUrl(book);
  if (miniArtUrl) {
    $('mini-art').style.background = book.isCatalog
      ? `url('${miniArtUrl}') center/cover no-repeat, url('../assets/no-cover.jpg') center/cover no-repeat`
      : `url('${miniArtUrl}') center/cover no-repeat`;
    $('mini-art-text').style.display = 'none';
  } else {
    $('mini-art').style.background = col.bg;
    $('mini-art-text').style.display = '';
    $('mini-art-text').style.color = col.text;
    $('mini-art-text').textContent = initials(book.title);
  }

  $('pb-book-title').textContent = book.title;
  $('pb-chapter-title').textContent = S.view === 'player'
    ? ((book.chapters.length > 1 && chapter)
      ? cleanChapterTitle(chapter.title, book.title, S.chapterIndex)
      : '')
    : `Ch. ${S.chapterIndex + 1} · ${fmt((S.pendingProgressTiming || getNormalizedPlaybackTiming()).chapterPosition)}`;

  if ($('body').classList.contains('hidden')) hide($('player-bar'));
  else show($('player-bar'));
  syncPlayerBarMode();
  updateEpubButton();
}

function updatePlayButton(playing) {
  toggle($('icon-play'), !playing);
  toggle($('icon-pause'), playing);
  if ($('echo-play-icon')) {
    toggle($('echo-play-icon'), !playing);
    toggle($('echo-pause-icon'), playing);
    $('echo-player')?.classList.toggle('is-playing', !!playing);
    $('echo-play')?.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }
  // EQ bars
  const bars = document.querySelectorAll('.eq-bars');
  bars.forEach(b => b.classList.toggle('paused', !playing));
}

function updateSeekBar() {
  if (S.isChapterTransition && S.pendingProgressTiming) {
    debugProgress('update-ignored-transition', { ...S.pendingProgressTiming, ignored: true, reason: 'chapter-transition' });
    renderProgressUI(S.pendingProgressTiming);
    return;
  }
  const timing = S.isSeeking && Number.isFinite(S.pendingSeekTime)
    ? getNormalizedPlaybackTiming({ position: S.pendingSeekTime })
    : getCurrentPlaybackSnapshot('updateSeekBar');
  renderProgressUI(timing);
}

function renderProgressUI(timing) {
  const safeTiming = timing || getNormalizedPlaybackTiming();
  const pbCurrent = $('pb-current');
  const pbTotal = $('pb-total');
  const pbFill = $('pb-seek-fill');
  const pbThumb = $('pb-seek-thumb');
  const pbTrack = $('pb-seek-track');
  const chCurrent = $('ch-current');
  const chTotal = $('ch-total');
  const chFill = $('ch-seek-fill');
  const chThumb = $('ch-seek-thumb');
  const chTrack = $('ch-seek-track');
  const duration = Math.max(0, Number(safeTiming.chapterDuration) || 0);
  updateEchoProgress(safeTiming);
  if (!duration) return;
  const safePosition = clampProgress(safeTiming.chapterPosition, duration);
  const pct = (safePosition / duration) * 100;
  const remaining = Math.max(0, duration - safePosition);
  S.pendingProgressTiming = S.isChapterTransition
    ? { ...safeTiming, chapterPosition: safePosition, remaining }
    : null;
  debugProgress('render', { ...safeTiming, chapterPosition: safePosition, remaining });

  pbFill.style.width = pct + '%';
  pbThumb.style.left = pct + '%';
  chFill.style.width = pct + '%';
  chThumb.style.left = pct + '%';

  pbCurrent.textContent = fmt(safePosition);
  pbTotal.textContent = fmt(duration);
  if (S.currentBook && S.view !== 'player') {
    $('pb-chapter-title').textContent = `Ch. ${S.chapterIndex + 1} · ${fmt(safePosition)}`;
  }
  chCurrent.textContent = fmt(safePosition);
  chTotal.textContent = `-${fmt(remaining)}`;

}

function paintSeekBar(position, duration) {
  const clock = buildPlaybackClock(S.currentBook, S.chapterIndex, audio, position);
  const safeDuration = duration || clock.chapterDuration;
  const safePosition = clampProgress(position, safeDuration);
  renderProgressUI({
    book: S.currentBook,
    chapterIndex: S.chapterIndex,
    chapterDuration: safeDuration,
    chapterPosition: safePosition,
    remaining: Math.max(0, safeDuration - safePosition),
    mediaStart: clock.mediaStart,
    mediaEnd: clock.mediaEnd,
    mediaMode: clock.mediaMode,
    mediaTime: toMediaTime(clock, safePosition),
  });
}

function updateChapterListHighlight() {
  document.querySelectorAll('.chapter-item').forEach((el, i) => {
    el.classList.toggle('active', i === S.chapterIndex);
    if (i === S.chapterIndex) el.scrollIntoView({ block: 'nearest' });
  });
}

function updateVolSlider() {
  const slider = $('vol-slider');
  const pct = S.volume * 100;
  slider.value = S.volume;
  slider.style.background = `linear-gradient(to right, var(--accent) ${pct}%, rgba(255,255,255,0.08) ${pct}%)`;
}

// ── Seek bar interaction ──────────────────────────────────────────────────────
function bindControllerSeekBars() {
  const getSeekTargetFromClientX = (clientX, track) => {
    const snapshot = getCurrentPlaybackSnapshot('seek-target') || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, 0);
    const duration = snapshot.chapterDuration;
    const rect = track?.getBoundingClientRect?.();
    const width = Number(rect?.width) || 0;
    const ratio = width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / width)) : 0;
    const targetPosition = clampProgress(ratio * duration, duration);
    const computedAudioTime = toMediaTime(snapshot, targetPosition);
    return { clock: snapshot, duration, rect, width, ratio, targetPosition, computedAudioTime };
  };

  const startSeek = (e, track) => {
    const target = getSeekTargetFromClientX(e.clientX, track);
    if (!track) {
      playbackDebug('seek blocked', { reason: 'missing-track' });
      return;
    }
    if (S.isChapterTransition && audio.readyState === 0) {
      playbackDebug('seek blocked', { reason: 'chapter-transition', pendingProgressTiming: S.pendingProgressTiming });
      return;
    }
    if (S.isChapterTransition) {
      S.isChapterTransition = false;
      S.pendingProgressTiming = null;
    }
    if (!target.duration) {
      playbackDebug('seek blocked', { reason: 'invalid-duration', duration: target.duration });
      return;
    }
    if (!target.width) {
      playbackDebug('seek blocked', { reason: 'zero-track-width', trackId: track.id });
      return;
    }
    S.isSeeking = true;
    S.seekTrackId = track.id;
    track.classList.add('seeking');
    applySeekTarget(target, { fromScrub: true, save: false, action: 'pointerdown' });
    if (typeof track.setPointerCapture === 'function' && e.pointerId != null) {
      try { track.setPointerCapture(e.pointerId); } catch {}
    }
  };

  const initSeek = trackId => {
    const track = $(trackId);
    track.addEventListener('pointerdown', e => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      startSeek(e, track);
    });
  };

  initSeek('pb-seek-track');
  initSeek('ch-seek-track');

  document.addEventListener('pointermove', e => {
    if (!S.isSeeking) return;
    const track = $(S.seekTrackId);
    if (!track) {
      playbackDebug('seek move blocked', { reason: 'missing-track', trackId: S.seekTrackId });
      return;
    }
    const target = getSeekTargetFromClientX(e.clientX, track);
    applySeekTarget(target, { fromScrub: true, save: false, action: 'pointermove' });
  });

  document.addEventListener('pointerup', () => finishSeek());
  document.addEventListener('pointercancel', () => finishSeek());
}

function finishSeek() {
  if (!S.isSeeking) return;
  const committedSeek = Number.isFinite(S.pendingSeekTime) ? S.pendingSeekTime : null;
  const duration = activeChapterDuration();
  const committedPosition = committedSeek != null ? clampProgress(committedSeek, duration) : null;
  $(S.seekTrackId)?.classList.remove('seeking');
  S.isSeeking = false;
  S.seekTrackId = null;
  if (S.seekRaf != null) {
    cancelAnimationFrame(S.seekRaf);
    S.seekRaf = null;
  }
  if (committedPosition != null) {
    const clock = S.playbackClock || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, committedPosition);
    const computedAudioTime = toMediaTime(clock, committedPosition);
    applySeekTarget({ duration, targetPosition: committedPosition, computedAudioTime }, { fromScrub: false, save: true, action: 'finish' });
  } else {
    playbackDebug('seek finish blocked', { reason: 'missing-committed-position', committedSeek, duration });
    updateSeekBar();
  }
  S.pendingSeekTime = null;
}

function applySeekTarget(target, { fromScrub = false, save = false, action = 'seek' } = {}) {
  const duration = target.duration || activeChapterDuration();
  const targetPosition = clampProgress(target.targetPosition, duration);
  S.pendingSeekTime = targetPosition;
  const baseClock = target.clock || S.playbackClock || buildPlaybackClock(S.currentBook, S.chapterIndex, audio, targetPosition);
  const clock = buildPlaybackClock(S.currentBook, S.chapterIndex, audio, targetPosition);
  clock.mediaStart = baseClock.mediaStart;
  clock.mediaEnd = baseClock.mediaStart + clock.chapterDuration;
  clock.mediaMode = baseClock.mediaMode;
  clock.mediaTime = toMediaTime(clock, targetPosition);
  setMediaCurrentTime(audio, clock.mediaTime);
  S.playbackClock = clock;
  renderProgressUI({ book: S.currentBook, ...clock, remaining: Math.max(0, clock.chapterDuration - clock.chapterPosition) });
  debugProgress('seek-request', {
    ...clock,
    requestedPosition: targetPosition,
    action,
  });
  resetCommentPlaybackState(targetPosition, S.chapterIndex);
  if (save) saveCanonicalProgress({ chapterIndex: S.chapterIndex, position: targetPosition, reason: action }).catch(err => console.error('Save playback error:', err));
}

function queueSeekToTime(nextTime) {
  S.pendingSeekTime = nextTime;
  if (S.seekRaf != null) return;
  S.seekRaf = requestAnimationFrame(() => {
    S.seekRaf = null;
    if (!Number.isFinite(S.pendingSeekTime)) return;
    PlaybackController.seekTo(S.pendingSeekTime, { fromScrub: true });
  });
}

function setupSeekBars() {
  PlaybackController.bindSeekBars();
}

// ── Chapter list ─────────────────────────────────────────────────────────────
function renderChapterList() {
  const book = S.currentBook;
  if (!book) return;
  const count = $('chapter-sidebar-count');
  if (count) count.textContent = `${S.chapterIndex + 1} / ${book.chapters.length}`;
  $('chapter-list').innerHTML = book.chapters.map((ch, i) => {
    const label = cleanChapterTitle(ch.title, book.title, i);
    const num = String(i + 1).padStart(2, '0');
    return `
      <div class="chapter-item${i === S.chapterIndex ? ' active' : ''}" data-index="${i}">
        <span class="chapter-num">${num}</span>
        <span class="chapter-name" title="${label}">${label}</span>
        <span class="chapter-status" aria-hidden="true">${i < S.chapterIndex ? '✓' : (i === S.chapterIndex ? '▶' : '')}</span>
      </div>`;
  }).join('');

  $('chapter-list').querySelectorAll('.chapter-item').forEach(el => {
    el.addEventListener('click', () => {
      playChapter(parseInt(el.dataset.index, 10), 0);
    });
  });
  renderEchoChapterList();
}

// ── Bookmarks ─────────────────────────────────────────────────────────────────
function renderBookmarks() {
  if (!S.bookmarks.length) {
    $('bookmark-list').innerHTML = '<p class="sidebar-empty">No bookmarks yet</p>';
    renderEchoMarkerList();
    if (EPUB.isOpen) renderEpubCommentDecorations();
    return;
  }
  $('bookmark-list').innerHTML = S.bookmarks.map(bm => `
    <div class="bookmark-item" data-id="${bm.id}">
      <div class="bookmark-info">
        <p class="bookmark-name">${bm.name}</p>
        <p class="bookmark-pos">Ch. ${bm.chapterIndex + 1} · ${fmt(bm.position)}</p>
      </div>
      <button class="bookmark-del" data-id="${bm.id}" title="Delete bookmark">✕</button>
    </div>`).join('');

  $('bookmark-list').querySelectorAll('.bookmark-item').forEach(el => {
    el.addEventListener('click', e => {
      if (e.target.classList.contains('bookmark-del')) return;
      const bm = S.bookmarks.find(b => b.id === el.dataset.id);
      if (bm) {
        if (bm.chapterIndex !== S.chapterIndex) {
          playChapter(bm.chapterIndex, bm.position);
        } else {
          seekToTime(bm.position);
        }
      }
    });
    el.querySelector('.bookmark-del').addEventListener('click', async e => {
      e.stopPropagation();
      const id = e.currentTarget.dataset.id;
      await api.deleteBookmark({ bookId: S.currentBook.id, bookmarkId: id });
      api.sync.push({ type: 'bookmark_delete', bookmarkId: id });
      S.bookmarks = S.bookmarks.filter(b => b.id !== id);
      renderBookmarks();
      });
    });

  if (EPUB.isOpen) renderEpubCommentDecorations();
  renderEchoMarkerList();
}

async function addBookmark() {
  if (!S.currentBook || !audio.src) return;
  const snapshot = getCurrentPlaybackSnapshot('addBookmark');
  show($('bm-modal'));
  $('bm-name-input').value = `Ch ${S.chapterIndex + 1} – ${fmt(snapshot?.chapterPosition || 0)}`;
  $('bm-name-input').focus();
  $('bm-name-input').select();
}

async function saveBookmark() {
  const name = $('bm-name-input').value.trim();
  if (!name) return;
  hide($('bm-modal'));

  const bm = await api.addBookmark({
    bookId: S.currentBook.id,
    chapterIndex: S.chapterIndex,
    position: getCurrentPlaybackSnapshot('saveBookmark')?.chapterPosition || 0,
    name,
  });
  S.bookmarks.push(bm);
  S.bookmarks.sort((a, b) => a.chapterIndex - b.chapterIndex || a.position - b.position);
  renderBookmarks();
  api.sync.push({ type: 'bookmark_upsert', ...bm });
}

// ── Sleep timer ───────────────────────────────────────────────────────────────
function setSleepTimer(minutes) {
  if (S.sleepTimer) clearTimeout(S.sleepTimer);
  if (S.sleepInterval) clearInterval(S.sleepInterval);

  S.sleepTimerEnd = Date.now() + minutes * 60 * 1000;
  S.sleepTimer = setTimeout(() => {
    audio.pause();
    S.sleepTimer = null;
    S.sleepTimerEnd = null;
    clearInterval(S.sleepInterval);
    hideSleepPopup();
    $('btn-sleep').classList.remove('active');
    document.querySelectorAll('.timer-opt').forEach(b => b.classList.remove('active'));
    hide($('echo-sleep-active'));
  }, minutes * 60 * 1000);

  S.sleepInterval = setInterval(updateSleepDisplay, 1000);
  $('btn-sleep').classList.add('active');
  show($('timer-active'));
  show($('echo-sleep-active'));
  updateSleepDisplay();
}

function cancelSleepTimer() {
  clearTimeout(S.sleepTimer);
  clearInterval(S.sleepInterval);
  S.sleepTimer = null;
  S.sleepTimerEnd = null;
  $('btn-sleep').classList.remove('active');
  hide($('timer-active'));
  hide($('echo-sleep-active'));
  document.querySelectorAll('.timer-opt').forEach(b => b.classList.remove('active'));
}

function updateSleepDisplay() {
  if (!S.sleepTimerEnd) return;
  const rem = Math.max(0, S.sleepTimerEnd - Date.now());
  const m = Math.floor(rem / 60000);
  const s = Math.floor((rem % 60000) / 1000);
  $('timer-remaining').textContent = `${m}:${String(s).padStart(2,'0')} remaining`;
  if ($('echo-sleep-remaining')) {
    $('echo-sleep-remaining').textContent = `${m}:${String(s).padStart(2, '0')} REMAINING`;
  }
}

function toggleSleepPopup() {
  $('sleep-popup').classList.toggle('hidden');
}
function hideSleepPopup() { hide($('sleep-popup')); }

// ── Playback persistence ──────────────────────────────────────────────────────
async function savePlayback() {
  if (!S.currentBook) return;
  await saveCanonicalProgress({ reason: 'savePlayback' });
}

async function savePlaybackAt(chapterIndex, position) {
  return saveCanonicalProgress({ chapterIndex, position, reason: 'savePlaybackAt' });
}

async function saveCanonicalProgress({ chapterIndex, position, speed, reason = 'save', syncMode = 'debounced' } = {}) {
  if (!S.currentBook) return;
  if (!S.progressDirty && audio.paused && !Number.isFinite(position)) return;
  const currentBook = S.currentBook;
  const owner = authUser?.id;
  // A laptop with a slightly earlier system clock must still be able to
  // continue from the checkpoint it just received from another device.
  const updatedAt = new Date(Math.max(Date.now(), (Date.parse(currentBook.playback?.updatedAt) || 0) + 1)).toISOString();
  const pending = S.isChapterTransition && S.pendingProgressTiming && !Number.isFinite(Number(position))
    ? S.pendingProgressTiming
    : null;
  const targetChapterIndex = normalizeChapterIndex(S.currentBook, chapterIndex ?? pending?.chapterIndex ?? S.chapterIndex);
  const snapshot = Number.isFinite(Number(position))
    ? buildPlaybackClock(S.currentBook, targetChapterIndex, audio, position)
    : pending || getCurrentPlaybackSnapshot(reason);
  if (!snapshot) return;
  const normalized = normalizeProgressForBook(S.currentBook, {
    chapterIndex: snapshot.chapterIndex,
    position: snapshot.chapterPosition,
    speed: speed ?? S.speed,
  });
  debugProgress('save-progress', { reason, ...normalized });
  S.progressDirty = false;
  let result;
  try {
    result = await api.savePlayback({ bookId: currentBook.id, chapterIndex: normalized.chapterIndex,
      position: normalized.position, speed: normalized.speed, updatedAt });
    if (result?.error) throw Error(result.error);
  } catch (error) {
    if (S.currentBook?.id === currentBook.id && authUser?.id === owner) S.progressDirty = true;
    throw error;
  }
  if (authUser?.id !== owner) return normalized;
  // Sync progress in in-memory books list
  const saved = result?.playback || { chapterIndex: normalized.chapterIndex, position: normalized.position, speed: normalized.speed, updatedAt };
  if ((Date.parse(currentBook.playback?.updatedAt) || 0) > (Date.parse(saved.updatedAt) || 0)) return normalized;
  if (result?.saved === false) {
    await acceptPlaybackProgress({ bookId: currentBook.id, ...saved });
    return normalized;
  }
  currentBook.playback = saved;
  const lb = S.books.find(b => b.id === currentBook.id);
  if (lb && (Date.parse(saved.updatedAt) || 0) >= (Date.parse(lb.playback?.updatedAt) || 0)) {
    lb.playback = saved;
  }
  // The main process durably queues and sends this exact checkpoint. A second
  // renderer push would race it and could re-publish an obsolete player state.
  return normalized;
}

async function resetBookProgress(bookId) {
  const book = S.books.find(b => String(b.id) === String(bookId));
  if (!book) return;

  await api.resetPlayback(book.id);
  delete book.playback;

  if (S.currentBook?.id === book.id) {
    audio.pause();
    S.chapterIndex = 0;
    setMediaCurrentTime(audio, 0);
    S.isPlaying = false;
    if (book.chapters?.length) {
      const firstChapter = book.chapters[0];
      $('now-counts').textContent = `Chapter 1 · ${book.chapters.length} total`;
      $('now-progress-copy').textContent = `Chapter 1 / ${book.chapters.length}`;
      $('now-chapter').textContent = book.chapters.length === 1 ? '' : cleanChapterTitle(firstChapter?.title || 'Chapter 1', book.title, 0);
    }
    paintSeekBar(0, getCurrentChapterDuration(book, 0) || Number(book.chapters?.[0]?.duration) || 1);
    updatePlayButton(false);
    renderChapterList();
    updateChapterListHighlight();
    updatePlayerBarInfo();
    resetCommentPlaybackState(0, 0);
  }

  if (authUser) {
    clearTimeout(_progressPushTimer);
    pushProgressSync({
      book,
      chapterIndex: 0,
      position: 0,
      speed: S.speed,
    });
  }

  renderLibrary();
  showToast(`Reset progress for "${book.title}".`);
}

// ── Sync helpers ──────────────────────────────────────────────────────────────

function updateSyncDot(statusOrObj) {
  window.SanctumDesign?.syncStatus(statusOrObj);
  const status = typeof statusOrObj === 'string' ? statusOrObj : (statusOrObj?.status || 'idle');
  const detail = typeof statusOrObj === 'string' ? '' : (statusOrObj?.detail || '');
  const dot = $('sync-dot');
  if (!dot) return;
  dot.className = 'sync-dot sync-' + status;
  if (status === 'local') {
    dot.title = 'Sign in required';
    const syncStatusEl = $('settings-sync-status');
    if (syncStatusEl) syncStatusEl.textContent = 'Sign in to enable account sync';
    return;
  }
  const labels = { synced: 'Synced', syncing: 'Syncing…', offline: 'Offline – changes queued', idle: '' };
  dot.title = detail ? `${labels[status] || status}: ${detail}` : (labels[status] || '');
  // Update sync status line in settings popup
  const syncStatusEl = $('settings-sync-status');
  if (syncStatusEl) syncStatusEl.textContent = labels[status] || '';
  // Show sync error in settings popup if it's open
  const errEl = $('sync-error-msg');
  if (errEl) {
    errEl.textContent = (status === 'offline' && detail) ? `Sync error: ${detail}` : '';
    errEl.classList.toggle('hidden', !(status === 'offline' && detail));
  }
}

function buildProgressSyncPayload(overrides = {}) {
  const book = overrides.book || S.currentBook;
  if (!book) return null;
  const snapshot = Number.isFinite(Number(overrides.position))
    ? buildPlaybackClock(book, overrides.chapterIndex ?? S.chapterIndex, audio, overrides.position)
    : getCurrentPlaybackSnapshot('sync');
  if (!snapshot) return null;
  const normalized = normalizeProgressForBook(book, {
    chapterIndex: overrides.chapterIndex ?? snapshot.chapterIndex,
    position: overrides.position ?? snapshot.chapterPosition,
    speed: overrides.speed ?? S.speed,
    updatedAt: overrides.updatedAt,
  });
  const chapterDuration = getChapterDuration(book, normalized.chapterIndex);
  const fraction = chapterDuration > 0
    ? Math.max(0, Math.min(1, normalized.position / chapterDuration))
    : null;
  const finalChapterIndex = Math.max(0, (book.chapters?.length || 1) - 1);
  const completed = normalized.chapterIndex === finalChapterIndex
    && chapterDuration > 0
    && normalized.position >= Math.max(0, chapterDuration - PROGRESS_END_EPSILON);
  return {
    type: 'progress',
    bookId: book.id,
    bookTitle: book.title,
    chapterIndex: normalized.chapterIndex,
    position: normalized.position,
    speed: normalized.speed,
    fraction,
    completed,
    metadata: {
      chapterIndex: normalized.chapterIndex,
      player: 'sanctum-desktop',
    },
    updatedAt: normalized.updatedAt || overrides.updatedAt,
  };
}

function pushProgressSync(overrides = {}) {
  if (!authUser) return;
  const payload = buildProgressSyncPayload(overrides);
  if (payload) api.sync.push(payload);
}

function schedulePushProgress(overrides = {}) {
  if (!authUser) return;
  clearTimeout(_progressPushTimer);
  _progressPushTimer = setTimeout(() => pushProgressSync(overrides), 3000);
}

// ── Toast ─────────────────────────────────────────────────────────────────────
let _toastTimer = null;
function showToast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' toast-error' : ' toast-success');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}

function firstPresentValue(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value != null && String(value).trim()) return String(value).trim();
  }
  return '';
}

function formatCommentToastContext(comment) {
  const pieces = [];
  const chapterIndex = Number(comment?.chapterIndex);
  if (Number.isFinite(chapterIndex) && chapterIndex >= 0) pieces.push(`Ch ${chapterIndex + 1}`);
  const timestamp = Number(comment?.audioTimestampSeconds);
  if (Number.isFinite(timestamp) && timestamp >= 0) pieces.push(fmt(timestamp));
  return pieces.join(' · ');
}

function normalizeCommentToastData(comment) {
  const username = firstPresentValue(comment, [
    'displayName',
    'display_name',
    'username',
    'userName',
    'name',
    'author',
  ]) || 'User';
  const text = firstPresentValue(comment, [
    'comment_text',
    'commentText',
    'text',
    'content',
    'body',
    'comment',
  ]);
  return {
    username,
    text,
    context: formatCommentToastContext(comment),
  };
}

function flushCommentToast() {
  const toast = $('comment-toast');
  if (!toast) return;
  clearTimeout(COMMENTS.toastShowTimer);
  clearTimeout(COMMENTS.toastHideTimer);
  COMMENTS.activeToast = null;
  if (COMMENTS.toastQueue.length) {
    COMMENTS.toastShowTimer = setTimeout(showNextCommentToast, 120);
  } else {
    toast.classList.add('hidden');
  }
}

function showNextCommentToast() {
  const toast = $('comment-toast');
  if (!toast || COMMENTS.activeToast || !COMMENTS.toastQueue.length) return;

  const next = COMMENTS.toastQueue.shift();
  COMMENTS.activeToast = next;
  $('comment-toast-user').textContent = `${next.username}:`;
  $('comment-toast-message').textContent = next.text;
  const contextEl = $('comment-toast-context');
  contextEl.textContent = next.context;
  contextEl.classList.toggle('hidden', !next.context);

  toast.classList.remove('hidden');
  clearTimeout(COMMENTS.toastShowTimer);
  clearTimeout(COMMENTS.toastHideTimer);
  COMMENTS.toastShowTimer = setTimeout(() => {
    toast.classList.add('hidden');
    COMMENTS.toastHideTimer = setTimeout(flushCommentToast, 280);
  }, 3000);
}

function enqueueCommentToast(comment) {
  const normalized = normalizeCommentToastData(comment);
  if (!normalized.text) return;
  COMMENTS.toastQueue.push(normalized);
  if (!COMMENTS.activeToast) showNextCommentToast();
  api.comments.notifyReached({
    commentId: comment.id,
    username: comment.username || 'Unknown',
    text: comment.text || '',
    chapterIndex: comment.chapterIndex,
    audioTimestampSeconds: comment.audioTimestampSeconds,
  });
}

function escapeAttr(value) {
  return escHtml(value).replace(/"/g, '&quot;');
}

function getCurrentBookComments() {
  return COMMENTS.byBookId[String(S.currentBook?.id || '')] || [];
}

function findCommentById(commentId) {
  return getCurrentBookComments().find(comment => String(comment.id) === String(commentId)) || null;
}

function upsertCurrentBookComment(comment) {
  const comments = getCurrentBookComments();
  const next = comments.filter(item => String(item.id) !== String(comment.id));
  next.push(comment);
  setCurrentBookComments(next);
}

function sortComments(comments) {
  return [...comments].sort((a, b) =>
    (a.chapterIndex - b.chapterIndex)
    || ((a.audioTimestampSeconds || 0) - (b.audioTimestampSeconds || 0))
    || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
}

function setCurrentBookComments(comments) {
  if (!S.currentBook) return;
  COMMENTS.byBookId[String(S.currentBook.id)] = sortComments(comments || []);
}


function clearCommentNotificationState() {
  COMMENTS.triggeredIds.clear();
  COMMENTS.toastQueue = [];
  COMMENTS.activeToast = null;
  COMMENTS.activeDetailCommentId = null;
  COMMENTS.activeDetailAnchor = null;
  clearTimeout(COMMENTS.toastShowTimer);
  clearTimeout(COMMENTS.toastHideTimer);
  $('comment-toast')?.classList.add('hidden');
  $('comment-detail-popup')?.classList.add('hidden');
}

function canDeleteComment(comment) {
  return !!comment && !!authUser && String(comment.userId || '') === String(authUser.id || '');
}

function seekToComment(comment) {
  if (!comment) return;
  const chapterIndex = Number(comment.chapterIndex || 0);
  const timestamp = Number(comment.audioTimestampSeconds || 0);
  if (chapterIndex !== S.chapterIndex) {
    playChapter(chapterIndex, timestamp);
  } else {
    seekToTime(timestamp);
  }
}

function hideCommentDetailPopup() {
  COMMENTS.activeDetailCommentId = null;
  COMMENTS.activeDetailAnchor = null;
  hide($('comment-detail-popup'));
}

function openCommentDetailPopup(comment, anchorEl) {
  const popup = $('comment-detail-popup');
  if (!popup || !comment) return;
  COMMENTS.activeDetailCommentId = String(comment.id);
  COMMENTS.activeDetailAnchor = anchorEl || null;
  $('comment-detail-user').textContent = comment.username || 'User';
  $('comment-detail-meta').textContent = commentTimeLabel(comment);
  $('comment-detail-text').textContent = comment.text || '';
  toggle($('comment-detail-delete'), canDeleteComment(comment));
  show(popup);
  positionFloatingPopup(popup, anchorEl, {
    x: window.innerWidth / 2 - 180,
    y: window.innerHeight - 260,
  });
}

function activateComment(commentId, anchorEl) {
  const comment = findCommentById(commentId);
  if (!comment) return;
  seekToComment(comment);
  openCommentDetailPopup(comment, anchorEl);
}

function attachCommentTarget(el, commentId) {
  if (!el) return;
  el.type = 'button';
  el.dataset.commentId = String(commentId);
  el.addEventListener('pointerdown', e => e.stopPropagation());
  el.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    activateComment(commentId, el);
  });
  attachCommentDeleteMenu(el, commentId);
}

function resetCommentPlaybackState(playbackTime = null, chapterIndex = S.chapterIndex || 0) {
  if (!Number.isFinite(Number(playbackTime))) {
    playbackTime = getCurrentPlaybackSnapshot('resetCommentPlaybackState')?.chapterPosition || 0;
  }
  COMMENTS.triggeredIds.clear();
  COMMENTS.lastBookId = String(S.currentBook?.id || '');
  COMMENTS.lastChapterIndex = chapterIndex;
  COMMENTS.lastPlaybackTime = playbackTime;
  for (const comment of getCurrentBookComments()) {
    if (comment.chapterIndex !== chapterIndex) continue;
    if ((comment.audioTimestampSeconds || 0) < Math.max(0, playbackTime - 0.35)) {
      COMMENTS.triggeredIds.add(String(comment.id));
    }
  }
}

function closeCommentComposer() {
  COMMENTS.composerContext = null;
  $('comment-drop-input').value = '';
  $('comment-drop-meta').textContent = '';
  hide($('comment-drop-popup'));
}


function hideEpubSelectionPopup() {
  COMMENTS.epubSelection = null;
  hide($('epub-selection-popup'));
}

function positionFloatingPopup(popup, anchorEl, { x = window.innerWidth - 360, y = window.innerHeight - 220 } = {}) {
  const rect = anchorEl?.getBoundingClientRect?.();
  const width = popup.offsetWidth || popup.getBoundingClientRect().width || 320;
  const height = popup.offsetHeight || popup.getBoundingClientRect().height || 200;
  const left = rect
    ? Math.min(window.innerWidth - width - 12, Math.max(12, rect.left + rect.width / 2 - width / 2))
    : Math.min(window.innerWidth - width - 12, Math.max(12, x));
  const top = rect
    ? Math.min(window.innerHeight - height - 12, Math.max(12, rect.bottom + 10))
    : Math.min(window.innerHeight - height - 12, Math.max(12, y));
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}


function enqueueTimedComments() {
  if (!S.currentBook) return;
  const currentBookId = String(S.currentBook.id);
  const currentTime = getCurrentPlaybackSnapshot('comments')?.chapterPosition || 0;
  const lastTime = COMMENTS.lastPlaybackTime || 0;
  const playbackJumped = Math.abs(currentTime - lastTime) > 2;
  if (COMMENTS.lastBookId !== currentBookId
    || COMMENTS.lastChapterIndex !== S.chapterIndex
    || currentTime + 1 < lastTime
    || playbackJumped) {
    resetCommentPlaybackState(currentTime, S.chapterIndex);
    return;
  }

  for (const comment of getCurrentBookComments()) {
    if (comment.chapterIndex !== S.chapterIndex) continue;
    if (comment.userId === authUser?.id) continue;
    const key = String(comment.id);
    if (COMMENTS.triggeredIds.has(key)) continue;
    const timestamp = comment.audioTimestampSeconds || 0;
    if (timestamp > lastTime - 0.1 && timestamp <= currentTime + 0.35) {
      COMMENTS.triggeredIds.add(key);
      enqueueCommentToast(comment);
    }
  }

  COMMENTS.lastBookId = currentBookId;
  COMMENTS.lastChapterIndex = S.chapterIndex;
  COMMENTS.lastPlaybackTime = currentTime;
}


function collectTranscriptWordEntries(container, chapterIndex) {
  return Array.from(container.querySelectorAll(`.tp-word[data-chapter="${chapterIndex}"]`)).map(span => ({
    span,
    start: parseFloat(span.dataset.start) || 0,
    end: parseFloat(span.dataset.end) || 0,
  }));
}

function findClosestTranscriptWord(entries, timestamp) {
  if (!entries.length) return null;
  let best = entries[0];
  let bestDistance = Math.abs((best.start || 0) - timestamp);
  for (const entry of entries) {
    if (timestamp >= entry.start && timestamp <= entry.end) return entry;
    const distance = Math.min(
      Math.abs((entry.start || 0) - timestamp),
      Math.abs((entry.end || entry.start || 0) - timestamp)
    );
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return best;
}

function renderTranscriptMarkersIn(container) {
  container.querySelectorAll('.tp-comment-marker-wrap').forEach(node => node.remove());
  const comments = getCurrentBookComments();
  if (!comments.length) return;

  const commentsByChapter = new Map();
  for (const comment of comments) {
    if (!commentsByChapter.has(comment.chapterIndex)) commentsByChapter.set(comment.chapterIndex, []);
    commentsByChapter.get(comment.chapterIndex).push(comment);
  }

  for (const [chapterIndex, chapterComments] of commentsByChapter) {
    const entries = collectTranscriptWordEntries(container, chapterIndex);
    if (!entries.length) continue;

    const groups = new Map();
    for (const comment of chapterComments) {
      const target = findClosestTranscriptWord(entries, comment.audioTimestampSeconds || 0);
      if (!target) continue;
      const key = `${target.start}:${target.end}`;
      if (!groups.has(key)) groups.set(key, { target: target.span, comments: [] });
      groups.get(key).comments.push(comment);
    }

    for (const group of groups.values()) {
      const wrap = document.createElement('span');
      wrap.className = 'tp-comment-marker-wrap';
      for (const comment of group.comments.slice(0, 5)) {
        const btn = document.createElement('button');
        btn.className = 'tp-comment-marker';
        btn.title = `${comment.username}: ${comment.text}`;
        btn.style.background = `hsl(${avatarHue(comment.username)},72%,40%)`;
        btn.textContent = (comment.username || 'U')[0]?.toUpperCase() || 'U';
        attachCommentTarget(btn, comment.id);
        wrap.appendChild(btn);
      }
      group.target.insertAdjacentElement('afterend', wrap);
    }
  }
}

function decorateEpubParagraph(text, chapterIndex, paragraphIndex) {
  const matches = [];
  const lower = String(text || '').toLowerCase();
  for (const comment of getCurrentBookComments()) {
    const selectedText = String(comment.selectedText || '').trim();
    if (!selectedText) continue;
    const explicitChapter = Number.isFinite(comment.epubChapterIndex) ? comment.epubChapterIndex : null;
    const explicitParagraph = Number.isFinite(comment.epubParagraphIndex) ? comment.epubParagraphIndex : null;
    if (explicitChapter != null && explicitChapter !== chapterIndex) continue;
    if (explicitParagraph != null && explicitParagraph !== paragraphIndex) continue;
    if (explicitChapter == null && EPUB.chapters[chapterIndex]?.syncIndex !== comment.chapterIndex) continue;

    const start = lower.indexOf(selectedText.toLowerCase());
    if (start < 0) continue;
    matches.push({
      start,
      end: start + selectedText.length,
      comment,
    });
  }

  if (!matches.length) return escHtml(text);

  matches.sort((a, b) => a.start - b.start || a.end - b.end);
  let html = '';
  let cursor = 0;
  for (const match of matches) {
    if (match.start < cursor) continue;
    html += escHtml(text.slice(cursor, match.start));
    html += `<button class="epub-comment-underline" type="button" data-comment-id="${escapeAttr(match.comment.id)}" title="${escapeAttr(`${match.comment.username || 'User'}: ${match.comment.text || ''}`)}">${escHtml(text.slice(match.start, match.end))}</button>`;
    cursor = match.end;
  }
  html += escHtml(text.slice(cursor));
  return html;
}

function getEpubBookmarkParagraphMap() {
  const map = new Map();
  const book = S.currentBook;
  if (!book || !Array.isArray(S.bookmarks) || !S.bookmarks.length || !Array.isArray(EPUB.chapters)) return map;

  for (const bookmark of S.bookmarks) {
    const audioChapterIndex = Number(bookmark?.chapterIndex);
    if (!Number.isFinite(audioChapterIndex)) continue;
    const epubChapterIndex = EPUB.chapters.findIndex(ch => Number(ch?.syncIndex) === audioChapterIndex);
    if (epubChapterIndex < 0) continue;

    const paragraphs = EPUB.chapters[epubChapterIndex]?.paragraphs || [];
    if (!paragraphs.length) continue;

    const chapterDuration = Number(book?.chapters?.[audioChapterIndex]?.duration) || 0;
    const bookmarkPosition = Math.max(0, Number(bookmark?.position) || 0);
    const ratio = chapterDuration > 0 ? Math.max(0, Math.min(1, bookmarkPosition / chapterDuration)) : 0;
    const paragraphIndex = Math.max(0, Math.min(paragraphs.length - 1, Math.round(ratio * Math.max(0, paragraphs.length - 1))));
    const key = `${epubChapterIndex}:${paragraphIndex}`;
    const existing = map.get(key) || [];
    existing.push(bookmark);
    map.set(key, existing);
  }

  return map;
}

function renderEpubCommentDecorations() {
  const textEl = $('epub-text');
  if (!textEl || !EPUB.chapters.length) return;
  const bookmarkMap = getEpubBookmarkParagraphMap();

  textEl.querySelectorAll('.epub-para').forEach(paraEl => {
    const chapterIndex = parseInt(paraEl.dataset.chapter, 10);
    const paragraphIndex = parseInt(paraEl.dataset.idx, 10);
    const text = EPUB.chapters[chapterIndex]?.paragraphs?.[paragraphIndex] || '';
    paraEl.innerHTML = decorateEpubParagraph(text, chapterIndex, paragraphIndex);
    const bookmarks = bookmarkMap.get(`${chapterIndex}:${paragraphIndex}`) || [];
    paraEl.classList.toggle('epub-bookmark-highlight', bookmarks.length > 0);
    paraEl.title = bookmarks.length
      ? bookmarks.map(bm => `${bm.name || 'Bookmark'} (${fmt(bm.position || 0)})`).join('\n')
      : '';
  });
  updateEpubSearchDecorations();
}

async function deleteComment(commentId) {
  const result = await api.comments.delete({ commentId });
  if (result.error) { showToast(result.error, true); return false; }
  setCurrentBookComments(getCurrentBookComments().filter(c => String(c.id) !== String(commentId)));
  renderCommentMarkers();
  if (String(COMMENTS.activeDetailCommentId || '') === String(commentId)) hideCommentDetailPopup();
  return true;
}

function attachCommentDeleteMenu(el, commentId) {
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    const comment = findCommentById(commentId);
    if (!canDeleteComment(comment)) return;
    if (window.confirm('Delete this comment?')) deleteComment(commentId);
  });
}

function renderSeekBarCommentDots() {
  const tracks = ['pb-seek-track', 'ch-seek-track'].map($).filter(Boolean);
  tracks.forEach(track => track.querySelectorAll('.seek-comment-dot').forEach(d => d.remove()));
  const duration = activeChapterDuration();
  if (!duration) return;
  const comments = getCurrentBookComments().filter(c => c.chapterIndex === S.chapterIndex && c.audioTimestampSeconds >= 0);
  for (const comment of comments) {
    const pct = (comment.audioTimestampSeconds / duration) * 100;
    if (pct < 0 || pct > 100) continue;
    for (const track of tracks) {
      const dot = document.createElement('button');
      dot.className = 'seek-comment-dot';
      dot.style.left = pct + '%';
      dot.title = `${comment.username || 'User'}: ${comment.text}`;
      attachCommentTarget(dot, comment.id);
      track.appendChild(dot);
    }
  }
}

function renderCommentMarkers() {
  if ($('tp-body').children.length) renderTranscriptMarkersIn($('tp-body'));
  if ($('rfs-body').children.length) renderTranscriptMarkersIn($('rfs-body'));
  renderEpubCommentDecorations();
  renderSeekBarCommentDots();
  const activeComment = findCommentById(COMMENTS.activeDetailCommentId);
  if (activeComment) openCommentDetailPopup(activeComment, COMMENTS.activeDetailAnchor);
  else hideCommentDetailPopup();
}

async function refreshCurrentBookComments() {
  if (!authUser || !S.currentBook) return;
  const token = ++COMMENTS.requestToken;
  const bookId = String(S.currentBook.id);
  const result = await api.comments.getBook({ bookId });
  if (token !== COMMENTS.requestToken || String(S.currentBook?.id || '') !== bookId) return;
  if (result.error) {
    console.warn('Comment refresh failed:', result.error);
    return;
  }
  setCurrentBookComments(result.comments || []);
  resetCommentPlaybackState();
  renderCommentMarkers();
}

function ensureCommentPolling() {
  clearInterval(COMMENTS.pollTimer);
  COMMENTS.pollTimer = null;
}

function openCommentComposer(context = {}) {
  if (!S.currentBook || !authUser) return;
  const snapshot = getCurrentPlaybackSnapshot('commentComposer');
  COMMENTS.composerContext = {
    bookId: S.currentBook.id,
    chapterIndex: S.chapterIndex,
    audioTimestampSeconds: Number((snapshot?.chapterPosition || 0).toFixed(3)),
    selectedText: context.selectedText || null,
    epubChapterIndex: context.epubChapterIndex ?? null,
    epubParagraphIndex: context.epubParagraphIndex ?? null,
  };
  $('comment-drop-input').value = '';
  $('comment-drop-meta').textContent = commentTimeLabel(COMMENTS.composerContext);
  show($('comment-drop-popup'));
  hideCommentDetailPopup();
  requestAnimationFrame(() => $('comment-drop-input').focus());
}

async function submitCommentComposer() {
  const text = $('comment-drop-input').value.trim();
  if (!text || !COMMENTS.composerContext) return;
  const result = await api.comments.create({
    ...COMMENTS.composerContext,
    text,
  });
  if (result.error) {
    showToast(result.error, true);
    return;
  }
  upsertCurrentBookComment(result.comment);
  renderCommentMarkers();
  closeCommentComposer();
  showToast('Comment saved.');
  refreshCurrentBookComments();
}

function updateEpubSelectionFromRange() {
  if (!EPUB.isOpen) return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    hideEpubSelectionPopup();
    return;
  }
  const range = selection.getRangeAt(0);
  if (!$('epub-text').contains(range.commonAncestorContainer)) {
    hideEpubSelectionPopup();
    return;
  }
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  const startNode = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
  const paraEl = startNode?.closest('.epub-para');
  const sectionEl = startNode?.closest('.epub-section');
  if (!text || !paraEl || !sectionEl) {
    hideEpubSelectionPopup();
    return;
  }

  COMMENTS.epubSelection = {
    text,
    chapterIndex: parseInt(sectionEl.dataset.chapter, 10),
    paragraphIndex: parseInt(paraEl.dataset.idx, 10),
  };
  const popup = $('epub-selection-popup');
  show(popup);
  positionFloatingPopup(popup, null, {
    x: range.getBoundingClientRect().left,
    y: range.getBoundingClientRect().bottom + 12,
  });
}

// ── Confirm dialog ────────────────────────────────────────────────────────────
let _confirmResolve = null;
function showConfirmDialog(title, body) {
  return new Promise(resolve => {
    _confirmResolve = resolve;
    $('confirm-title').textContent = title;
    $('confirm-msg').textContent   = body;
    show($('confirm-modal'));
  });
}
function _confirmSetup() {
  $('confirm-ok').addEventListener('click', () => {
    hide($('confirm-modal'));
    if (_confirmResolve) { _confirmResolve(true); _confirmResolve = null; }
  });
  $('confirm-cancel').addEventListener('click', () => {
    hide($('confirm-modal'));
    if (_confirmResolve) { _confirmResolve(false); _confirmResolve = null; }
  });
  $('confirm-modal').addEventListener('click', e => {
    if (e.target === $('confirm-modal')) {
      hide($('confirm-modal'));
      if (_confirmResolve) { _confirmResolve(false); _confirmResolve = null; }
    }
  });
}

// ── EPUB Reader ───────────────────────────────────────────────────────────────


function updateEpubButton() {
  const book = S.currentBook;
  const hasEpub = !!(book?.hasEpub || book?.epubPath);
  toggle($('btn-epub'), hasEpub);
  toggle($('btn-epub-open'), hasEpub);
  $('btn-epub').classList.toggle('epub-active', hasEpub && EPUB.isOpen);
  $('btn-epub-open').classList.toggle('epub-active', hasEpub && EPUB.isOpen);
  $('btn-epub-open').innerHTML = EPUB.isOpen
    ? 'Close EPUB'
    : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg> Open EPUB · Follow along';
}

function setPlayerSidebarVisibility() {
  const showPanels = S.view === 'player' && (!EPUB.isOpen || EPUB.audioPanelsOpen);
  toggle($('player-sidepanel'), showPanels);
  toggle($('chapter-sidebar'), showPanels);
  toggle($('bookmarks-sidebar'), showPanels);
  toggle($('sidebar-collections-wrap'), (S.view === 'library' || S.view === 'player') && !S.activeCollectionId);
}

function applyEpubLayoutState() {
  document.body.classList.toggle('epub-hide-app-sidebar', EPUB.isOpen && !EPUB.appSidebarOpen);
  document.body.classList.toggle('epub-hide-audio-panels', EPUB.isOpen && !EPUB.audioPanelsOpen);
  document.body.classList.toggle('epub-focus-mode', EPUB.isOpen && EPUB.readerOnly);
  $('epub-toc').classList.toggle('hidden', !EPUB.tocOpen);
  $('epub-app-sidebar-btn').classList.toggle('active', EPUB.appSidebarOpen);
  $('epub-audio-panels-btn').classList.toggle('active', EPUB.audioPanelsOpen);
  $('epub-toc-btn').classList.toggle('active', EPUB.tocOpen);
  $('epub-reader-mode-btn').classList.toggle('active', EPUB.readerOnly);
  setPlayerSidebarVisibility();
}

function setReaderOnlyMode(on) {
  EPUB.readerOnly = !!on;
  if (EPUB.readerOnly) {
    EPUB.appSidebarOpen = false;
    EPUB.audioPanelsOpen = false;
    EPUB.tocOpen = false;
  } else {
    EPUB.appSidebarOpen = true;
    EPUB.audioPanelsOpen = true;
    EPUB.tocOpen = true;
  }
  applyEpubLayoutState();
}

function normalizeEpubChapterTitle(rawTitle, bookTitle, index, paragraphs = []) {
  const collapse = s => String(s || '').replace(/\s+/g, ' ').trim();
  const normalize = s => collapse(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const looksLikeFileName = s => /\.(xhtml|html|htm|opf|ncx)$/i.test(s || '');
  const looksLikeGarbage = s => {
    const c = collapse(s);
    if (!c) return true;
    if (looksLikeFileName(c)) return true;
    if (normalize(c) === normalize(bookTitle)) return true;
    if (bookTitle && normalize(c).startsWith(normalize(bookTitle)) && c.length > Math.max(bookTitle.length + 18, 44)) return true;
    if (c.length > 90 && !/^ch(?:apter)?\.?\s*\d+/i.test(c)) return true;
    if (/^(untitled|toc|contents?|section|part)$/i.test(c)) return true;
    return false;
  };

  const candidates = [
    rawTitle,
    paragraphs[0],
    paragraphs.find(p => /^ch(?:apter)?\.?\s*\d+/i.test(collapse(p))),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const clean = cleanChapterTitle(collapse(candidate), bookTitle, index);
    if (!looksLikeGarbage(clean) && clean.length <= 80) return clean;
  }

  return `Chapter ${index + 1}`;
}

function applyEpubReaderSettings() {
  const s = EPUB.settings;
  const reader = $('epub-reader');
  const text = $('epub-text');
  if (!reader || !text) return;

  reader.style.setProperty('--epub-font',          s.fontFamily);
  reader.style.setProperty('--epub-size',          s.fontSize + 'px');
  reader.style.setProperty('--epub-lh',            s.lineHeight);
  reader.style.setProperty('--epub-ls',            s.letterSpacing + 'px');
  reader.style.setProperty('--epub-ws',            s.wordSpacing + 'px');
  reader.style.setProperty('--epub-para-spacing',  s.paragraphSpacing + 'px');
  reader.style.setProperty('--epub-margin-h',      s.marginH + 'px');
  reader.style.setProperty('--epub-align',         s.textAlign);
  reader.style.setProperty('--epub-hyphens',       s.hyphenation ? 'auto' : 'manual');
  const colWidth = EPUB_COLUMN_WIDTHS[s.columnWidth];
  reader.style.setProperty('--epub-col-width',     colWidth > 0 ? colWidth + 'px' : '100%');
  reader.style.background = s.bgColor;
  text.style.color = s.textColor;
}

function syncEpubFontSizeControls() {
  const slider = $('es-size');
  const value = $('es-size-val');
  if (slider) slider.value = String(EPUB.settings.fontSize);
  if (value) value.textContent = `${EPUB.settings.fontSize}px`;
}

function setEpubFontSize(nextSize) {
  const clamped = Math.max(12, Math.min(32, Math.round(Number(nextSize) || EPUB.settings.fontSize)));
  if (clamped === EPUB.settings.fontSize) return;
  EPUB.settings.fontSize = clamped;
  syncEpubFontSizeControls();
  applyEpubReaderSettings();
  scheduleEpubSettingsSave();
}

function currentEpubScrollFraction() {
  const scroll = $('epub-scroll');
  if (!scroll) return 0;
  const max = scroll.scrollHeight - scroll.clientHeight;
  return max > 0 ? Math.max(0, Math.min(1, scroll.scrollTop / max)) : 0;
}

function setActiveEpubChapter(chapterIdx, { updateScroll = false } = {}) {
  if (!EPUB.chapters.length) return;
  chapterIdx = Math.max(0, Math.min(chapterIdx, EPUB.chapters.length - 1));
  EPUB.currentChapter = chapterIdx;
  const chapter = EPUB.chapters[chapterIdx];

  $('epub-toc-list').querySelectorAll('.epub-toc-item').forEach((el, i) => {
    el.classList.toggle('active', i === chapterIdx);
    if (updateScroll && i === chapterIdx) {
      el.scrollIntoView({ block: 'nearest', behavior: EPUB.currentScrollSource === 'user' ? 'auto' : 'smooth' });
    }
  });

  $('epub-text').querySelectorAll('.epub-section').forEach((el, i) => {
    el.classList.toggle('active', i === chapterIdx);
  });

  if (S.currentBook) {
    $('epub-hdr-book').textContent = S.currentBook.title;
    $('epub-hdr-chapter').textContent = chapter.title || `Chapter ${chapterIdx + 1}`;
  }

  updateEpubProgress();
  updateEpubTimeEstimate();
}

function scrollToEpubChapter(chapterIdx, { restoreScroll = false, behavior = 'smooth', source = 'nav' } = {}) {
  if (!EPUB.chapters.length) return;
  chapterIdx = Math.max(0, Math.min(chapterIdx, EPUB.chapters.length - 1));
  const scroll = $('epub-scroll');
  const section = EPUB.sectionEls[chapterIdx];
  if (!scroll || !section) return;

  EPUB.currentScrollSource = source;
  EPUB.scrollReleaseAt = Date.now() + (behavior === 'smooth' ? 500 : 120);
  const savedPos = EPUB.lastPosition;
  const nextTop = EPUB.sectionEls[chapterIdx + 1]?.offsetTop ?? scroll.scrollHeight;
  const sectionSpan = Math.max(1, nextTop - section.offsetTop);
  const sectionProgress = restoreScroll && savedPos?.sectionIndex === chapterIdx
    ? Math.max(0, Math.min(1, Number(savedPos.sectionProgress) || 0))
    : 0;
  const top = Math.max(0, section.offsetTop + (sectionSpan * sectionProgress) - 8);
  scroll.scrollTo({ top, behavior });
  setActiveEpubChapter(chapterIdx, { updateScroll: true });
}

function detectActiveEpubChapterFromScroll() {
  if (!EPUB.isOpen || !EPUB.sectionEls.length) return;
  const scroll = $('epub-scroll');
  if (!scroll) return;
  const anchor = scroll.scrollTop + Math.min(scroll.clientHeight * 0.28, 180);
  let activeIdx = 0;
  for (let i = EPUB.sectionEls.length - 1; i >= 0; i--) {
    if (EPUB.sectionEls[i].offsetTop <= anchor) {
      activeIdx = i;
      break;
    }
  }
  setActiveEpubChapter(activeIdx, { updateScroll: true });
}

function queueActiveEpubDetection() {
  if (EPUB.activeRaf) cancelAnimationFrame(EPUB.activeRaf);
  EPUB.activeRaf = requestAnimationFrame(() => {
    EPUB.activeRaf = null;
    detectActiveEpubChapterFromScroll();
  });
}

function renderEpubContent() {
  const text = $('epub-text');
  text.innerHTML = EPUB.chapters.map((chapter, chapterIdx) => {
    const heading = escHtml(chapter.title || `Chapter ${chapterIdx + 1}`);
    const paragraphs = chapter.paragraphs.map((para, i) =>
      `<p class="epub-para" data-idx="${i}" data-chapter="${chapterIdx}">${escHtml(para)}</p>`
    ).join('');
    return `<section class="epub-section" data-chapter="${chapterIdx}">
      <h2 class="epub-section-title serif">${heading}</h2>
      ${paragraphs}
    </section>`;
  }).join('');

  EPUB.sectionEls = Array.from(text.querySelectorAll('.epub-section'));
  renderEpubCommentDecorations();
  updateEpubSearchDecorations();
}

function updateEpubProgress() {
  if (!EPUB.chapters.length) return;
  const scroll = $('epub-scroll');
  if (!scroll) return;
  const chProgress = currentEpubScrollFraction();
  const pct = ((EPUB.currentChapter + chProgress) / EPUB.chapters.length) * 100;
  const fill = $('epub-progress-fill');
  if (fill) fill.style.width = pct + '%';
}

function updateEpubTimeEstimate() {
  const ch = EPUB.chapters[EPUB.currentChapter];
  if (!ch) return;
  const words = ch.paragraphs.join(' ').split(/\s+/).length;
  const WPM = 250;
  const mins = Math.max(1, Math.ceil((words * (1 - currentEpubScrollFraction())) / WPM));
  const el = $('epub-time-est');
  if (el) el.textContent = mins < 60
    ? `~${mins} min left`
    : `~${Math.round(mins / 60 * 10) / 10} hr left`;
}

function renderEpubTOC() {
  const list = $('epub-toc-list');
  list.innerHTML = EPUB.chapters.map((ch, i) =>
    `<button class="epub-toc-item${i === EPUB.currentChapter ? ' active' : ''}" data-idx="${i}">${escHtml(ch.title || `Section ${i + 1}`)}</button>`
  ).join('');
  list.querySelectorAll('.epub-toc-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      saveEpubScrollPos();
      scrollToEpubChapter(idx, { behavior: 'smooth', source: 'toc' });
    });
  });
}

function getEpubCurrentPosition() {
  const scroll = $('epub-scroll');
  if (!scroll || !EPUB.sectionEls.length) return null;
  const sectionIndex = Math.max(0, Math.min(EPUB.currentChapter, EPUB.sectionEls.length - 1));
  const section = EPUB.sectionEls[sectionIndex];
  const nextTop = EPUB.sectionEls[sectionIndex + 1]?.offsetTop ?? scroll.scrollHeight;
  const sectionSpan = Math.max(1, nextTop - section.offsetTop);
  const sectionProgress = Math.max(0, Math.min(1, (scroll.scrollTop - section.offsetTop) / sectionSpan));
  const paragraphEls = Array.from(section.querySelectorAll('.epub-para'));
  const anchor = scroll.scrollTop + Math.min(scroll.clientHeight * 0.3, 180);
  let paragraphIndex = 0;
  for (let i = paragraphEls.length - 1; i >= 0; i--) {
    if (paragraphEls[i].offsetTop + section.offsetTop <= anchor) {
      paragraphIndex = i;
      break;
    }
  }
  return {
    sectionIndex,
    paragraphIndex,
    sectionProgress,
    progress: currentEpubScrollFraction(),
  };
}

function restoreEpubReadingPos() {
  const scroll = $('epub-scroll');
  if (!scroll || !EPUB.chapters.length) return;
  const saved = EPUB.lastPosition || EPUB.readingPos || {};
  const legacySections = Object.keys(saved || {}).map(Number).filter(n => !Number.isNaN(n) && n < EPUB.chapters.length);
  if (!saved || (!saved.progress && saved.progress !== 0 && !legacySections.length)) {
    scrollToEpubChapter(0, { behavior: 'auto', source: 'open' });
    return;
  }

  if (legacySections.length && saved.sectionIndex == null) {
    const startSection = Math.max(...legacySections);
    EPUB.lastPosition = {
      sectionIndex: startSection,
      sectionProgress: 0,
      progress: 0,
    };
    scrollToEpubChapter(startSection, { restoreScroll: true, behavior: 'auto', source: 'open' });
    return;
  }

  const targetSection = Math.max(0, Math.min(Number(saved.sectionIndex) || 0, EPUB.chapters.length - 1));
  EPUB.lastPosition = saved;
  scrollToEpubChapter(targetSection, { restoreScroll: true, behavior: 'auto', source: 'open' });

  if ((saved.progress || saved.progress === 0) && saved.sectionProgress == null) {
    const max = scroll.scrollHeight - scroll.clientHeight;
    scroll.scrollTop = max > 0 ? Math.round(max * Math.max(0, Math.min(1, Number(saved.progress) || 0))) : 0;
    queueActiveEpubDetection();
  }
}

function updateEpubSearchCount() {
  const countEl = $('epub-search-count');
  if (!countEl) return;
  if (!EPUB.searchQuery.trim()) {
    countEl.textContent = 'Type to search';
    return;
  }
  if (!EPUB.searchResults.length) {
    countEl.textContent = 'No matches';
    return;
  }
  countEl.textContent = `${EPUB.searchIndex + 1} of ${EPUB.searchResults.length}`;
}

function updateEpubSearchDecorations() {
  const query = EPUB.searchQuery.trim().toLowerCase();
  const textEl = $('epub-text');
  if (!textEl) return;
  textEl.querySelectorAll('.epub-para').forEach(paraEl => {
    const sectionIndex = parseInt(paraEl.dataset.chapter, 10);
    const paragraphIndex = parseInt(paraEl.dataset.idx, 10);
    const matchIndex = EPUB.searchResults.findIndex(result =>
      result.sectionIndex === sectionIndex && result.paragraphIndex === paragraphIndex
    );
    paraEl.classList.toggle('epub-search-match', !!query && matchIndex >= 0);
    paraEl.classList.toggle('epub-search-current', !!query && matchIndex === EPUB.searchIndex);
  });
  updateEpubSearchCount();
}

function runEpubSearch(query, { jumpToFirst = false } = {}) {
  EPUB.searchQuery = String(query || '');
  const needle = EPUB.searchQuery.trim().toLowerCase();
  EPUB.searchResults = [];
  EPUB.searchIndex = -1;

  if (needle) {
    EPUB.chapters.forEach((chapter, sectionIndex) => {
      (chapter.paragraphs || []).forEach((para, paragraphIndex) => {
        if (String(para || '').toLowerCase().includes(needle)) {
          EPUB.searchResults.push({ sectionIndex, paragraphIndex });
        }
      });
    });
    if (EPUB.searchResults.length) EPUB.searchIndex = 0;
  }

  updateEpubSearchDecorations();
  if (jumpToFirst && EPUB.searchResults.length) navigateEpubSearch(0);
}

function navigateEpubSearch(direction = 1) {
  if (!EPUB.searchResults.length) {
    updateEpubSearchDecorations();
    return;
  }
  if (direction !== 0) {
    EPUB.searchIndex = (EPUB.searchIndex + direction + EPUB.searchResults.length) % EPUB.searchResults.length;
  } else if (EPUB.searchIndex < 0) {
    EPUB.searchIndex = 0;
  }
  const result = EPUB.searchResults[EPUB.searchIndex];
  if (!result) return;

  const scroll = $('epub-scroll');
  const section = EPUB.sectionEls[result.sectionIndex];
  const para = section?.querySelector(`.epub-para[data-idx="${result.paragraphIndex}"]`);
  if (!scroll || !section || !para) {
    updateEpubSearchDecorations();
    return;
  }

  EPUB.currentScrollSource = 'search';
  EPUB.scrollReleaseAt = Date.now() + 180;
  const top = Math.max(0, section.offsetTop + para.offsetTop - Math.min(scroll.clientHeight * 0.2, 120));
  scroll.scrollTo({ top, behavior: 'smooth' });
  setActiveEpubChapter(result.sectionIndex, { updateScroll: true });
  updateEpubSearchDecorations();
}

function openEpubSearch() {
  show($('epub-search'));
  $('epub-search-input').value = EPUB.searchQuery;
  updateEpubSearchCount();
  requestAnimationFrame(() => $('epub-search-input').focus());
}

function closeEpubSearch() {
  hide($('epub-search'));
}

async function openEpubReader() {
  const book = S.currentBook;
  if (!book) return;

  show($('epub-reader'));
  EPUB.isOpen = true;
  updateEpubButton();

  $('epub-hdr-book').textContent = book.title;
  $('epub-hdr-chapter').textContent = 'Loading…';
  $('epub-text').innerHTML = '<p class="epub-para" style="color:var(--text-muted)">Loading EPUB…</p>';

  const res = await api.epub.ensureAndParse({
    bookId: book.id,
    epubKey: book.epubKey || null,
    bookTitle: book.title || '',
  });

  if (res.error) {
    $('epub-text').innerHTML = `<p class="epub-para" style="color:var(--danger)">${escHtml(res.error)}</p>`;
    $('epub-hdr-chapter').textContent = 'Error';
    return;
  }

  EPUB.chapters = (res.sections || res.chapters || []).map((chapter, i) => ({
    ...chapter,
    title: normalizeEpubChapterTitle(chapter.title, book.title, i, chapter.paragraphs || []),
  }));
  EPUB.frontMatterCount = 0;
  EPUB.backMatterCount = 0;
  EPUB.storyStartIndex = 0;
  EPUB.searchQuery = '';
  EPUB.searchResults = [];
  EPUB.searchIndex = -1;

  // Load reading positions
  const pos = await api.epub.getReadingPos({ bookId: book.id });
  EPUB.readingPos = pos || {};
  EPUB.lastPosition = pos || null;

  // Render TOC
  renderEpubTOC();
  renderEpubContent();
  applyEpubReaderSettings();
  applyEpubLayoutState();
  restoreEpubReadingPos();
  updateEpubSearchCount();
}

function closeEpubReader() {
  saveEpubScrollPos();
  closeEpubSearch();
  hide($('epub-reader'));
  EPUB.isOpen = false;
  EPUB.readerOnly = false;
  EPUB.appSidebarOpen = true;
  EPUB.audioPanelsOpen = true;
  EPUB.tocOpen = true;
  EPUB.sectionEls = [];
  applyEpubLayoutState();
  updateEpubButton();
}

function saveEpubScrollPos() {
  if (!EPUB.isOpen || !S.currentBook) return;
  const position = getEpubCurrentPosition();
  if (!position) return;
  EPUB.readingPos = position;
  EPUB.lastPosition = position;
  api.epub.saveReadingPos({
    bookId: S.currentBook.id,
    position,
  });
}

// ── EPUB Settings UI ─────────────────────────────────────────────────────────

function buildEpubSettingsUI() {
  // Font grid
  const fontGrid = $('es-font-grid');
  fontGrid.innerHTML = EPUB_FONTS.map(f =>
    `<button class="es-font-btn${EPUB.settings.fontFamily === f.value ? ' active' : ''}" data-font="${f.value}" style="font-family:${f.value}">${f.label}</button>`
  ).join('');
  fontGrid.querySelectorAll('.es-font-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      EPUB.settings.fontFamily = btn.dataset.font;
      fontGrid.querySelectorAll('.es-font-btn').forEach(b => b.classList.toggle('active', b === btn));
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  });

  // BG color swatches
  const bgSwatches = $('es-bg-swatches');
  bgSwatches.innerHTML = EPUB_BG_PRESETS.map(p =>
    `<div class="es-swatch${EPUB.settings.bgColor === p.color ? ' active' : ''}" data-color="${p.color}" style="background:${p.color}" title="${p.label}"></div>`
  ).join('');
  bgSwatches.querySelectorAll('.es-swatch').forEach(sw => {
    sw.addEventListener('click', () => {
      EPUB.settings.bgColor = sw.dataset.color;
      $('es-bg-color').value = sw.dataset.color;
      bgSwatches.querySelectorAll('.es-swatch').forEach(s => s.classList.toggle('active', s === sw));
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  });

  // Text color swatches
  const textSwatches = $('es-text-swatches');
  textSwatches.innerHTML = EPUB_TEXT_PRESETS.map(p =>
    `<div class="es-swatch${EPUB.settings.textColor === p.color ? ' active' : ''}" data-color="${p.color}" style="background:${p.color}" title="${p.label}"></div>`
  ).join('');
  textSwatches.querySelectorAll('.es-swatch').forEach(sw => {
    sw.addEventListener('click', () => {
      EPUB.settings.textColor = sw.dataset.color;
      $('es-text-color').value = sw.dataset.color;
      textSwatches.querySelectorAll('.es-swatch').forEach(s => s.classList.toggle('active', s === sw));
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  });

  // Sync sliders to current settings
  syncEpubSettingsSliders();
}

function syncEpubSettingsSliders() {
  const s = EPUB.settings;

  function slider(id, valId, value, suffix) {
    const el = $(id);
    const val = $(valId);
    if (!el || !val) return;
    el.value = value;
    val.textContent = (Math.round(value * 100) / 100) + suffix;
  }

  slider('es-size',   'es-size-val',   s.fontSize,         'px');
  slider('es-lh',     'es-lh-val',     s.lineHeight,        '');
  slider('es-ls',     'es-ls-val',     s.letterSpacing,    'px');
  slider('es-ws',     'es-ws-val',     s.wordSpacing,      'px');
  slider('es-ps',     'es-ps-val',     s.paragraphSpacing, 'px');
  slider('es-margin', 'es-margin-val', s.marginH,          'px');

  // Alignment buttons
  $('es-align-group').querySelectorAll('.es-opt').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.val === s.textAlign);
  });

  // Column width buttons
  $('es-width-group').querySelectorAll('.es-opt').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.val === s.columnWidth);
  });

  // Hyphenation toggle
  const hyph = $('es-hyphen');
  hyph.classList.toggle('active', s.hyphenation);
  hyph.textContent = s.hyphenation ? 'On' : 'Off';

  // Color pickers
  $('es-bg-color').value = s.bgColor;
  $('es-text-color').value = s.textColor;
}

function scheduleEpubSettingsSave() {
  clearTimeout(EPUB._saveTimer);
  EPUB._saveTimer = setTimeout(() => {
    api.epub.saveReaderSettings(EPUB.settings);
  }, 800);
}

function openEpubSettings() {
  buildEpubSettingsUI();
  show($('epub-settings'));
}
function closeEpubSettings() { hide($('epub-settings')); }

// ── Attach EPUB helpers ───────────────────────────────────────────────────────

async function attachEpubToBook(book) {
  const epubPath = await api.epub.openFilePicker();
  if (!epubPath) return;

  const isCat = !!(book.isCatalog || book.s3Prefix || book.uploaded_by || book.chapter_count);

  if (isCat) {
    let pct = 0;
    showToast('Uploading EPUB…');
    api.epub.onUploadProgress(d => {
      pct = d.progress || 0;
    });
    const res = await api.epub.attachCatalog({ bookId: book.id, epubPath });
    if (res.error) { showToast('Upload failed: ' + res.error, true); return; }
    // Update in-memory book
    book.hasEpub = true;
    book.epubKey = res.epubKey;
    showToast('EPUB attached to marketplace book.');
  } else {
    const res = await api.epub.attachLocal({ bookId: book.id, epubPath });
    if (res.error) { showToast('Failed: ' + res.error, true); return; }
    book.hasEpub = true;
    book.epubPath = epubPath;
    showToast('EPUB attached to book.');
  }

  // If this is the currently playing book, show the epub button
  if (S.currentBook?.id === book.id) {
    S.currentBook.hasEpub = true;
    if (isCat) S.currentBook.epubKey = book.epubKey;
    if (!isCat) S.currentBook.epubPath = book.epubPath;
    updateEpubButton();
  }
}

// ── EPUB UI setup (called from init) ─────────────────────────────────────────

async function setupEpubUI() {
  // Load saved settings
  const saved = await api.epub.getReaderSettings();
  if (saved) Object.assign(EPUB.settings, saved);
  applyEpubLayoutState();

  const toggleEpubReader = () => {
    if (EPUB.isOpen) closeEpubReader();
    else openEpubReader();
  };

  // EPUB buttons in player bar and player view
  $('btn-epub').addEventListener('click', toggleEpubReader);
  $('btn-epub-open').addEventListener('click', toggleEpubReader);

  // Close button
  $('epub-close-btn').addEventListener('click', () => {
    saveEpubScrollPos();
    closeEpubReader();
  });

  // TOC toggle
  $('epub-toc-btn').addEventListener('click', () => {
    EPUB.tocOpen = !EPUB.tocOpen;
    EPUB.readerOnly = false;
    applyEpubLayoutState();
  });

  $('epub-app-sidebar-btn').addEventListener('click', () => {
    EPUB.appSidebarOpen = !EPUB.appSidebarOpen;
    EPUB.readerOnly = false;
    applyEpubLayoutState();
  });

  $('epub-audio-panels-btn').addEventListener('click', () => {
    EPUB.audioPanelsOpen = !EPUB.audioPanelsOpen;
    EPUB.readerOnly = false;
    applyEpubLayoutState();
  });

  $('epub-reader-mode-btn').addEventListener('click', () => {
    setReaderOnlyMode(!EPUB.readerOnly);
  });

  // Settings btn
  $('epub-settings-btn').addEventListener('click', () => {
    if ($('epub-settings').classList.contains('hidden')) openEpubSettings();
    else closeEpubSettings();
  });
  $('epub-search-btn').addEventListener('click', openEpubSearch);
  $('epub-search-close').addEventListener('click', closeEpubSearch);
  $('epub-search-prev').addEventListener('click', () => navigateEpubSearch(-1));
  $('epub-search-next').addEventListener('click', () => navigateEpubSearch(1));
  $('epub-search-input').addEventListener('input', e => {
    runEpubSearch(e.target.value, { jumpToFirst: true });
  });
  $('epub-search-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      navigateEpubSearch(e.shiftKey ? -1 : 1);
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEpubSearch();
    }
  });
  $('epub-settings-close').addEventListener('click', closeEpubSettings);

  // Settings reset
  $('epub-settings-reset').addEventListener('click', () => {
    Object.assign(EPUB.settings, EPUB_DEFAULT_SETTINGS);
    applyEpubReaderSettings();
    buildEpubSettingsUI();
    scheduleEpubSettingsSave();
  });

  // Sliders
  function wireSlider(id, valId, suffix, key, transform) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      EPUB.settings[key] = transform ? transform(v) : v;
      $(valId).textContent = (Math.round(v * 100) / 100) + suffix;
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  }
  const sizeSlider = $('es-size');
  if (sizeSlider) {
    sizeSlider.addEventListener('input', () => {
      setEpubFontSize(sizeSlider.value);
    });
  }
  wireSlider('es-lh',     'es-lh-val',     '',   'lineHeight',        parseFloat);
  wireSlider('es-ls',     'es-ls-val',     'px', 'letterSpacing',     parseFloat);
  wireSlider('es-ws',     'es-ws-val',     'px', 'wordSpacing',       parseFloat);
  wireSlider('es-ps',     'es-ps-val',     'px', 'paragraphSpacing',  parseInt);
  wireSlider('es-margin', 'es-margin-val', 'px', 'marginH',           parseInt);

  // Alignment
  $('es-align-group').querySelectorAll('.es-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      EPUB.settings.textAlign = btn.dataset.val;
      $('es-align-group').querySelectorAll('.es-opt').forEach(b => b.classList.toggle('active', b === btn));
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  });

  // Column width
  $('es-width-group').querySelectorAll('.es-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      EPUB.settings.columnWidth = btn.dataset.val;
      $('es-width-group').querySelectorAll('.es-opt').forEach(b => b.classList.toggle('active', b === btn));
      applyEpubReaderSettings();
      scheduleEpubSettingsSave();
    });
  });

  // Hyphenation toggle
  $('es-hyphen').addEventListener('click', () => {
    EPUB.settings.hyphenation = !EPUB.settings.hyphenation;
    $('es-hyphen').classList.toggle('active', EPUB.settings.hyphenation);
    $('es-hyphen').textContent = EPUB.settings.hyphenation ? 'On' : 'Off';
    applyEpubReaderSettings();
    scheduleEpubSettingsSave();
  });

  // Color pickers (native input[type=color])
  $('es-bg-color').addEventListener('input', () => {
    EPUB.settings.bgColor = $('es-bg-color').value;
    applyEpubReaderSettings();
    scheduleEpubSettingsSave();
  });
  $('es-text-color').addEventListener('input', () => {
    EPUB.settings.textColor = $('es-text-color').value;
    applyEpubReaderSettings();
    scheduleEpubSettingsSave();
  });

  // Chapter nav buttons
  $('epub-prev-ch').addEventListener('click', () => {
    if (EPUB.currentChapter > 0) {
      const target = EPUB.currentChapter - 1;
      saveEpubScrollPos();
      scrollToEpubChapter(target, { restoreScroll: true, behavior: 'smooth', source: 'nav' });
    }
  });
  $('epub-next-ch').addEventListener('click', () => {
    if (EPUB.currentChapter < EPUB.chapters.length - 1) {
      const target = EPUB.currentChapter + 1;
      saveEpubScrollPos();
      scrollToEpubChapter(target, { restoreScroll: true, behavior: 'smooth', source: 'nav' });
    }
  });

  // Scroll → save position + update progress bar
  $('epub-scroll').addEventListener('scroll', () => {
    updateEpubProgress();
    updateEpubTimeEstimate();
    if (Date.now() >= EPUB.scrollReleaseAt) EPUB.currentScrollSource = 'user';
    queueActiveEpubDetection();
    clearTimeout(EPUB._scrollTimer);
    EPUB._scrollTimer = setTimeout(saveEpubScrollPos, 600);
  });

  $('epub-scroll').addEventListener('wheel', e => {
    if (!EPUB.isOpen || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const step = Math.abs(e.deltaY) > 40 ? 2 : 1;
    setEpubFontSize(EPUB.settings.fontSize + (e.deltaY < 0 ? step : -step));
  }, { passive: false });

  window.addEventListener('resize', () => {
    clearTimeout(EPUB._resizeTimer);
    EPUB._resizeTimer = setTimeout(() => {
      if (EPUB.isOpen) queueActiveEpubDetection();
    }, 120);
  });

  window.addEventListener('keydown', e => {
    if (!EPUB.isOpen) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openEpubSearch();
    }
  });
}

// ── Context menu ──────────────────────────────────────────────────────────────
async function showContextMenu(e, bookId, options = {}) {
  e.preventDefault();
  S.ctxTranscript = null;
  S.ctxArchive = !!options.archive;
  S.ctxEcho = !!options.echo;

  const menu = $('ctx-menu');
  menu.classList.toggle('archive-context-menu', S.ctxArchive);
  menu.classList.toggle('echo-context-menu', S.ctxEcho);

  hide($('ctx-view-transcript'));
  hide($('ctx-retranscribe'));
  hide($('ctx-smart-sync'));

  const rawBook = S.books.find(b => b.id === bookId);
  const book = findLocalLibraryTwin(rawBook) || rawBook;
  S.ctxBookId = book?.id || bookId;
  const isCatalogCloudItem = !!rawBook?.isCatalog;
  const isCatalogLinkedBook = !!(rawBook?.catalogId || rawBook?.sourceCatalogId || rawBook?.s3Prefix || rawBook?.uploadedBy);
  const canReplaceCatalogChapters = !rawBook?.cloudSource && (isCatalogCloudItem || isCatalogLinkedBook);
  const isCat = canReplaceCatalogChapters;
  S.ctxSplitMode = canReplaceCatalogChapters ? 'catalog-replace' : 'local';
  const hasLocalAudio = bookHasLocalAudio(book);
  const canFavorite = !!book && !book?.isCatalog;
  $('ctx-open').textContent = S.ctxArchive
    ? 'Open volume'
    : S.ctxEcho ? 'Open audiobook' : '▶ Open';
  $('ctx-rename').textContent = S.ctxArchive
    ? 'Rename volume…'
    : S.ctxEcho ? 'Rename audiobook…' : '✎ Rename';
  $('ctx-edit-author').textContent = 'Edit author…';
  $('ctx-edit-description').textContent = 'Edit description…';
  $('ctx-set-cover').textContent = S.ctxArchive
    ? 'Change cover…'
    : S.ctxEcho ? 'Edit artwork…' : '⬡ Set Cover Art…';
  $('ctx-delete').textContent = 'Delete everywhere';

  // Local-only options
  toggle($('ctx-rename'),    !isCatalogCloudItem);
  toggle($('ctx-edit-author'), !!book && !book.isCatalog && S.ctxEcho);
  toggle($('ctx-edit-description'), !!book && !book.isCatalog && S.ctxEcho);
  toggle($('ctx-rate'),      !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-favorite'),  canFavorite && !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-set-cover'), !!book);
  toggle($('ctx-set-bg'),    !isCatalogCloudItem && !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-split'), bookHasProcessableAudio(book) && book.chapters.length===1 && !S.ctxArchive);
  if (canFavorite) $('ctx-favorite').textContent = book.favorite ? '✦ Remove from Favourites' : '✦ Add to Favourites';
  if ($('ctx-split')) $('ctx-split').textContent = isCat
    ? 'Split & Replace Catalog Chapters…'
    : S.ctxEcho ? 'Split into chapters…' : '✂ Split into Chapters…';
  if (hasLocalAudio) $('ctx-transcribe').textContent = '◎ Transcribe…';
  $('ctx-transcribe').textContent = isCat ? '↓ Download + Transcribe…' : '◎ Transcribe…';
  toggle($('ctx-transcribe'), !!book && !S.ctxArchive);
  if (hasLocalAudio) $('ctx-transcribe').textContent = '◎ Transcribe…';
  toggle($('ctx-reimport'),  !isCat && !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-attach-epub'), !!book && !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-reset-progress'), false);

  // Downloaded catalog book options
  const isDownloadedCatalog = isCat && !!book?.downloadedLocally;
  toggle($('ctx-redownload'),   isDownloadedCatalog && !S.ctxArchive && !S.ctxEcho);
  toggle($('ctx-remove-local'), isDownloadedCatalog && !S.ctxArchive && !S.ctxEcho);

  // Show menu, then measure its actual height to clamp position so it never overflows
  show(menu);
  const menuH = menu.offsetHeight;
  menu.style.left = Math.min(e.clientX, window.innerWidth  - 210) + 'px';
  menu.style.top  = Math.min(e.clientY, window.innerHeight - menuH - 8) + 'px';

  if (!S.ctxArchive && (!isCat || hasLocalAudio)) {
    const transcriptState = await api.transcriptExists(S.ctxBookId);
    S.ctxTranscript = transcriptState?.exists || false;
    if (!menu.classList.contains('hidden')) {
      toggle($('ctx-view-transcript'), !!transcriptState?.exists);
      toggle($('ctx-retranscribe'), !!transcriptState?.exists);
      toggle($('ctx-smart-sync'), !!transcriptState?.exists);
    }
  }
}

function hideContextMenu() { hide($('ctx-menu')); }

// ── Import ────────────────────────────────────────────────────────────────────
let pendingAudiobookImport = null;

function closeAudiobookImport(result = null) {
  hide($('audiobook-import-modal'));
  const resolve = pendingAudiobookImport?.resolve;
  pendingAudiobookImport = null;
  resolve?.(result);
}

function importArtworkPreview(slot, sourcePath) {
  const preview = $(`audiobook-import-${slot}-preview`);
  const placeholder = preview?.nextElementSibling;
  if (!preview) return;
  preview.src = sourcePath ? pathToUrl(sourcePath) : '';
  preview.classList.toggle('hidden', !sourcePath);
  placeholder?.classList.toggle('hidden', Boolean(sourcePath));
  const button = document.querySelector(`[data-import-image="${slot}"]`);
  if (button) button.textContent = sourcePath ? 'Change image' : 'Choose image';
}

async function chooseImportArtwork(slot) {
  if (!pendingAudiobookImport) return;
  const sourcePath = await api.openImageFile();
  if (!sourcePath) return;
  pendingAudiobookImport.artwork[slot] = sourcePath;
  importArtworkPreview(slot, sourcePath);
}

async function finishAudiobookImport() {
  if (!pendingAudiobookImport) return;
  const importState = pendingAudiobookImport;
  const title = $('audiobook-import-title').value.trim();
  const author = $('audiobook-import-author').value.trim();
  const description = $('audiobook-import-description').value.trim();
  const status = $('audiobook-import-status');
  if (!title) {
    status.textContent = 'Give this audiobook a title.';
    $('audiobook-import-title').focus();
    return;
  }
  const button = $('audiobook-import-save');
  button.disabled = true;
  status.textContent = 'Importing audio and building the shelf entry…';
  try {
    let book = await api.importFolder(importState.folder);
    if (!book || book.error) throw new Error(book?.error || 'The audiobook could not be imported.');
    const renamed = await api.renameBook({ bookId: book.id, title });
    if (renamed?.error) throw new Error(renamed.error);
    const metadata = await api.updateBookMetadata({ bookId: book.id, author, description });
    if (metadata?.error) throw new Error(metadata.error);
    for (const [slot, sourcePath] of Object.entries(importState.artwork)) {
      if (!sourcePath) continue;
      const artwork = await api.setCover({ bookId: book.id, slot, sourcePath });
      if (artwork?.error) throw new Error(artwork.error);
    }
    book = await api.getBook(book.id);
    const index = S.books.findIndex(value => String(value.id) === String(book.id));
    if (index >= 0) S.books[index] = book;
    else S.books.unshift(book);
    publishLibraryChange();
    closeAudiobookImport(book);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function importBook() {
  const folder = await api.openFolder();
  if (!folder) return null;
  if (pendingAudiobookImport) closeAudiobookImport(null);
  const folderName = String(folder).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'Untitled audiobook';
  $('audiobook-import-folder-name').textContent = folderName;
  $('audiobook-import-title').value = folderName;
  $('audiobook-import-author').value = '';
  $('audiobook-import-description').value = '';
  $('audiobook-import-status').textContent = '';
  for (const slot of ['cover', 'shelf', 'gallery']) importArtworkPreview(slot, '');
  return new Promise(resolve => {
    pendingAudiobookImport = { folder, artwork: {}, resolve };
    show($('audiobook-import-modal'));
    $('audiobook-import-title').focus();
    $('audiobook-import-title').select();
  });
}

// ── Audio events ──────────────────────────────────────────────────────────────
function setupAudio() {
  PlaybackController.bindAudioEvents();
  bindPlaybackSync();
}

// ── Keyboard shortcuts ────────────────────────────────────────────────────────
function setupKeys() {
  document.addEventListener('keydown', e => {
    const command = e.ctrlKey || e.metaKey;
    if (command && e.key.toLowerCase() === 'k' && !$('body').classList.contains('hidden')) {
      const search = S.view === 'catalog' ? $('catalog-search-input') : $('search-input');
      if (search) {
        e.preventDefault();
        search.focus();
        search.select();
      }
      return;
    }
    const tag = document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    switch (e.code) {
      case 'Escape':
        if (EPUB.isOpen && EPUB.readerOnly) {
          e.preventDefault();
          setReaderOnlyMode(false);
        }
        break;
      case 'Space':
        e.preventDefault();
        togglePlay();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        skip(-10);
        break;
      case 'ArrowRight':
        e.preventDefault();
        skip(10);
        break;
      case 'ArrowUp':
        e.preventDefault();
        setVolume(S.volume + 0.1);
        break;
      case 'ArrowDown':
        e.preventDefault();
        setVolume(S.volume - 0.1);
        break;
      case 'KeyN':
        nextChapter();
        break;
      case 'KeyP':
        prevChapter();
        break;
      case 'KeyC':
        e.preventDefault();
        openCommentComposer();
        break;
    }
  });
}

// ── UI event listeners ────────────────────────────────────────────────────────
function setupUI() {
  ensureSmartSyncProgressListener();
  ensureCommentPolling();

  // Titlebar
  $('btn-minimize').addEventListener('click', () => api.minimize());
  $('btn-maximize').addEventListener('click', () => api.maximize());
  $('btn-close').addEventListener('click', () => { savePlayback(); api.close(); });

  // Nav
  $('nav-library').addEventListener('click', () => showView('library'));
  $('nav-player').addEventListener('click', () => { if (S.currentBook) showView('player'); });
  $('nav-catalog').addEventListener('click', () => showView('catalog'));
  $('player-bar').addEventListener('click', e => {
    if (
      !S.currentBook
      || S.view === 'player'
      || e.target.closest('button')
      || e.target.closest('input')
      || e.target.closest('select')
      || e.target.closest('.seek-track')
    ) return;
    showView('player');
  });

  // Import
  $('import-btn').addEventListener('click', importBook);
  $('import-btn-empty').addEventListener('click', () => {
    if (S.activeCollectionId) openCollectionManageModal();
    else importBook();
  });
  document.querySelectorAll('[data-import-image]').forEach(button => {
    button.addEventListener('click', () => chooseImportArtwork(button.dataset.importImage));
  });
  $('audiobook-import-save').addEventListener('click', finishAudiobookImport);
  $('audiobook-import-cancel').addEventListener('click', () => closeAudiobookImport(null));
  $('audiobook-import-close').addEventListener('click', () => closeAudiobookImport(null));
  $('audiobook-import-modal').addEventListener('click', event => {
    if (event.target === $('audiobook-import-modal')) closeAudiobookImport(null);
  });
  $('new-collection-btn').addEventListener('click', createCollection);
  $('collection-back-btn').addEventListener('click', () => {
    S.activeCollectionId = null;
    S.sidebarCollectionPreset = null;
    renderLibrary();
  });
  $('manage-collection-books-btn').addEventListener('click', openCollectionManageModal);
  $('change-collection-cover-btn').addEventListener('click', changeActiveCollectionCover);
  $('remove-collection-cover-btn').addEventListener('click', removeActiveCollectionCover);
  $('rename-collection-btn').addEventListener('click', renameActiveCollection);
  $('delete-collection-btn').addEventListener('click', deleteActiveCollection);
  $('collection-manage-close').addEventListener('click', hideCollectionManageModal);
  $('collection-manage-cancel').addEventListener('click', hideCollectionManageModal);
  $('collection-manage-save').addEventListener('click', saveCollectionManageModal);

  // Search
  $('search-input').addEventListener('input', e => {
      S.searchQuery = e.target.value;
      renderLibrary();
    });
  document.querySelectorAll('.library-chip').forEach(button => {
    button.addEventListener('click', () => {
      S.libraryFilter = button.dataset.filter || 'all';
      renderLibrary();
    });
  });
  $('library-sort-btn').addEventListener('click', () => {
    const order = ['recent', 'title', 'author', 'progress'];
    const idx = order.indexOf(S.librarySort);
    S.librarySort = order[(idx + 1) % order.length];
    renderLibrary();
  });

    // Transport
  $('btn-play').addEventListener('click', togglePlay);
  $('btn-prev').addEventListener('click', prevChapter);
  $('btn-next').addEventListener('click', nextChapter);
  $('btn-skip-back').addEventListener('click', () => skip(-10));
  $('btn-skip-fwd').addEventListener('click', () => skip(10));

  // Volume
  $('vol-slider').addEventListener('input', e => {
    setVolume(parseFloat(e.target.value));
  });

  // Speed
  $('speed-select').addEventListener('change', e => setSpeed(e.target.value));

  // Sleep timer
  $('btn-sleep').addEventListener('click', toggleSleepPopup);
  document.querySelectorAll('.timer-opt').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.timer-opt').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      setSleepTimer(parseInt(btn.dataset.min, 10));
    });
  });
  $('btn-cancel-timer').addEventListener('click', cancelSleepTimer);

  // Bookmarks sidebar toggle
  $('btn-bookmarks').addEventListener('click', () => {
    $('btn-bookmarks').classList.toggle('active');
    if (S.currentBook) {
      showView('player'); // ensure in player view
      // already shown via chapter-sidebar / bookmarks-sidebar
    }
  });

  // Add bookmark
  $('add-bookmark-btn').addEventListener('click', addBookmark);
  $('bm-save').addEventListener('click', saveBookmark);
  $('bm-cancel').addEventListener('click', () => hide($('bm-modal')));
  $('bm-name-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') saveBookmark();
    if (e.key === 'Escape') hide($('bm-modal'));
  });

  // Context menu
  $('ctx-open').addEventListener('click', () => {
    const archiveMode = S.ctxArchive;
    const echoMode = S.ctxEcho;
    const book = S.books.find(b => b.id === S.ctxBookId);
    hideContextMenu();
    if (!book) return;
    if (archiveMode) openSanctumReader(book);
    else if (echoMode) openEchoBook(book.id);
    else openBook(S.ctxBookId);
  });

  $('ctx-rename').addEventListener('click', () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    $('rename-input').value = book.title;
    show($('rename-modal'));
    $('rename-input').select();
  });

  async function commitRename() {
    const newTitle = $('rename-input').value.trim();
    hide($('rename-modal'));
    if (!newTitle) return;
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const renamed = await api.renameBook({ bookId: book.id, title: newTitle });
    if (renamed?.error) {
      alert(renamed.error);
      return;
    }
    book.title = newTitle;
    if (S.currentBook?.id === book.id) {
      S.currentBook.title = newTitle;
      updateNowPlayingDisplay();
      updatePlayerBarInfo();
    }
    publishLibraryChange();
    if (S.ctxArchive) renderArchiveRealm();
  }

  $('rename-save').addEventListener('click', commitRename);
  $('rename-cancel').addEventListener('click', () => hide($('rename-modal')));
  $('rename-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') commitRename();
    if (e.key === 'Escape') hide($('rename-modal'));
  });

  // ── Rate modal ────────────────────────────────────────────────────────────
  const RATE = { bookId: null, value: null };

  function renderRateModal(value) {
    renderStarElements(
      Array.from($('rate-modal-stars').querySelectorAll('.si-rate')),
      value || 0
    );
    $('rate-val-label').textContent = value ? `${value} / 5` : 'No rating';
  }

  $('ctx-rate').addEventListener('click', () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    RATE.bookId = book.id;
    RATE.value = book.rating || null;
    renderRateModal(RATE.value);
    show($('rate-modal'));
  });

  $('ctx-favorite').addEventListener('click', async () => {
    hideContextMenu();
    const rawBook = S.books.find(b => b.id === S.ctxBookId);
    const book = findLocalLibraryTwin(rawBook) || rawBook;
    if (!book || book.isCatalog) return;
    await setFavorite(book.id, !book.favorite);
  });

  let _rateHover = null;
  $('rate-modal-stars').querySelectorAll('.si-rate').forEach(si => {
    si.addEventListener('mousemove', e => {
      const pos = parseInt(si.dataset.pos, 10);
      _rateHover = e.offsetX < si.offsetWidth / 2 ? pos - 0.5 : pos;
      renderRateModal(_rateHover);
    });
    si.addEventListener('click', () => {
      if (_rateHover !== null) {
        RATE.value = _rateHover;
        renderRateModal(RATE.value);
      }
    });
  });
  $('rate-modal-stars').addEventListener('mouseleave', () => {
    _rateHover = null;
    renderRateModal(RATE.value);
  });

  $('rate-save').addEventListener('click', async () => {
    hide($('rate-modal'));
    if (RATE.bookId && RATE.value != null) await rateBook(RATE.bookId, RATE.value);
  });
  $('rate-cancel').addEventListener('click', () => hide($('rate-modal')));
  $('rate-clear').addEventListener('click', async () => {
    hide($('rate-modal'));
    if (RATE.bookId) await clearRating(RATE.bookId);
  });
  $('rate-modal').addEventListener('click', e => {
    if (e.target === $('rate-modal')) hide($('rate-modal'));
  });

  // ── Now Playing star interaction ──────────────────────────────────────────
  let _nowHover = null;
  $('now-stars').querySelectorAll('.si-now').forEach(si => {
    si.addEventListener('mousemove', e => {
      const pos = parseInt(si.dataset.pos, 10);
      _nowHover = e.offsetX < si.offsetWidth / 2 ? pos - 0.5 : pos;
      renderNowStars(_nowHover);
    });
    si.addEventListener('click', () => {
      if (S.currentBook && _nowHover != null) rateBook(S.currentBook.id, _nowHover);
    });
  });
  $('now-stars').addEventListener('mouseleave', () => {
    _nowHover = null;
    renderNowStars(S.currentBook?.rating || 0);
  });

  $('ctx-set-cover').addEventListener('click', () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (book) window.SanctumDesign?.editArtwork(SanctumMedia.inferMediaKind(book) === 'book' ? 'books' : 'audiobooks', book);
  });

  $('ctx-split').addEventListener('click', () => {
    hideContextMenu();
    if (S.ctxBookId) openSplitModal(S.ctxBookId, S.ctxSplitMode || 'local');
  });

  $('ctx-set-bg').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;

    const bgPath = await api.setBackground(book.id);
    if (!bgPath || bgPath.error) return;

    book.bgPath = bgPath;
    if (S.currentBook?.id === book.id) {
      S.currentBook.bgPath = bgPath;
      updateNowPlayingDisplay();
    }
  });

  $('ctx-transcribe').addEventListener('click', async () => {
    hideContextMenu();
    let book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    if (book.isCatalog && !bookHasLocalAudio(book)) {
      if (!book.downloadedLocally) {
        if (!_downloadStates.has(book.id)) {
          downloadBookWithProgress(book);
        }
        showToast('Downloading — transcription will start when ready…');
        const ok = await waitForDownload(book.id);
        if (!ok) { showToast('Download failed, cannot transcribe.', true); return; }
        await loadLibrary();
      }
      // After download, catalog book has chapters with filepaths — use it directly
      book = S.books.find(b => b.id === S.ctxBookId) || book;
      if (!book?.chapters?.[0]?.filepath) { showToast('Downloaded book could not be loaded.', true); return; }
    }
    await runContextMenuTranscription(book);
  });

  $('ctx-view-transcript').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    await loadAndShowTranscript(book);
  });

  $('ctx-retranscribe').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    await runContextMenuTranscription(book, { force: true });
  });

  $('ctx-smart-sync').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const result = await startSmartSyncForBook(book);
    if (result?.error) return;
    showToast(result?.cacheHit ? 'Smart sync loaded from cache.' : 'Smart sync completed.');
  });

  $('ctx-attach-epub').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    await attachEpubToBook(book);
  });

  $('tp-close').addEventListener('click', closeTranscriptPanel);
  $('tp-expand').addEventListener('click', openReaderFullscreen);
  $('tp-follow-btn').addEventListener('click', toggleKaraoke);
  $('rfs-close').addEventListener('click', closeReaderFullscreen);
  $('rfs-follow-btn').addEventListener('click', toggleKaraoke);
  $('btn-transcript').addEventListener('click', toggleTranscriptPanel);
  $('btn-comments').addEventListener('click', () => openCommentComposer());
  $('comment-drop-save').addEventListener('click', () => submitCommentComposer());
  $('comment-drop-cancel').addEventListener('click', () => closeCommentComposer());
  $('comment-detail-close').addEventListener('click', () => hideCommentDetailPopup());
  $('comment-detail-seek').addEventListener('click', () => {
    const comment = findCommentById(COMMENTS.activeDetailCommentId);
    if (!comment) return;
    seekToComment(comment);
  });
  $('comment-detail-delete').addEventListener('click', async () => {
    const comment = findCommentById(COMMENTS.activeDetailCommentId);
    if (!canDeleteComment(comment)) return;
    if (!window.confirm('Delete this comment?')) return;
    await deleteComment(comment.id);
  });
  $('comment-drop-input').addEventListener('keydown', e => {
    if (e.key === 'Escape') closeCommentComposer();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitCommentComposer();
    }
  });
  $('epub-selection-comment-btn').addEventListener('click', () => {
    if (!COMMENTS.epubSelection) return;
    openCommentComposer({
      selectedText: COMMENTS.epubSelection.text,
      epubChapterIndex: COMMENTS.epubSelection.chapterIndex,
      epubParagraphIndex: COMMENTS.epubSelection.paragraphIndex,
    });
    hideEpubSelectionPopup();
  });
  api.comments.onSeekRequest(({ chapterIndex, audioTimestampSeconds }) => {
    if (chapterIndex !== S.chapterIndex) {
      playChapter(chapterIndex, audioTimestampSeconds);
    } else {
      seekToTime(audioTimestampSeconds);
    }
  });
  $('epub-text').addEventListener('mouseup', updateEpubSelectionFromRange);
  $('epub-text').addEventListener('keyup', updateEpubSelectionFromRange);
  $('epub-text').addEventListener('click', e => {
    const underline = e.target.closest('.epub-comment-underline');
    if (!underline) return;
    e.preventDefault();
    activateComment(underline.dataset.commentId, underline);
  });

  $('ctx-reimport').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const result = await api.importFolder(book.folderPath);
    if (result.error) { alert(result.error); return; }
    const idx = S.books.findIndex(b => b.id === result.id);
    if (idx >= 0) S.books[idx] = result;
    if (S.currentBook?.id === result.id) {
      S.currentBook = result;
      renderChapterList();
      updateNowPlayingDisplay();
    }
    publishLibraryChange();
  });

  $('ctx-delete').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    if (!confirm(`Delete "${book.title}" everywhere, including cloud storage and downloaded files on your devices?`)) return;
    const removalCatalogId = getLibraryRemovalCatalogId(book);
    if (removalCatalogId) {
      await api.catalog.removeFromLibrary({ bookId: removalCatalogId });
    } else {
      await api.deleteBook(book.id);
    }
    S.books = S.books.filter(b =>
      b.id !== book.id && (!removalCatalogId || linkedCatalogBookId(b) !== removalCatalogId)
    );
    if (S.currentBook?.id === book.id) {
      audio.pause();
      audio.src = '';
      S.currentBook = null;
      $('nav-player').disabled = true;
      hide($('player-bar'));
      hide($('chapter-sidebar'));
      hide($('bookmarks-sidebar'));
      if (!S.ctxEcho) showView('library');
    }
    publishLibraryChange();
    if (S.ctxArchive) renderArchiveRealm();
  });

  // Close popups on outside click
  document.addEventListener('click', e => {
    const popup = $('sleep-popup');
    if (!popup.classList.contains('hidden') && !popup.contains(e.target) && e.target !== $('btn-sleep')) {
      hide(popup);
    }
    if (!$('ctx-menu').classList.contains('hidden') && !$('ctx-menu').contains(e.target)) {
      hideContextMenu();
    }
    const sp = $('settings-popup');
    if (!sp.classList.contains('hidden') && !sp.contains(e.target)
        && !e.target.closest('#btn-settings') && !e.target.closest('#btn-account')) {
      hide(sp);
    }
    const composer = $('comment-drop-popup');
    if (!composer.classList.contains('hidden') && !composer.contains(e.target) && !e.target.closest('#btn-comments')) {
      closeCommentComposer();
    }
    const detail = $('comment-detail-popup');
    if (!detail.classList.contains('hidden') && !detail.contains(e.target) && !e.target.closest('.seek-comment-dot') && !e.target.closest('.tp-comment-marker') && !e.target.closest('.epub-comment-underline')) {
      hideCommentDetailPopup();
    }
    const selection = $('epub-selection-popup');
    if (!selection.classList.contains('hidden') && !selection.contains(e.target)) {
      hideEpubSelectionPopup();
    }
    if (e.target === $('collection-manage-modal')) {
      hideCollectionManageModal();
    }
  });

  // Save on page unload
  window.addEventListener('beforeunload', () => savePlayback());

  // ── Catalog refresh ────────────────────────────────────────────────────────
  $('catalog-refresh-btn').addEventListener('click', () => renderCatalog(true));

  // ── Catalog upload button ──────────────────────────────────────────────────
  $('catalog-upload-btn').addEventListener('click', openCatalogUploadModal);

  $('s3-modal-cancel').addEventListener('click', () => hide($('s3-modal')));
  $('s3-modal').addEventListener('click', e => { if (e.target === $('s3-modal')) hide($('s3-modal')); });

  $('s3-test-btn').addEventListener('click', async () => {
    const res = $('s3-test-result');
    res.textContent = 'Testing…'; res.className = 's3-test-result'; show(res);
    // Save current form values first
    await saveS3FormValues();
    const result = await api.s3.testConfig();
    if (result.success) {
      res.textContent = '✓ Connected successfully'; res.className = 's3-test-result s3-test-ok';
    } else {
      res.textContent = '✗ ' + result.error; res.className = 's3-test-result s3-test-err';
    }
  });

  $('s3-modal-save').addEventListener('click', async () => {
    await saveS3FormValues();
    hide($('s3-modal'));
  });

  // ── Settings popup (sidebar account button + legacy player-bar button) ───────
  function openSettingsPopup() {
    if (authUser) $('settings-email').textContent = displayUsername(authUser);
    $('settings-popup').classList.toggle('hidden');
    hide($('sleep-popup'));
  }
  $('btn-account').addEventListener('click', openSettingsPopup);
  $('btn-settings').addEventListener('click', openSettingsPopup);

  $('btn-s3-settings').addEventListener('click', () => {
    hide($('settings-popup'));
    openS3SettingsModal();
  });

  $('btn-logout').addEventListener('click', async () => {
    hide($('settings-popup'));
    clearInterval(S.saveInterval);
    clearInterval(S.syncInterval);
    audio.pause();
    audio.src = '';
    S.isPlaying = false;
    await api.auth.logout();
    authUser = null;
    clearInterval(COMMENTS.pollTimer);
    clearCommentNotificationState();
    closeCommentComposer();
    hideEpubSelectionPopup();
    S.currentBook = null;
    S.bookmarks = [];
    S.chapterIndex = 0;
    updateSyncDot('idle');
    updateApprovedUI();
    updateAccountBtn();
    $('auth-email').value = '';
    $('auth-username').value = '';
    $('auth-password').value = '';
    hide($('auth-error'));
    $('auth-overlay').classList.remove('auth-fade-out');
    setAuthMode('login');
    show($('auth-overlay'));
  });

  $('auth-switch-btn').addEventListener('click', () => {
    const mode = $('auth-overlay').dataset.mode === 'login' ? 'signup' : 'login';
    setAuthMode(mode);
    hide($('auth-error'));
  });
  $('auth-submit').addEventListener('click', handleAuthSubmit);
  $('auth-email').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    if ($('auth-overlay').dataset.mode === 'signup') $('auth-username').focus();
    else $('auth-password').focus();
  });
  $('auth-username').addEventListener('keydown', event => {
    if (event.key === 'Enter') $('auth-password').focus();
  });
  $('auth-password').addEventListener('keydown', event => {
    if (event.key === 'Enter') void handleAuthSubmit();
  });

}

// ── Chapter splitting ─────────────────────────────────────────────────────────

const SENSITIVITY = {
  low:    { duration: 3.0, noise: -25, desc: 'Conservative — detects breaks ≥3.0 s at −25 dB' },
  medium: { duration: 2.0, noise: -30, desc: 'Balanced — detects breaks ≥2.0 s at −30 dB' },
  high:   { duration: 1.0, noise: -35, desc: 'Aggressive — detects breaks ≥1.0 s at −35 dB' },
};

const SPLIT = {
  bookId:        null,
  mode:          'local',
  sensitivity:   'medium',
  method:        'count',
  chapterCount:  10,
  splitPoints:   [],
  totalDuration: 0,
  waveform: [], analysisSource: '', cached: false,
};

const METHOD_DESC = {
  silence: 'Fast — splits at silence gaps only',
  count:   'Your chapter count, with pause strength and chapter spacing scored across the whole recording.',
};

const SPLIT_SECTIONS = [
  'split-cfg', 'split-detecting', 'split-ai-state', 'split-preview-state',
  'split-warn-state', 'split-splitting-state', 'split-done-state', 'split-error-state',
];

function showSplitSection(id) {
  SPLIT_SECTIONS.forEach(s => toggle($(s), s === id));
}

function _setSplitMethod(method) {
  SPLIT.method = method;
  document.querySelectorAll('.method-btn').forEach(b => b.classList.toggle('active', b.dataset.method === method));
  $('split-method-desc').textContent = METHOD_DESC[method];
  // Show/hide sensitivity and count sections based on method
  toggle($('split-sensitivity-wrap'), method === 'silence');
  toggle($('split-count-wrap'),       method === 'count');
}

function openSplitModal(bookId, mode = 'local') {
  SPLIT.bookId = bookId;
  SPLIT.mode = mode;
  SPLIT.splitPoints = [];
  SPLIT.totalDuration = 0;
  SPLIT.waveform=[];SPLIT.analysisSource='';SPLIT.cached=false;
  _setSplitMethod('count');
  document.querySelectorAll('.sens-btn').forEach(b => b.classList.toggle('active', b.dataset.val === 'medium'));
  SPLIT.sensitivity = 'medium';
  $('split-sens-desc').textContent = SENSITIVITY.medium.desc;
  $('split-count-input').value = String(SPLIT.chapterCount);
  $('split-title').textContent = mode === 'catalog-replace'
    ? 'Split & Replace Catalog Chapters'
    : 'Split into Chapters';
  $('split-info').textContent = mode === 'catalog-replace'
    ? 'Grimoire will scan the audio, upload the split chapter files, and replace the catalog chapter structure for all devices using this book.'
    : S.books.find(book=>book.id===bookId)?.cloudSource
      ? 'Download the audio for analysis, preview the chapter boundaries, then split. The new chapters sync to your other devices. Splitting resets playback progress.'
      : 'Scan the audio and split it into chapter files. The original file is kept as a backup. The new chapters sync to your other devices. Splitting resets playback progress.';
  $('split-preview-go').textContent = mode === 'catalog-replace' ? 'Replace Catalog Chapters' : 'Split Now';
  showSplitSection('split-cfg');
  show($('split-modal'));
}

function closeSplitModal() { hide($('split-modal')); }

function showPreview() {
  const count = SPLIT.splitPoints.length + 1;
  $('split-preview-count').textContent = count;
  $('split-analysis-summary').textContent=SPLIT.analysisSource==='embedded'?'Embedded chapter markers — no audio scan needed.':(SPLIT.cached?'Reused cached audio analysis. ':'')+'Pause strength and spacing across the recording.';
  renderSplitWaveform();

  const list = $('split-preview-list');
  list.innerHTML = '';
  const starts = [0, ...SPLIT.splitPoints];
  starts.forEach((start, i) => {
    const end = i < SPLIT.splitPoints.length ? SPLIT.splitPoints[i] : SPLIT.totalDuration;
    const dur = end > 0 ? end - start : 0;
    const item = document.createElement('div');
    item.className = 'split-preview-item';
    item.innerHTML =
      `<span class="split-preview-chnum">Chapter ${i + 1}</span>` +
      (i===0?`<span class="split-preview-ts">${fmt(start)}</span>`:`<input class="split-boundary-input" type="number" min="0" step="0.1" value="${start.toFixed(2)}" aria-label="Chapter ${i+1} start in seconds" data-boundary-input="${i-1}">`) +
      (dur > 0 ? `<span class="split-preview-dur">${fmt(dur)}</span>` : '');
    list.appendChild(item);
    item.querySelector('input')?.addEventListener('change',event=>{
      const value=Number(event.target.value),index=i-1;
      if(Number.isFinite(value))SPLIT.splitPoints[index]=Math.max((SPLIT.splitPoints[index-1]||0)+.25,Math.min(value,(SPLIT.splitPoints[index+1]||SPLIT.totalDuration)-.25));
      showPreview();
    });
  });

  showSplitSection('split-preview-state');
}

function renderSplitWaveform() {
  const host=$('split-waveform'),duration=SPLIT.totalDuration||1;
  const data=SPLIT.waveform||[],upper=data.map((value,index)=>index+' '+(56-Math.max(1,value*48))).join(' ');
  const lower=[...data].reverse().map((value,index)=>(data.length-1-index)+' '+(56+Math.max(1,value*48))).join(' ');
  host.innerHTML='<path class="split-wave-center" d="M0 56H960"/>'+(data.length?'<polygon class="split-wave-energy" points="'+upper+' '+lower+'"/>':'')+SPLIT.splitPoints.map((point,index)=>{
    const x=point/duration*960;return '<line class="split-wave-marker" data-boundary="'+index+'" x1="'+x+'" x2="'+x+'" y1="6" y2="106"><title>Chapter '+(index+2)+' — drag to adjust</title></line>';
  }).join('');
  let dragging=null;
  host.onpointerdown=event=>{const marker=event.target.closest('[data-boundary]');if(!marker)return;dragging={index:Number(marker.dataset.boundary),marker};host.setPointerCapture(event.pointerId);event.preventDefault();};
  host.onpointermove=event=>{
    if(!dragging)return;const rect=host.getBoundingClientRect(),index=dragging.index;
    const value=Math.max((SPLIT.splitPoints[index-1]||0)+.25,Math.min((event.clientX-rect.left)/rect.width*duration,(SPLIT.splitPoints[index+1]||duration)-.25));
    SPLIT.splitPoints[index]=Math.round(value*100)/100;dragging.marker.setAttribute('x1',value/duration*960);dragging.marker.setAttribute('x2',value/duration*960);
    const input=$('split-preview-list').querySelector('[data-boundary-input="'+index+'"]');if(input)input.value=value.toFixed(2);
  };
  host.onpointerup=host.onpointercancel=()=>{if(dragging){dragging=null;showPreview();}};
}

function showSplitWarn(msg) {
  $('split-warn-msg').textContent = msg;
  const canProceed = SPLIT.splitPoints.length > 0;
  $('split-warn-proceed').disabled = !canProceed;
  $('split-warn-proceed').style.opacity = canProceed ? '' : '0.4';
  showSplitSection('split-warn-state');
}

async function runSplitAnalysis() {
  showSplitSection('split-detecting');
  $('split-detect-msg').textContent = 'Reading chapter markers and analyzing pauses?';
  api.onSplitProgress(data => { if (data.type === 'detecting') $('split-detect-msg').textContent = data.message; });
  try {
    let result;
    if (SPLIT.method === 'count') {
      const count = Number($('split-count-input').value);
      if (!Number.isInteger(count) || count < 2 || count > 500) { showSplitWarn('Enter a chapter count from 2 to 500.'); return; }
      SPLIT.chapterCount = count;
      result = await api.detectByCount(SPLIT.bookId, count);
    } else {
      const settings = SENSITIVITY[SPLIT.sensitivity];
      result = await api.detectSilences(SPLIT.bookId, { silenceDuration: settings.duration, noiseFloor: settings.noise });
    }
    if (result.error) { $('split-error-msg').textContent = result.error; $('split-error-sub').textContent = 'Your audio has not been changed. Adjust the settings and try again.'; showSplitSection('split-error-state'); return; }
    SPLIT.splitPoints = result.splitPoints || [];
    SPLIT.totalDuration = result.totalDuration;
    SPLIT.waveform = result.waveform || [];
    SPLIT.analysisSource = result.source;
    SPLIT.cached = result.cached;
    if (!SPLIT.splitPoints.length) showSplitWarn(result.warning || 'No chapter breaks detected. Try fewer chapters or adjust the silence sensitivity.');
    else showPreview();
  } catch (error) { $('split-error-msg').textContent = error.message; $('split-error-sub').textContent = ''; showSplitSection('split-error-state'); }
}

async function runSplitOperation() {
  if (S.currentBook?.id === SPLIT.bookId) audio.pause();
  showSplitSection('split-splitting-state');
  $('split-prog-fill').style.width = '0%';

  api.onSplitProgress(data => {
    if (data.type === 'splitting') {
      const pct = Math.round((data.current / data.total) * 100);
      $('split-prog-fill').style.width = pct + '%';
      $('split-split-msg').textContent = data.message;
      $('split-split-sub').textContent = `${data.current} of ${data.total} chapters`;
    } else if (data.type === 'uploading' || data.type === 'preparing') {
      const pct = Math.round((data.current / Math.max(data.total || 1, 1)) * 100);
      $('split-prog-fill').style.width = pct + '%';
      $('split-split-msg').textContent = data.message || 'Uploading replacement chapters…';
      $('split-split-sub').textContent = `${Math.min(Math.ceil(data.current || 0), data.total || 0)} of ${data.total || 0} files`;
    } else if (data.type === 'publishing') {
      $('split-split-msg').textContent = data.message || 'Confirming changes in the cloud…';
      $('split-split-sub').textContent = 'Finishing sync before marking this complete.';
      $('split-prog-fill').style.width = '100%';
    } else if (data.type === 'importing') {
      $('split-split-msg').textContent = data.message;
      $('split-split-sub').textContent = '';
      $('split-prog-fill').style.width = '100%';
    }
  });

  const result = SPLIT.mode === 'catalog-replace'
    ? await api.catalog.splitReplaceChapters({ bookId: SPLIT.bookId, splitPoints: SPLIT.splitPoints })
    : await api.splitAtPoints(SPLIT.bookId, SPLIT.splitPoints);

  if (result.error) {
    closeSplitModal();
    alert('Split failed: ' + result.error);
    return;
  }

  if (SPLIT.mode === 'catalog-replace') {
    const currentWasActive = S.currentBook?.id === SPLIT.bookId;
    await loadLibrary();
    if (currentWasActive) {
      audio.pause();
      audio.src = '';
      S.isPlaying = false;
      S.currentBook = S.books.find(b => b.id === SPLIT.bookId) || result.localBook || null;
      S.chapterIndex = 0;
      renderChapterList();
      updateNowPlayingDisplay();
      updatePlayerBarInfo();
      updatePlayButton(false);
    }
  } else {
    const idx = S.books.findIndex(b => b.id === SPLIT.bookId);
    if (idx >= 0) S.books[idx] = result;

    if (S.currentBook?.id === SPLIT.bookId) {
      audio.pause();
      audio.src = '';
      S.isPlaying = false;
      S.currentBook = result;
      S.chapterIndex = 0;
      renderChapterList();
      updateNowPlayingDisplay();
      updatePlayerBarInfo();
      updatePlayButton(false);
    }
  }

  publishLibraryChange();

  $('split-done-msg').textContent = SPLIT.mode === 'catalog-replace'
    ? `Catalog chapters replaced successfully with ${result.chaptersCreated} chapters.`
    : result.sync?.synced
      ? `${result.chaptersCreated} chapters created and synced. Refresh your phone to load them.`
      : result.sync?.queued
        ? `${result.chaptersCreated} chapters saved on this computer. Cloud sync is pending: ${result.sync.error || 'Refresh desktop to retry when connected.'}`
        : `${result.chaptersCreated} chapters saved on this computer. Connect your account to sync them.`;
  showSplitSection('split-done-state');
}

function setupSplitModal() {
  // Method buttons
  document.querySelectorAll('.method-btn').forEach(btn => {
    btn.addEventListener('click', () => _setSplitMethod(btn.dataset.method));
  });

  // Sensitivity buttons
  document.querySelectorAll('.sens-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      SPLIT.sensitivity = btn.dataset.val;
      document.querySelectorAll('.sens-btn').forEach(b => b.classList.toggle('active', b === btn));
      $('split-sens-desc').textContent = SENSITIVITY[SPLIT.sensitivity].desc;
    });
  });

  // Chapter count input — clamp on blur
  $('split-count-input').addEventListener('blur', () => {
    const v = parseInt($('split-count-input').value, 10);
    $('split-count-input').value = String(Math.max(2, Math.min(500, isNaN(v) ? 10 : v)));
  });

  $('split-cfg-cancel').addEventListener('click', closeSplitModal);
  $('split-cfg-go').addEventListener('click', runSplitAnalysis);

  $('split-warn-back').addEventListener('click', () => showSplitSection('split-cfg'));
  $('split-warn-proceed').addEventListener('click', runSplitOperation);
  $('split-error-back').addEventListener('click', () => showSplitSection('split-cfg'));
  $('split-preview-back').addEventListener('click', () => showSplitSection('split-cfg'));
  $('split-preview-go').addEventListener('click', runSplitOperation);

  $('split-done-close').addEventListener('click', () => {
    closeSplitModal();
    renderLibrary();
    if (S.ctxEcho) renderEchoCollection();
  });

  // Close on backdrop click (only in config state)
  $('split-modal').addEventListener('click', e => {
    if (e.target === $('split-modal') && !$('split-cfg').classList.contains('hidden')) {
      closeSplitModal();
    }
  });
}

// ── Catalog view ──────────────────────────────────────────────────────────────

let _catalogCache = null;

function catalogSectionSigilHTML(kind = 'moon') {
  if (kind === 'rune') {
    return `<svg class="catalog-section-sigil" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M4 9l8-6 8 6"/></svg>`;
  }
  if (kind === 'circle') {
    return `<svg class="catalog-section-sigil" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/></svg>`;
  }
  return `<svg class="catalog-section-sigil" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 21 20 3 20 12 3Z"/><path d="M12 7v10"/></svg>`;
}

function catalogDurationLabel(book) {
  const chapters = book.chapters || [];
  const total = chapters.reduce((sum, chapter) => sum + (Number(chapter?.duration) || 0), 0);
  if (!total) return '';
  const hours = Math.floor(total / 3600);
  const mins = Math.round((total % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function catalogBookCardHTML(book) {
  const inLib = catalogBookIsInLibrary(book.id);
  // Cover resolution order: downloaded local copy → cached local path → public S3 URL → placeholder
  const resolvedCoverUrl = book.localCoverPath
    ? pathToUrl(book.localCoverPath)
    : book.coverPath
      ? pathToUrl(book.coverPath)
      : (book.coverUrl || `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${book.id}/cover.jpg`);
  const coverStyle = `background: url('${resolvedCoverUrl}') center/cover no-repeat, url('../assets/no-cover.jpg') center/cover no-repeat`;
  const coverInner = '';
  const chStr = book.chapter_count ? `${book.chapter_count} ch.` : '';
  const durationStr = catalogDurationLabel(book);
  const ratingValue = Number(book.rating);
  const ratingStr = Number.isFinite(ratingValue) ? ratingValue.toFixed(1) : '';
  const metaBits = [
    ratingStr ? `<span class="catalog-card-rating">✦ ${ratingStr}</span>` : '',
    durationStr ? `<span>${escHtml(durationStr)}</span>` : '',
    chStr ? `<span>${escHtml(chStr)}</span>` : '',
  ].filter(Boolean).join('<span class="catalog-card-dot">·</span>');

  const dl = _downloadStates.get(book.id);
  let dlOverlay = '';
  if (dl) {
    const CIRC = 97.4; // 2π × r(15.5)
    if (dl.status === 'error') {
      dlOverlay = `<div class="book-dl-overlay book-dl-error-state">
        <svg class="book-dl-ring" viewBox="0 0 36 36">
          <circle class="ring-track" cx="18" cy="18" r="15.5"/>
        </svg>
        <span class="book-dl-err-icon">✕</span>
        <span class="book-dl-label">Failed</span>
        <button class="book-dl-retry-btn" data-id="${book.id}">Retry</button>
      </div>`;
    } else {
      const pct  = dl.percent ?? 0;
      const off  = (CIRC * (1 - pct / 100)).toFixed(1);
      dlOverlay = `<div class="book-dl-overlay">
        <svg class="book-dl-ring" viewBox="0 0 36 36">
          <circle class="ring-track" cx="18" cy="18" r="15.5"/>
          <circle class="ring-fill" cx="18" cy="18" r="15.5"
            style="stroke-dasharray:${CIRC};stroke-dashoffset:${off}"/>
        </svg>
        <span class="book-dl-pct">${pct}%</span>
        <span class="book-dl-label">Installing…</span>
        <button class="book-dl-cancel-btn" data-id="${book.id}">✕</button>
      </div>`;
    }
  }

  // downloadedLocally = new device_downloads system; catalogBookHasLocalCopy = old managed-book system
  const isDownloaded = !!book.downloadedLocally || catalogBookHasLocalCopy(book.id);
  const actionIcon = dl
    ? ''
    : inLib && isDownloaded
      ? 'check'
      : 'download';

  return `
  <div class="book-card catalog-browse-card${inLib ? ' in-library' : ''}${dl ? ' is-downloading' : ''}" data-id="${book.id}">
    ${inLib ? '<span class="in-lib-badge">In Library</span>' : ''}
    <div class="book-cover" style="${coverStyle}">
      ${coverInner}
      ${dlOverlay}
      ${!dl ? `<button class="catalog-card-orb ${inLib && isDownloaded ? 'catalog-card-orb-owned' : ''}" data-id="${book.id}" title="${inLib && isDownloaded ? 'Open in library' : 'Download'}">
        ${actionIcon === 'check'
          ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12l5 5L20 6"/></svg>'
          : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/></svg>'
        }
      </button>` : ''}
    </div>
    <div class="book-card-info">
      <p class="book-card-title">${book.title}</p>
      ${book.author ? `<p class="book-card-meta">${escHtml(book.author)}</p>` : ''}
      ${metaBits ? `<p class="book-card-sub">${dl ? (dl.status === 'error' ? 'Failed' : 'Installing…') : metaBits}</p>` : ''}
    </div>
  </div>`;
}

// ── Background download state ─────────────────────────────────────────────────
// _downloadStates: Map<bookId, { percent, chapterIndex, chapterCount, filename, status, errorMsg }>
//   status: 'installing' | 'error'

const _downloadStates = new Map();

function _setupDownloadProgressListener() {
  api.catalog.onDownloadProgress(prog => {
    const state = _downloadStates.get(prog.bookId);
    if (!state) return;
    if (prog.type === 'done') return; // handled by the promise .then()
    state.percent      = prog.percent ?? 0;
    state.chapterIndex = prog.chapterIndex ?? 0;
    state.chapterCount = prog.chapterCount ?? 0;
    state.filename     = prog.filename ?? '';
    state.loaded       = prog.loaded ?? 0;
    state.totalBytes   = prog.totalBytes ?? 0;
    _updateCardProgress(prog.bookId);
    if (_dlModalBookId === prog.bookId) _updateDownloadModal(prog);
  });
}

function _updateCardProgress(bookId) {
  const card = document.querySelector(`.catalog-browse-card[data-id="${bookId}"]`);
  if (!card) return;

  const state = _downloadStates.get(bookId);
  const cover = card.querySelector('.book-cover');
  if (!cover) return;

  let overlay = cover.querySelector('.book-dl-overlay');

  if (!state) {
    overlay?.remove();
    card.classList.remove('is-downloading');
    return;
  }

  const CIRC = 97.4;

  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'book-dl-overlay';
    cover.appendChild(overlay);
    card.classList.add('is-downloading');
  }

  if (state.status === 'error') {
    overlay.classList.add('book-dl-error-state');
    overlay.innerHTML = `
      <span class="book-dl-err-icon">✕</span>
      <span class="book-dl-label">Failed</span>
      <button class="book-dl-retry-btn" data-id="${bookId}">Retry</button>`;
    overlay.querySelector('.book-dl-retry-btn').addEventListener('click', e => {
      e.stopPropagation();
      const book = _catalogCache?.find(b => b.id === bookId);
      if (!book) return;
      _downloadStates.delete(bookId);
      // If already in library, just re-download files; otherwise add to library
      if (catalogBookIsInLibrary(bookId)) {
        downloadBookWithProgress(book);
      } else {
        addToLibraryWithProgress(book);
      }
    });
  } else {
    const pct = state.percent ?? 0;
    const off = (CIRC * (1 - pct / 100)).toFixed(1);
    overlay.classList.remove('book-dl-error-state');
    overlay.innerHTML = `
      <svg class="book-dl-ring" viewBox="0 0 36 36">
        <circle class="ring-track" cx="18" cy="18" r="15.5"/>
        <circle class="ring-fill" cx="18" cy="18" r="15.5"
          style="stroke-dasharray:${CIRC};stroke-dashoffset:${off}"/>
      </svg>
      <span class="book-dl-pct">${pct}%</span>
      <button class="book-dl-cancel-btn" data-id="${bookId}" title="Cancel download">✕</button>`;
    overlay.querySelector('.book-dl-cancel-btn').addEventListener('click', e => {
      e.stopPropagation();
      api.catalog.cancelDownload({ bookId });
    });
  }

  // Update the sub-line text on the card info
  const sub = card.querySelector('.book-card-sub');
  if (sub) sub.textContent = state.status === 'error' ? 'Failed' : 'Installing…';
}

// Returns a promise that resolves true when download completes, false on error/cancel
function waitForDownload(bookId) {
  return new Promise(resolve => {
    if (!_downloadStates.has(bookId)) { resolve(true); return; }
    const tid = setInterval(() => {
      const s = _downloadStates.get(bookId);
      if (!s)                  { clearInterval(tid); resolve(true);  }
      else if (s.status === 'error') { clearInterval(tid); resolve(false); }
    }, 400);
  });
}

function addToLibraryWithProgress(book) {
  if (_downloadStates.has(book.id)) return;

  _downloadStates.set(book.id, { percent: 0, chapterIndex: 0, chapterCount: 0, filename: '', status: 'installing' });
  hide($('book-detail-modal'));
  _openDownloadModal(book);
  _updateCardProgress(book.id);

  api.catalog.addToLibrary({ bookId: book.id }).then(async res => {
    _closeDownloadModal(book.id);
    if (res?.cancelled) {
      _downloadStates.delete(book.id);
      _updateCardProgress(book.id);
      return;
    }
    if (res?.error) {
      _downloadStates.set(book.id, { status: 'error', errorMsg: res.error, percent: 0 });
      _updateCardProgress(book.id);
      _showDownloadModalError(book, res.error);
      return;
    }
    _applyDownloadResult(book.id, res);
    _downloadStates.delete(book.id);
    await loadLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
  });
}

function downloadBookWithProgress(book) {
  if (_downloadStates.has(book.id)) return;

  _downloadStates.set(book.id, { percent: 0, chapterIndex: 0, chapterCount: 0, filename: '', status: 'installing' });
  hide($('book-detail-modal'));
  _openDownloadModal(book);
  _updateCardProgress(book.id);

  api.catalog.download({ bookId: book.id }).then(async res => {
    _closeDownloadModal(book.id);
    if (res?.cancelled) {
      _downloadStates.delete(book.id);
      _updateCardProgress(book.id);
      return;
    }
    if (res?.error) {
      _downloadStates.set(book.id, { status: 'error', errorMsg: res.error, percent: 0 });
      _updateCardProgress(book.id);
      _showDownloadModalError(book, res.error);
      return;
    }
    _applyDownloadResult(book.id, res);
    _downloadStates.delete(book.id);
    renderLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
  });
}

function _applyDownloadResult(bookId, res) {
  const cached = _catalogCache?.find(b => b.id === bookId);
  if (cached) {
    cached.downloadedLocally = true;
    cached.localPath = res.localPath || null;
    if (res.coverPath) cached.localCoverPath = res.coverPath;
    if (res.chapters) cached.chapters = res.chapters;
  }
  const libBook = S.books.find(b => b.id === bookId);
  if (libBook) {
    libBook.downloadedLocally = true;
    libBook.localPath = res.localPath || null;
    libBook.isCloudOnly = false;
    if (res.chapters) libBook.chapters = res.chapters;
    if (res.coverPath) libBook.coverPath = res.coverPath;
  }
}

// ── Download progress modal ────────────────────────────────────────────────────

let _dlModalBookId = null;
let _dlModalBook   = null;

function _openDownloadModal(book) {
  _dlModalBook   = book;
  _dlModalBookId = book.id;

  $('dl-modal-title').textContent  = book.title;
  $('dl-modal-status').textContent = 'Preparing…';
  $('dl-file-name').textContent    = '';
  $('dl-file-bytes').textContent   = '';
  $('dl-overall-text').textContent = '0%';
  $('dl-total-mb').textContent     = '';
  $('dl-file-fill').style.width    = '0%';
  $('dl-overall-fill').style.width = '0%';
  hide($('dl-error-section'));
  show($('dl-modal-body'));

  const coverUrl = `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${book.id}/cover.jpg`;
  const coverEl = $('dl-modal-cover');
  coverEl.style.backgroundImage = coverUrl ? `url('${coverUrl}')` : 'none';
  coverEl.style.backgroundSize  = 'cover';
  coverEl.style.backgroundPosition = 'center';

  show($('dl-modal'));
}

function _closeDownloadModal(bookId) {
  if (_dlModalBookId !== bookId) return;
  _dlModalBookId = null;
  _dlModalBook   = null;
  hide($('dl-modal'));
}

function _showDownloadModalError(book, errorMsg) {
  if (_dlModalBookId !== book?.id) _openDownloadModal(book);
  hide($('dl-modal-body'));
  $('dl-error-msg').textContent = errorMsg || 'Download failed.';
  show($('dl-error-section'));
  show($('dl-modal'));
}

function _updateDownloadModal(prog) {
  if (prog.type === 'cover') {
    $('dl-modal-status').textContent = 'Downloading cover…';
    $('dl-file-name').textContent    = 'cover image';
    $('dl-file-fill').style.width    = '100%';
    $('dl-overall-fill').style.width = (prog.percent || 95) + '%';
    return;
  }
  const chIdx   = (prog.chapterIndex ?? 0) + 1;
  const chTotal = prog.chapterCount  ?? 1;
  const pct     = prog.percent ?? 0;

  $('dl-modal-status').textContent = `File ${chIdx} of ${chTotal}`;
  $('dl-file-name').textContent    = prog.filename || '';

  if (prog.loaded != null && prog.totalBytes > 0) {
    const filePct = Math.round(prog.loaded / prog.totalBytes * 100);
    $('dl-file-fill').style.width = filePct + '%';
    $('dl-file-bytes').textContent = `${_fmtMb(prog.loaded)} / ${_fmtMb(prog.totalBytes)}`;
  } else {
    $('dl-file-fill').style.width = '0%';
    $('dl-file-bytes').textContent = '';
  }

  $('dl-overall-fill').style.width = pct + '%';
  $('dl-overall-text').textContent = `${chIdx} of ${chTotal} files · ${pct}%`;
}

function _fmtMb(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

async function renderCatalog(forceRefresh = false) {
  const content = $('catalog-content');

  if (!authUser) {
    content.innerHTML = '';
    $('catalog-empty-msg').textContent = 'Sign in to browse the Marketplace.';
    hide($('catalog-loading')); show($('catalog-empty')); return;
  }

  if (!forceRefresh && _catalogCache) {
    _renderCatalogContent(_catalogCache);
    return;
  }

  content.innerHTML = '';
  show($('catalog-loading')); hide($('catalog-empty'));

  const result = await api.catalog.getAll();
  hide($('catalog-loading'));

  if (result.error) {
    $('catalog-empty-msg').textContent = 'Failed to load Marketplace: ' + result.error;
    show($('catalog-empty')); return;
  }

  _catalogCache = result.books;
  _renderCatalogContent(_catalogCache);
}

function _renderCatalogContent(books) {
  const q = $('catalog-search-input')?.value || '';
  let filtered = q
    ? books.filter(book => matchesSearchRecord([
        book.title,
        book.author,
        book.series,
        ...(book.tags || []),
      ], q))
    : books;

  const content = $('catalog-content');
  hide($('catalog-loading'));

  if (filtered.length === 0) {
    content.innerHTML = '';
    $('catalog-empty-msg').textContent = q ? 'No matching books.' : 'No audiobooks in the Marketplace yet.';
    show($('catalog-empty')); return;
  }
  hide($('catalog-empty'));

  // Group by saga/series; standalone books go in a separate section
  const seriesMap = new Map();
  const standalone = [];

  for (const book of filtered) {
    if (book.series) {
      if (!seriesMap.has(book.series)) seriesMap.set(book.series, []);
      seriesMap.get(book.series).push(book);
    } else {
      standalone.push(book);
    }
  }

  let html = '';
  let sectionIndex = 0;

  for (const [seriesName, seriesBooks] of seriesMap) {
    const first = seriesBooks[0];
    const sectionKinds = ['rune', 'circle', 'tri'];
    const sigilKind = sectionKinds[sectionIndex % sectionKinds.length];
    const sub = [first?.author || '', `${seriesBooks.length} volume${seriesBooks.length === 1 ? '' : 's'}`]
      .filter(Boolean)
      .join(' · ');
    html += `<div class="catalog-section">
      <div class="catalog-section-head">
        <div class="catalog-section-headline">
          ${catalogSectionSigilHTML(sigilKind)}
          <h2 class="catalog-section-title serif">${escHtml(seriesName)}</h2>
          ${sub ? `<p class="catalog-section-sub">${escHtml(sub)}</p>` : ''}
        </div>
        <button class="catalog-section-link" type="button">View all</button>
      </div>
      <div class="book-grid">${seriesBooks.map(catalogBookCardHTML).join('')}</div>
    </div>`;
    sectionIndex += 1;
  }

  if (standalone.length) {
    const label = seriesMap.size > 0 ? 'Standalones' : 'All Books';
    const sub = seriesMap.size > 0 ? 'Curated this week' : `${standalone.length} titles`;
    html += `<div class="catalog-section">
      <div class="catalog-section-head">
        <div class="catalog-section-headline">
          ${catalogSectionSigilHTML('tri')}
          <h2 class="catalog-section-title serif">${label}</h2>
          <p class="catalog-section-sub">${escHtml(sub)}</p>
        </div>
        <button class="catalog-section-link" type="button">View all</button>
      </div>
      <div class="book-grid">${standalone.map(catalogBookCardHTML).join('')}</div>
    </div>`;
  }

  content.innerHTML = html;

  content.querySelectorAll('.catalog-browse-card').forEach(card => {
    card.addEventListener('click', e => {
      if (e.target.closest('.catalog-card-orb')) return;
      const book = filtered.find(b => b.id === card.dataset.id);
      if (book) openBookDetailModal(book);
    });
    card.addEventListener('contextmenu', e => {
      const book = filtered.find(b => b.id === card.dataset.id);
      if (book) showCatalogContextMenu(e, book);
    });

    card.querySelectorAll('.catalog-card-orb').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const bookId = btn.dataset.id;
        const book = filtered.find(b => b.id === bookId);
        if (!book) return;
        const inLib = catalogBookIsInLibrary(book.id);
        const isDownloaded = !!book.downloadedLocally || catalogBookHasLocalCopy(book.id);
        if (inLib && isDownloaded) {
          const libBook = S.books.find(b => b.id === bookId) || book;
          openCatalogBook(libBook);
        } else if (inLib) {
          downloadBookWithProgress(book);
        } else {
          addToLibraryWithProgress(book);
        }
      });
    });
  });

  // Re-attach overlay button listeners for any in-progress downloads that were
  // rendered as static HTML (buttons have no listeners until _updateCardProgress runs)
  for (const bookId of _downloadStates.keys()) {
    _updateCardProgress(bookId);
  }
}

// ── Catalog context menu ────────────────────────────────────────────────────

let _ctxCatalogBook = null;

function showCatalogContextMenu(e, book) {
  e.preventDefault();
  _ctxCatalogBook = book;

  const isPrivileged = authUser && book.uploaded_by === authUser.id;

  toggle($('cat-ctx-edit'),   isPrivileged);
  toggle($('cat-ctx-attach-epub'), isPrivileged);
  toggle($('cat-ctx-delete'), isPrivileged);
  const divider = document.querySelector('.cat-ctx-owner-only');
  if (divider) toggle(divider, isPrivileged);

  // Already in library?
  const inLib         = catalogBookIsInLibrary(book.id);
  const isDownloaded  = book.downloadedLocally || catalogBookHasLocalCopy(book.id);
  const isDownloading = _downloadStates.has(book.id);
  toggle($('cat-ctx-open-library'), inLib);
  toggle($('cat-ctx-mid-divider'), true);
  $('cat-ctx-add').textContent = isDownloaded
    ? '✓ Downloaded'
    : isDownloading
      ? '↓ Downloading…'
      : (inLib ? '↓ Download' : '+ Add to Library');
  $('cat-ctx-add').disabled = isDownloaded || isDownloading;

  toggle($('cat-ctx-redownload'),   isDownloaded && !isDownloading);
  toggle($('cat-ctx-remove-local'), isDownloaded && !isDownloading);

  const menu = $('cat-ctx-menu');
  menu.style.left = Math.min(e.clientX, window.innerWidth  - 220) + 'px';
  menu.style.top  = Math.min(e.clientY, window.innerHeight - 160) + 'px';
  show(menu);
}

function hideCatalogContextMenu() { hide($('cat-ctx-menu')); }

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function openBookDetailModal(book) {
  const col = bookColor(book.title);

  // Cover
  const wrap = $('book-detail-cover-wrap');
  if (book.coverUrl) {
    wrap.innerHTML = `<img src="${book.coverUrl}" class="book-detail-cover-img" alt="Cover">`;
  } else {
    wrap.innerHTML = `<div class="book-detail-cover-placeholder" style="background:${col.bg};color:${col.text}">${initials(book.title)}</div>`;
  }

  $('book-detail-title').textContent = book.title;
  $('book-detail-author').textContent = book.author || '';

  const seriesEl = $('book-detail-series');
  if (book.series) {
    seriesEl.textContent = book.series + (book.series_order ? ` #${book.series_order}` : '');
    show(seriesEl);
  } else {
    seriesEl.textContent = '';
    hide(seriesEl);
  }

  const chapEl = $('book-detail-chapters');
  if (chapEl) {
    chapEl.textContent = book.chapter_count
      ? `${book.chapter_count} chapter${book.chapter_count !== 1 ? 's' : ''}`
      : '';
  }

  // Action button: Play / Download / Add to Library
  const addBtn = $('book-detail-add-btn');
  const alreadyAdded  = catalogBookIsInLibrary(book.id);
  const isDownloaded  = book.downloadedLocally || catalogBookHasLocalCopy(book.id);
  const isDownloading = _downloadStates.has(book.id);

  addBtn.disabled = isDownloading;
  addBtn.textContent = isDownloaded
    ? '▶ Play'
    : isDownloading
      ? 'Downloading…'
      : (alreadyAdded ? '↓ Download' : '+ Add to My Library');
  addBtn.classList.toggle('already-added', isDownloaded);

  // Remove old listener by cloning
  const newBtn = addBtn.cloneNode(true);
  addBtn.parentNode.replaceChild(newBtn, addBtn);

  newBtn.addEventListener('click', () => {
    if (isDownloaded) {
      hide($('book-detail-modal'));
      // Use library version which has chapters with local filepaths
      const libBook = S.books.find(b => b.id === book.id) || book;
      openCatalogBook(libBook);
    } else if (!isDownloading) {
      if (alreadyAdded) {
        downloadBookWithProgress(book);
      } else {
        addToLibraryWithProgress(book);
      }
    }
  });

  show($('book-detail-modal'));
}

// ── Catalog upload modal ───────────────────────────────────────────────────────

const CUP = { folderPath: null, coverPath: null };

function showCupStep(stepId) {
  ['cup-step1','cup-step2','cup-step3','cup-step4','cup-step5'].forEach(id => {
    toggle($(id), id === stepId);
  });
}

async function openCatalogUploadModal() {
  CUP.folderPath = null;
  CUP.coverPath  = null;
  $('cup-folder-name').textContent = 'No folder selected';
  hide($('cup-step1-next'));
  $('cup-title').value       = '';
  $('cup-author').value      = '';
  $('cup-series').value      = '';
  $('cup-series-order').value = '';
  $('cup-cover-display').textContent = '';

  showCupStep('cup-step1');
  show($('catalog-upload-modal'));
}

function setupCatalogUploadModal() {
  $('cup-step1-cancel').addEventListener('click', () => hide($('catalog-upload-modal')));
  $('catalog-upload-modal').addEventListener('click', e => {
    if (e.target === $('catalog-upload-modal')) hide($('catalog-upload-modal'));
  });

  // Step 1: pick folder
  $('cup-pick-folder').addEventListener('click', async () => {
    const folder = await api.openFolder();
    if (!folder) return;
    CUP.folderPath = folder;
    $('cup-folder-name').textContent = folder.split(/[\\/]/).pop();
    if (!$('cup-title').value) {
      $('cup-title').value = CUP.folderPath.split(/[\\/]/).pop().replace(/[_-]/g, ' ').trim();
    }
    showCupStep('cup-step2');
  });

  $('cup-step1-next').addEventListener('click', () => {
    if (!CUP.folderPath) return;
    if (!$('cup-title').value) {
      $('cup-title').value = CUP.folderPath.split(/[\\/]/).pop().replace(/[_-]/g, ' ').trim();
    }
    showCupStep('cup-step2');
  });

  // Step 2: metadata
  $('cup-step2-back').addEventListener('click', () => showCupStep('cup-step1'));

  $('cup-step2-next').addEventListener('click', () => {
    const title = $('cup-title').value.trim();
    if (!title) { alert('Book title is required.'); return; }
    showCupStep('cup-step3');
  });

  // Step 3: cover art + upload trigger
  $('cup-step3-back').addEventListener('click', () => showCupStep('cup-step2'));

  $('cup-pick-cover').addEventListener('click', async () => {
    const filePath = await api.openImageFile();
    if (!filePath) return;
    CUP.coverPath = filePath;
    $('cup-cover-display').textContent = filePath.split(/[\\/]/).pop();
  });

  $('cup-step3-upload').addEventListener('click', async () => {
    // Capture ALL form values immediately before any DOM changes
    const title       = $('cup-title').value.trim();
    const author      = $('cup-author').value.trim() || null;
    const series      = $('cup-series').value.trim() || null;
    const seriesOrder = $('cup-series-order').value || null;
    const coverPath   = CUP.coverPath || null;
    const folderPath  = CUP.folderPath;

    if (!title) { alert('Book title is required.'); return; }

    console.log('[catalog:upload] payload:', { folderPath, title, author, series, seriesOrder });

    // Step 4: progress
    showCupStep('cup-step4');
    $('cup-progress-fill').style.width = '0%';
    $('cup-progress-pct').textContent  = '0%';
    $('cup-progress-msg').textContent  = 'Starting…';

    api.catalog.onUploadProgress(data => {
      const pct = data.progress || 0;
      $('cup-progress-fill').style.width = pct + '%';
      $('cup-progress-pct').textContent   = pct + '%';
      $('cup-progress-msg').textContent   = data.message || '';
    });

    const res = await api.catalog.upload({ folderPath, title, author, series, seriesOrder, coverPath });

    if (res.error) {
      $('cup-progress-msg').textContent = 'Error: ' + res.error;
      $('cup-progress-fill').style.width = '0%';
      setTimeout(() => showCupStep('cup-step3'), 2000);
    } else {
      showCupStep('cup-step5');
      _catalogCache = null;
    }
  });

  // Step 5: done
  $('cup-done-btn').addEventListener('click', () => {
    hide($('catalog-upload-modal'));
    renderCatalog(true);
  });

  $('book-detail-close').addEventListener('click', () => hide($('book-detail-modal')));
  $('book-detail-modal').addEventListener('click', e => {
    if (e.target === $('book-detail-modal')) hide($('book-detail-modal'));
  });

  $('catalog-search-input').addEventListener('input', () => {
    if (_catalogCache) _renderCatalogContent(_catalogCache);
  });

  // ── Catalog context menu handlers ─────────────────────────────────────────
  document.addEventListener('click', e => {
    if (!$('cat-ctx-menu').classList.contains('hidden') && !$('cat-ctx-menu').contains(e.target)) {
      hideCatalogContextMenu();
    }
  });

  $('cat-ctx-add').addEventListener('click', () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    addToLibraryWithProgress(book);
  });

  $('cat-ctx-edit').addEventListener('click', () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    $('edit-book-title').value        = book.title || '';
    $('edit-book-author').value       = book.author || '';
    $('edit-book-series').value       = book.series || '';
    $('edit-book-series-order').value = book.series_order || '';
    setEditBookGenres(book.genres || []);
    show($('edit-book-modal'));
  });

  $('cat-ctx-attach-epub').addEventListener('click', async () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    await attachEpubToBook(book);
    _catalogCache = null;
    renderCatalog(true);
  });

  $('cat-ctx-open-library').addEventListener('click', () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    const localBook = S.books.find(b => String(b.id) === String(book.id) || String(linkedCatalogBookId(b) || '') === String(book.id));
    if (!localBook) {
      showToast('This book is not in your library yet.', true);
      return;
    }
    S.activeCollectionId = null;
    S.sidebarCollectionPreset = null;
    showView('library');
    requestAnimationFrame(() => {
      const card = document.querySelector(`#book-grid .book-card[data-id="${localBook.id}"]`);
      if (card) card.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    });
  });

  $('cat-ctx-copy-link').addEventListener('click', async () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    const shareLink = `grimoire://marketplace/book/${book.id}`;
    const ok = await copyText(shareLink);
    showToast(ok ? 'Share link copied.' : 'Could not copy share link.', !ok);
  });

  $('edit-book-cancel').addEventListener('click', () => hide($('edit-book-modal')));
  $('edit-book-modal').addEventListener('click', e => {
    if (e.target === $('edit-book-modal')) hide($('edit-book-modal'));
  });

  $('edit-book-save').addEventListener('click', async () => {
    const book = _ctxCatalogBook;
    if (!book) return;
    const title       = $('edit-book-title').value.trim();
    const author      = $('edit-book-author').value.trim() || null;
    const series      = $('edit-book-series').value.trim() || null;
    const seriesOrder = $('edit-book-series-order').value || null;
    const genres      = getEditBookGenres();
    if (!title) { alert('Title is required.'); return; }
    $('edit-book-save').disabled = true;
    $('edit-book-save').textContent = 'Saving…';
    const res = await api.catalog.editBook({ bookId: book.id, title, author, series, seriesOrder, genres });
    $('edit-book-save').disabled = false;
    $('edit-book-save').textContent = 'Save';
    if (res.error) { alert('Error: ' + res.error); return; }
    hide($('edit-book-modal'));
    _catalogCache = null;
    renderCatalog(true);
  });

  $('cat-ctx-delete').addEventListener('click', async () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;

    const confirmed = await showConfirmDialog(
      'Remove from Marketplace',
      `Are you sure you want to remove "${book.title}" from the marketplace? This cannot be undone.`
    );
    if (!confirmed) return;

    // Remove card from DOM immediately for instant feedback
    const card = document.querySelector(`.catalog-browse-card[data-id="${book.id}"]`);
    if (card) card.remove();

    const res = await api.catalog.deleteBook({ bookId: book.id });
    if (res.error) {
      showToast('Error removing book: ' + res.error, true);
      // Restore the view since removal failed
      _catalogCache = null;
      renderCatalog(true);
      return;
    }

    // Remove from local library if present
    S.books = S.books.filter(b => b.id !== book.id && linkedCatalogBookId(b) !== book.id);
    _catalogCache = null;

    showToast(`"${book.title}" removed from the marketplace.`);
    renderCatalog(true);
    renderLibrary();
  });

  // ── Marketplace context menu: Re-download / Remove local files ────────────
  $('cat-ctx-redownload').addEventListener('click', async () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    const ok = confirm(`Re-download "${book.title}"?\n\nThis will replace all local files.`);
    if (!ok) return;
    _downloadStates.set(book.id, { percent: 0, chapterIndex: 0, chapterCount: 0, filename: '', status: 'installing' });
    _openDownloadModal(book);
    _updateCardProgress(book.id);
    const res = await api.catalog.redownload({ bookId: book.id });
    _closeDownloadModal(book.id);
    if (res?.error) { _showDownloadModalError(book, res.error); return; }
    if (res?.cancelled) { _downloadStates.delete(book.id); _updateCardProgress(book.id); return; }
    _applyDownloadResult(book.id, res);
    _downloadStates.delete(book.id);
    renderLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
    showToast(`"${book.title}" re-downloaded.`);
  });

  $('cat-ctx-remove-local').addEventListener('click', async () => {
    hideCatalogContextMenu();
    const book = _ctxCatalogBook;
    if (!book) return;
    const ok = confirm(`Remove local files for "${book.title}"?\n\nThe book stays in your library; you can re-download anytime.`);
    if (!ok) return;
    const res = await api.catalog.removeLocalFiles({ bookId: book.id });
    if (res?.error) { showToast('Error: ' + res.error, true); return; }
    // Mark as not downloaded
    if (book) book.downloadedLocally = false;
    const cached = _catalogCache?.find(b => b.id === book.id);
    if (cached) cached.downloadedLocally = false;
    const libBook = S.books.find(b => b.id === book.id);
    if (libBook) { libBook.downloadedLocally = false; libBook.isCloudOnly = true; }
    renderLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
    showToast(`Local files for "${book.title}" removed.`);
  });

  // ── Library context menu: Re-download / Remove local files ─────────────────
  $('ctx-redownload').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const ok = confirm(`Re-download "${book.title}"?\n\nThis will replace all local files.`);
    if (!ok) return;
    _downloadStates.set(book.id, { percent: 0, chapterIndex: 0, chapterCount: 0, filename: '', status: 'installing' });
    _openDownloadModal(book);
    const res = await api.catalog.redownload({ bookId: book.id });
    _closeDownloadModal(book.id);
    if (res?.error) { _showDownloadModalError(book, res.error); return; }
    if (res?.cancelled) { _downloadStates.delete(book.id); return; }
    _applyDownloadResult(book.id, res);
    _downloadStates.delete(book.id);
    renderLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
    showToast(`"${book.title}" re-downloaded.`);
  });

  $('ctx-remove-local').addEventListener('click', async () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const ok = confirm(`Remove local files for "${book.title}"?\n\nThe book stays in your library; you can re-download anytime.`);
    if (!ok) return;
    const res = await api.catalog.removeLocalFiles({ bookId: book.id });
    if (res?.error) { showToast('Error: ' + res.error, true); return; }
    book.downloadedLocally = false;
    book.isCloudOnly = true;
    const cached = _catalogCache?.find(b => b.id === book.id);
    if (cached) cached.downloadedLocally = false;
    renderLibrary();
    if (_catalogCache) _renderCatalogContent(_catalogCache);
    showToast(`Local files for "${book.title}" removed.`);
  });

  // ── Download modal controls ────────────────────────────────────────────────
  $('dl-minimize-btn').addEventListener('click', () => {
    // Minimize: hide modal, download continues; card overlay shows progress
    const bookId = _dlModalBookId;
    _dlModalBookId = null;
    _dlModalBook   = null;
    hide($('dl-modal'));
    if (bookId) showToast('Download continues in background.');
  });

  $('dl-cancel-btn').addEventListener('click', () => {
    const bookId = _dlModalBookId;
    if (bookId) api.catalog.cancelDownload({ bookId });
    _closeDownloadModal(bookId);
  });

  $('dl-retry-btn').addEventListener('click', () => {
    const book = _dlModalBook;
    if (!book) return;
    hide($('dl-error-section'));
    show($('dl-modal-body'));
    downloadBookWithProgress(book);
  });

  $('dl-modal').addEventListener('click', e => {
    if (e.target === $('dl-modal')) {
      const bookId = _dlModalBookId;
      _dlModalBookId = null;
      _dlModalBook   = null;
      hide($('dl-modal'));
      if (bookId) showToast('Download continues in background.');
    }
  });

  // Wire up the generic confirm dialog buttons
  _confirmSetup();
}

// ── S3 settings ────────────────────────────────────────────────────────────────

async function openS3SettingsModal() {
  const cfg = await api.s3.getConfig();
  $('s3-region').value = cfg?.region || '';
  $('s3-bucket').value = cfg?.bucket || '';
  $('s3-access-key').value = cfg?.accessKeyId || '';
  $('s3-secret-key').value = ''; // never show secret
  $('s3-secret-key').placeholder = cfg?.hasSecret ? 'Leave blank to keep current' : 'Enter secret key';
  hide($('s3-test-result'));
  show($('s3-modal'));
}

async function saveS3FormValues() {
  await api.s3.saveConfig({
    region:          $('s3-region').value.trim()     || 'us-east-1',
    bucket:          $('s3-bucket').value.trim(),
    accessKeyId:     $('s3-access-key').value.trim(),
    secretAccessKey: $('s3-secret-key').value || undefined,
  });
}

function setAuthMode(mode) {
  $('auth-overlay').dataset.mode = mode;
  hide($('auth-loading'));
  show($('auth-form-wrap'));
  const isLogin = mode === 'login';
  $('auth-email').classList.remove('hidden');
  $('auth-username').classList.toggle('hidden', isLogin);
  $('auth-form-subtitle').textContent = isLogin
    ? 'Sign in with your email to access your library'
    : 'Create an account with email, username, and password';
  $('auth-submit').textContent = isLogin ? 'Sign In' : 'Create Account';
  $('auth-switch-text').textContent = isLogin ? "Don't have an account?" : 'Already have one?';
  $('auth-switch-btn').textContent = isLogin ? 'Sign Up' : 'Sign In';
}

function hideAuthOverlay() {
  const overlay = $('auth-overlay');
  overlay.classList.add('auth-fade-out');
  overlay.addEventListener('transitionend', () => {
    hide(overlay);
    overlay.classList.remove('auth-fade-out');
  }, { once: true });
}

function showAuthError(message) {
  $('auth-error').textContent = message;
  show($('auth-error'));
}

async function checkAuthAndPull() {
  const session = await api.auth.getSession();
  if (session?.testBypass) {
    hideAuthOverlay();
    await loadLibrary();
    return;
  }
  if (session?.user) {
    authUser = session.user;
    void api.homeBackground.sync?.({ mode: document.documentElement.classList.contains('sanctum-theme-ethereal') ? 'ethereal' : 'nocturne' }).catch(() => {});
    $('settings-email').textContent = displayUsername(authUser);
    updateApprovedUI();
    updateAccountBtn();
    api.sync.onStatus(updateSyncDot);
    updateSyncDot('syncing');
    hideAuthOverlay();
    updateSyncDot('idle');
    await loadLibrary();
    return;
  }
  setAuthMode('login');
}

function updateApprovedUI() {
  // Show upload button in catalog view only for logged-in users.
  const btn = $('catalog-upload-btn');
  if (btn) toggle(btn, !!authUser);
}

function updateAccountBtn() {
  const el = $('sidebar-email');
  if (el) el.textContent = authUser ? displayUsername(authUser) : 'Not signed in';
}

async function handleAuthSubmit() {
  const email = $('auth-email').value.trim();
  const username = $('auth-username').value.trim();
  const password = $('auth-password').value;
  const mode = $('auth-overlay').dataset.mode || 'login';
  if (!email || !password || (mode === 'signup' && !username)) {
    showAuthError(mode === 'signup'
      ? 'Email, username, and password are required.'
      : 'Email and password are required.');
    return;
  }

  const button = $('auth-submit');
  button.disabled = true;
  button.textContent = 'Please wait…';
  hide($('auth-error'));
  try {
    const result = mode === 'login'
      ? await api.auth.login({ email, password })
      : await api.auth.signup({ email, username, password });
    if (result?.error) {
      showAuthError(result.error);
      return;
    }
    if (result?.needsConfirmation) {
      showAuthError('Check your email to confirm your account, then sign in.');
      setAuthMode('login');
      return;
    }
    if (!result?.user) {
      showAuthError('Sanctum could not establish your account session.');
      return;
    }
    authUser = result.user;
    void api.homeBackground.sync?.({ mode: document.documentElement.classList.contains('sanctum-theme-ethereal') ? 'ethereal' : 'nocturne' }).catch(() => {});
    $('settings-email').textContent = displayUsername(authUser);
    updateAccountBtn();
    updateApprovedUI();
    api.sync.onStatus(updateSyncDot);
    updateSyncDot('syncing');
    hideAuthOverlay();
    updateSyncDot('idle');
    await loadLibrary();
  } catch (error) {
    showAuthError(error.message || 'Could not sign in.');
  } finally {
    button.disabled = false;
    if (authUser) button.textContent = 'Sign In';
    else setAuthMode(mode);
  }
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  setupSanctumGateway();
  setupAudio();
  setupSeekBars();
  setupKeys();
  setupUI();
  window.SanctumDesign?.setup();
  await setupEpubUI();
  setupSplitModal();
  setupCatalogUploadModal();
  _setupDownloadProgressListener();
  setupAutoUpdater();
  updateVolSlider();
  await checkAuthAndPull();
}

function safeScreenImage(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

function screenFilteredItems() {
  const query = SCREEN.query.trim().toLowerCase();
  return SCREEN.items.filter(item => {
    if (SCREEN.filter !== 'all' && item.kind !== SCREEN.filter) return false;
    if (!query) return true;
    return [
      item.title,
      item.year,
      item.genre,
      item.director,
      item.actors,
    ].some(value => String(value || '').toLowerCase().includes(query));
  });
}

function renderScreenFeature(item, index = 0) {
  const feature = $('screen-feature');
  const backdrop = $('screen-backdrop');
  if (!item) {
    hide(feature);
    backdrop.classList.remove('active');
    backdrop.style.backgroundImage = '';
    return;
  }

  show(feature);
  $('screen-feature-title').textContent = item.title || 'Untitled';
  $('screen-feature-overline').textContent = item.kind === 'show'
    ? 'SERIES IN THE PROGRAMME'
    : 'FEATURE IN THE PROGRAMME';
  $('screen-feature-plot').textContent = item.plot || 'No synopsis has been preserved for this title.';
  $('screen-feature-director').textContent = item.director || item.writer || 'UNKNOWN';
  $('screen-feature-number').textContent = String(index + 1).padStart(2, '0');

  const meta = $('screen-feature-meta');
  meta.replaceChildren();
  const values = [
    item.kind === 'show' ? 'Series' : 'Film',
    item.year,
    item.rated,
    item.runtime,
    item.genre?.split(',')[0],
    item.imdbRating ? `IMDb ${item.imdbRating}` : '',
  ].filter(Boolean);
  values.forEach(value => {
    const span = document.createElement('span');
    span.textContent = value;
    meta.appendChild(span);
  });

  const poster = $('screen-feature-poster');
  poster.replaceChildren();
  const monogram = document.createElement('span');
  monogram.id = 'screen-feature-monogram';
  monogram.textContent = String(item.title || 'S').trim().charAt(0).toUpperCase();
  poster.appendChild(monogram);
  const posterUrl = safeScreenImage(item.poster);
  if (posterUrl) {
    const image = document.createElement('img');
    image.alt = `${item.title || 'Title'} poster`;
    image.src = posterUrl;
    image.addEventListener('load', () => monogram.remove(), { once: true });
    image.addEventListener('error', () => image.remove(), { once: true });
    poster.appendChild(image);
    backdrop.style.backgroundImage = `url("${posterUrl.replaceAll('"', '%22')}")`;
    backdrop.classList.add('active');
  } else {
    backdrop.classList.remove('active');
    backdrop.style.backgroundImage = '';
  }
}

function renderScreenRealm() {
  const items = screenFilteredItems();
  const programme = $('screen-programme');
  const empty = $('screen-empty');
  $('screen-volume-count').textContent = String(SCREEN.items.length).padStart(2, '0');
  $('screen-local-search-count').textContent = SCREEN.query
    ? `${String(items.length).padStart(2, '0')} FOUND`
    : 'ALL TITLES';

  if (!items.length) {
    hide(programme);
    hide($('screen-feature'));
    show(empty);
    empty.querySelector('span').textContent = SCREEN.items.length ? 'NO MATCHING SCREENING' : 'THE HOUSE IS DARK';
    empty.querySelector('h2').textContent = SCREEN.items.length ? 'Nothing matches the programme.' : 'No stories are screening.';
    empty.querySelector('p').textContent = SCREEN.items.length
      ? 'Change the filter or search another title.'
      : 'Find a film or series and place it on tonight’s programme.';
    $('screen-empty-discover').classList.toggle('hidden', Boolean(SCREEN.items.length));
    $('screen-backdrop').classList.remove('active');
    return;
  }

  hide(empty);
  show(programme);
  if (!items.some(item => item.id === SCREEN.selectedId)) SCREEN.selectedId = items[0].id;
  const selectedIndex = Math.max(0, items.findIndex(item => item.id === SCREEN.selectedId));
  renderScreenFeature(items[selectedIndex], selectedIndex);

  programme.replaceChildren();
  items.forEach((item, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `screen-card${item.id === SCREEN.selectedId ? ' active' : ''}`;
    card.dataset.mediaId = item.id;
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', String(item.id === SCREEN.selectedId));
    card.setAttribute('aria-label', `${item.title}, ${item.year || item.kind}`);
    const posterUrl = safeScreenImage(item.poster);
    if (posterUrl) {
      const image = document.createElement('img');
      image.src = posterUrl;
      image.alt = '';
      image.addEventListener('error', () => {
        image.replaceWith(Object.assign(document.createElement('span'), {
          textContent: String(item.title || 'S').charAt(0),
        }));
      }, { once: true });
      card.appendChild(image);
    } else {
      const fallback = document.createElement('span');
      fallback.textContent = String(item.title || 'S').charAt(0);
      card.appendChild(fallback);
    }
    card.addEventListener('click', () => {
      SCREEN.selectedId = item.id;
      renderScreenRealm();
      programme.querySelector(`[data-media-id="${CSS.escape(item.id)}"]`)?.scrollIntoView({
        behavior: 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
    });
    programme.appendChild(card);
  });
}

async function loadScreenLibrary() {
  const result = await api.screen.getLibrary();
  if (result?.error) throw new Error(result.error);
  SCREEN.items = Array.isArray(result) ? result : [];
  if (!SCREEN.items.some(item => item.id === SCREEN.selectedId)) {
    SCREEN.selectedId = SCREEN.items[0]?.id || '';
  }
  renderScreenRealm();
}

function renderScreenDiscoveryResults() {
  const container = $('screen-discovery-results');
  container.replaceChildren();
  if (!SCREEN.searchResults.length) {
    const idle = document.createElement('div');
    idle.className = 'screen-discovery-idle';
    idle.innerHTML = '<span>NO TITLES FOUND</span><p>Try another title or loosen the type filter.</p>';
    container.appendChild(idle);
    return;
  }
  const ownedIds = new Set(SCREEN.items.map(item => item.imdbId).filter(Boolean));
  SCREEN.searchResults.forEach(result => {
    const row = document.createElement('article');
    row.className = 'screen-result';
    const posterUrl = safeScreenImage(result.poster);
    if (posterUrl) {
      const image = document.createElement('img');
      image.className = 'screen-result-poster';
      image.src = posterUrl;
      image.alt = '';
      row.appendChild(image);
    } else {
      const fallback = document.createElement('div');
      fallback.className = 'screen-result-poster';
      row.appendChild(fallback);
    }
    const copy = document.createElement('div');
    copy.className = 'screen-result-copy';
    const type = result.kind === 'show' ? 'Series' : 'Film';
    copy.innerHTML = `<span>${escHtml(type)} / ${escHtml(result.year || 'YEAR UNKNOWN')}</span><h3>${escHtml(result.title)}</h3>`;
    row.appendChild(copy);
    const button = document.createElement('button');
    button.type = 'button';
    const owned = ownedIds.has(result.imdbId);
    button.textContent = owned ? 'In programme' : 'Add title';
    button.disabled = owned;
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Preserving…';
      const added = await api.screen.add({ imdbId: result.imdbId });
      if (added?.error) {
        button.disabled = false;
        button.textContent = 'Try again';
        const status = $('screen-discovery-status');
        status.textContent = added.error;
        status.classList.add('error');
        show(status);
        return;
      }
      await loadScreenLibrary();
      renderScreenDiscoveryResults();
    });
    row.appendChild(button);
    container.appendChild(row);
  });
}

async function openScreenDiscovery() {
  show($('screen-discovery-modal'));
  hide($('screen-discovery-status'));
  $('screen-provider-state').textContent = 'CHECKING INDEX';
  $('screen-provider-state').classList.remove('ready');
  const status = await api.screen.getStatus();
  if (status?.configured) {
    hide($('screen-provider-setup'));
    show($('screen-query-form'));
    $('screen-provider-state').textContent = 'OMDb CONNECTED';
    $('screen-provider-state').classList.add('ready');
    window.setTimeout(() => $('screen-query').focus(), 40);
  } else {
    hide($('screen-query-form'));
    show($('screen-provider-setup'));
    $('screen-provider-state').textContent = 'INDEX KEY REQUIRED';
    window.setTimeout(() => $('screen-api-key').focus(), 40);
  }
}

function setupScreenRealm() {
  const realm = $('screen-realm');
  if (!realm || realm.dataset.ready === 'true') return;
  realm.dataset.ready = 'true';

  const closeDiscovery = () => hide($('screen-discovery-modal'));
  $('screen-home').addEventListener('click', () => {
    hide(realm);
    document.body.classList.remove('sanctum-screen');
    $('sanctum-gateway').classList.remove('gateway-exit');
    show($('sanctum-gateway'));
    document.querySelector('.realm-tab[data-media="screen"]')?.focus();
  });
  $('screen-discover').addEventListener('click', openScreenDiscovery);
  $('screen-empty-discover').addEventListener('click', openScreenDiscovery);
  $('screen-discovery-close').addEventListener('click', closeDiscovery);
  $('screen-discovery-modal').addEventListener('click', event => {
    if (event.target === $('screen-discovery-modal')) closeDiscovery();
  });

  const localSearch = $('screen-local-search');
  const localInput = $('screen-local-search-input');
  const openLocalSearch = () => {
    show(localSearch);
    window.setTimeout(() => localInput.focus(), 30);
  };
  const closeLocalSearch = () => {
    SCREEN.query = '';
    localInput.value = '';
    hide(localSearch);
    renderScreenRealm();
  };
  $('screen-search-trigger').addEventListener('click', openLocalSearch);
  $('screen-local-search-clear').addEventListener('click', closeLocalSearch);
  localInput.addEventListener('input', () => {
    SCREEN.query = localInput.value;
    renderScreenRealm();
  });

  realm.querySelectorAll('[data-screen-filter]').forEach(button => {
    button.addEventListener('click', () => {
      SCREEN.filter = button.dataset.screenFilter;
      realm.querySelectorAll('[data-screen-filter]').forEach(item => {
        item.classList.toggle('active', item === button);
      });
      renderScreenRealm();
    });
  });

  $('screen-provider-setup').addEventListener('submit', async event => {
    event.preventDefault();
    const apiKey = $('screen-api-key').value.trim();
    const submit = event.currentTarget.querySelector('button');
    submit.disabled = true;
    submit.textContent = 'Verifying…';
    $('screen-provider-error').textContent = '';
    const result = await api.screen.setApiKey({ apiKey });
    submit.disabled = false;
    submit.textContent = 'Connect index';
    if (result?.error) {
      $('screen-provider-error').textContent = result.error;
      return;
    }
    hide($('screen-provider-setup'));
    show($('screen-query-form'));
    $('screen-provider-state').textContent = 'OMDb CONNECTED';
    $('screen-provider-state').classList.add('ready');
    $('screen-api-key').value = '';
    $('screen-query').focus();
  });

  $('screen-query-form').addEventListener('submit', async event => {
    event.preventDefault();
    const query = $('screen-query').value.trim();
    if (query.length < 2) return;
    const status = $('screen-discovery-status');
    status.classList.remove('error');
    status.textContent = 'CONSULTING THE PROGRAMME INDEX…';
    show(status);
    const submit = event.currentTarget.querySelector('button');
    submit.disabled = true;
    const result = await api.screen.search({
      query,
      type: $('screen-query-type').value,
      page: 1,
    });
    submit.disabled = false;
    if (result?.error) {
      status.textContent = result.error;
      status.classList.add('error');
      if (result.code === 'OMDB_KEY_REQUIRED' || result.code === 'OMDB_KEY_INVALID') {
        hide($('screen-query-form'));
        show($('screen-provider-setup'));
        $('screen-provider-state').textContent = 'INDEX KEY REQUIRED';
        $('screen-provider-state').classList.remove('ready');
      }
      return;
    }
    SCREEN.searchResults = result.results || [];
    status.textContent = `${String(result.total || SCREEN.searchResults.length).padStart(2, '0')} TITLES FOUND`;
    renderScreenDiscoveryResults();
  });

  $('screen-feature-remove').addEventListener('click', async event => {
    const button = event.currentTarget;
    if (button.dataset.confirm !== 'true') {
      button.dataset.confirm = 'true';
      button.textContent = 'Click again to remove';
      window.setTimeout(() => {
        if (button.dataset.confirm === 'true') {
          delete button.dataset.confirm;
          button.textContent = 'Remove from programme';
        }
      }, 2600);
      return;
    }
    delete button.dataset.confirm;
    const mediaId = SCREEN.selectedId;
    button.disabled = true;
    const result = await api.screen.remove({ mediaId });
    button.disabled = false;
    button.textContent = 'Remove from programme';
    if (result?.error) return;
    SCREEN.selectedId = '';
    await loadScreenLibrary();
  });

  document.addEventListener('keydown', event => {
    if (realm.classList.contains('hidden')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openLocalSearch();
    }
    if (event.key === 'Escape') {
      if (!$('screen-discovery-modal').classList.contains('hidden')) closeDiscovery();
      else if (!localSearch.classList.contains('hidden')) closeLocalSearch();
    }
  });
}

function setupSanctumGateway() {
  const gateway = $('sanctum-gateway');
  const appBody = $('body');
  if (!gateway || !appBody) return;
  setupReadingChamber();
  setupEchoRealm();
  setupManhwaRealm();
  setupScreenRealm();

  const themeToggle = $('gateway-theme-toggle');
  let gatewayThemeTimer = 0;
  const applyGatewayTheme = (theme, { persist = false, animate = false } = {}) => {
    const ethereal = theme === 'ethereal';
    document.documentElement.classList.toggle('sanctum-theme-ethereal', ethereal);
    document.body.classList.toggle('sanctum-ethereal', ethereal);
    gateway.dataset.theme = ethereal ? 'ethereal' : 'nocturne';
    void api.homeBackground.sync?.({ mode: ethereal ? 'ethereal' : 'nocturne' }).catch(() => {});
    if (themeToggle) {
      themeToggle.setAttribute('aria-pressed', String(ethereal));
      themeToggle.setAttribute(
        'aria-label',
        ethereal ? 'Appearance: Ethereal. Switch to Nocturne' : 'Appearance: Nocturne. Switch to Ethereal',
      );
      const label = themeToggle.querySelector('span');
      if (label) label.textContent = ethereal ? 'Ethereal' : 'Nocturne';
    }
    if (persist) {
      try {
        localStorage.setItem('sanctum-theme', ethereal ? 'ethereal' : 'nocturne');
      } catch (_) {}
    }
    if (animate) {
      window.clearTimeout(gatewayThemeTimer);
      gateway.classList.remove('gateway-theme-awakening');
      void gateway.offsetWidth;
      gateway.classList.add('gateway-theme-awakening');
      gatewayThemeTimer = window.setTimeout(() => {
        gateway.classList.remove('gateway-theme-awakening');
      }, 1100);
    }
  };
  let savedGatewayTheme = 'nocturne';
  try {
    if (localStorage.getItem('sanctum-theme') === 'ethereal') savedGatewayTheme = 'ethereal';
  } catch (_) {}
  applyGatewayTheme(savedGatewayTheme);
  themeToggle?.addEventListener('click', () => {
    const nextTheme = gateway.dataset.theme === 'ethereal' ? 'nocturne' : 'ethereal';
    applyGatewayTheme(nextTheme, { persist: true, animate: true });
  });

  const realms = {
    books: {
      count: '01',
      type: 'THE WRITTEN WORD',
      name: 'The Archive',
      description: 'Novels, essays, and worlds held between two covers.',
    },
    audiobooks: {
      count: '02',
      type: 'THE LIVING VOICE',
      name: 'The Echo',
      description: 'Stories carried through breath, rhythm, and the dark.',
    },
    screen: {
      count: '03',
      type: 'THE MOVING IMAGE',
      name: 'The Theatre',
      description: 'Films and series—every frame, season, and obsession.',
    },
    manhwa: {
      count: '04',
      type: 'THE ILLUSTRATED WORLD',
      name: 'The Panels',
      description: 'Ink, color, and impossible worlds unfolding vertically.',
    },
  };
  const tabs = [...document.querySelectorAll('.realm-tab')];
  let activeMedia = 'books';
  let wheelLocked = false;
  let archiveQuery = '';
  let archiveFilter = 'all';
  let pendingEpubPath = '';
  let pendingEpubFiles = [];
  let importPreviewToken = 0;
  let pendingCoverPath = '';
  let novelJobId = '';
  let novelSelection = null;
  let novelSearchToken = 0;
  let novelImporting = false;
  let shelvingNovelJobId = '';
  const backgroundNovelJobs = new Map();
  const importingNovelJobs = new Set();

  const renderBackgroundNovelJobs = () => {
    const visibleJobs = [...backgroundNovelJobs.values()]
      .filter(job => !job.imported && ['queued', 'running', 'waiting', 'completed', 'failed', 'cancelled', 'shelving'].includes(job.status))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 4);
    toggle($('novel-job-dock'), visibleJobs.length > 0);
    $('novel-job-count').textContent = String(visibleJobs.length).padStart(2, '0');
    $('novel-job-list').innerHTML = visibleJobs.map(job => {
      const cancellable = ['queued', 'running', 'waiting'].includes(job.status);
      const resumable = ['failed', 'cancelled'].includes(job.status);
      const removable = ['failed', 'cancelled', 'completed'].includes(job.status);
      const shelfable = job.status === 'completed' && !!job.artifact?.epubPath && !job.imported;
      const message = job.status === 'shelving'
        ? 'Preserving the validated volume…'
        : shelfable && job.deferImport
          ? (job.message || 'EPUB ready — select Shelve to try again.')
          : (job.error || job.message || job.status);
      const detail = job.total ? `${job.completed || 0} / ${job.total} · ${message}` : message;
      return `<article class="novel-job-entry ${escHtml(job.status)}" data-novel-job="${escHtml(job.jobId)}">
        <strong>${escHtml(job.title || 'Untitled acquisition')}</strong>
        <p>${escHtml(detail)}</p>
        <div class="novel-job-actions">
          ${cancellable ? '<button type="button" data-cancel-novel>Cancel</button>' : ''}
          ${resumable ? '<button type="button" data-resume-novel>Resume</button>' : ''}
          ${shelfable ? '<button type="button" data-shelve-novel>Shelve</button>' : ''}
          ${removable ? '<button type="button" data-remove-novel>Remove</button>' : ''}
        </div>
        <div class="novel-job-track"><i style="width:${Math.max(0, Math.min(100, Number(job.progress) || 0))}%"></i></div>
      </article>`;
    }).join('');
    $('novel-job-list').querySelectorAll('[data-cancel-novel]').forEach(button => {
      button.addEventListener('click', async () => {
        const jobId = button.closest('[data-novel-job]')?.dataset.novelJob;
        if (jobId) await api.novelSearch.cancel(jobId);
      });
    });
    $('novel-job-list').querySelectorAll('[data-resume-novel]').forEach(button => {
      button.addEventListener('click', async () => {
        const jobId = button.closest('[data-novel-job]')?.dataset.novelJob;
        if (!jobId) return;
        button.disabled = true;
        button.textContent = 'Resuming…';
        const resumed = await api.novelSearch.resume(jobId);
        if (resumed?.error) {
          const job = backgroundNovelJobs.get(jobId);
          backgroundNovelJobs.set(jobId, { ...job, status: 'failed', error: resumed.error });
          renderBackgroundNovelJobs();
        } else {
          backgroundNovelJobs.set(jobId, resumed);
          renderBackgroundNovelJobs();
        }
      });
    });
    $('novel-job-list').querySelectorAll('[data-shelve-novel]').forEach(button => {
      button.addEventListener('click', async () => {
        const jobId = button.closest('[data-novel-job]')?.dataset.novelJob;
        const job = backgroundNovelJobs.get(jobId);
        if (!jobId || !job) return;
        button.disabled = true;
        button.textContent = 'Shelving…';
        await shelveCompletedNovelJob(job);
      });
    });
    $('novel-job-list').querySelectorAll('[data-remove-novel]').forEach(button => {
      button.addEventListener('click', async () => {
        const jobId = button.closest('[data-novel-job]')?.dataset.novelJob;
        const job = backgroundNovelJobs.get(jobId);
        if (!jobId || !job) return;
        if (!confirm(`Remove the "${job.title}" acquisition and all saved chapter checkpoints?`)) return;
        const removed = await api.novelSearch.remove(jobId);
        if (removed?.error) {
          backgroundNovelJobs.set(jobId, { ...job, status: 'failed', error: removed.error });
        } else {
          backgroundNovelJobs.delete(jobId);
        }
        renderBackgroundNovelJobs();
      });
    });
  };

  const shelveCompletedNovelJob = async job => {
    if (!job?.artifact?.epubPath || job.imported || importingNovelJobs.has(job.jobId)) return;
    importingNovelJobs.add(job.jobId);
    shelvingNovelJobId = job.jobId;
    backgroundNovelJobs.set(job.jobId, { ...job, status: 'shelving', message: 'Preserving the validated volume…' });
    renderBackgroundNovelJobs();
    novelImporting = true;
    try {
      const book = await api.importEpub({
        epubPath: job.artifact.epubPath,
        title: job.artifact.title || job.title,
        author: job.artifact.author || null,
        coverPath: job.artifact.coverPath || null,
      });
      if (book?.error) throw new Error(book.error);
      const index = S.books.findIndex(item => item.id === book.id);
      if (index >= 0) S.books[index] = book;
      else S.books.unshift(book);
      await api.novelSearch.markImported(job.jobId);
      backgroundNovelJobs.set(job.jobId, { ...job, imported: true, status: 'completed' });
      renderArchiveRealm(archiveQuery, archiveFilter);
    } catch (error) {
      const pending = await api.novelSearch.markImportPending(job.jobId, error.message);
      backgroundNovelJobs.set(job.jobId, pending?.error
        ? {
            ...job,
            status: 'completed',
            deferImport: true,
            error: null,
            message: `EPUB is safe, but shelving needs another attempt: ${error.message}`,
          }
        : pending);
    } finally {
      novelImporting = false;
      shelvingNovelJobId = '';
      importingNovelJobs.delete(job.jobId);
      renderBackgroundNovelJobs();
    }
  };
  api.onEpubImportProgress?.(({ message, progress }) => {
    if (novelImporting) {
      if (shelvingNovelJobId && backgroundNovelJobs.has(shelvingNovelJobId)) {
        const job = backgroundNovelJobs.get(shelvingNovelJobId);
        backgroundNovelJobs.set(shelvingNovelJobId, {
          ...job,
          status: 'shelving',
          progress: Number(progress) || job.progress,
          message: message || 'Preserving the validated volume…',
        });
        renderBackgroundNovelJobs();
      }
      show($('novel-progress'));
      $('novel-progress-bar').style.width = `${Math.max(0, Math.min(100, Number(progress) || 0))}%`;
      $('novel-progress-message').textContent = message || 'Shelving the volume…';
      return;
    }
    const submit = $('archive-import-submit');
    if (!submit || !submit.disabled) return;
    submit.firstChild.textContent = `${message || `Preserving volume… ${progress || 0}%`} `;
  });

  const selectRealm = media => {
    const realm = realms[media];
    if (!realm) return;
    activeMedia = media;
    gateway.dataset.activeRealm = media;
    $('realm-current').textContent = realm.count;
    $('realm-type').textContent = realm.type;
    $('realm-name').textContent = realm.name;
    $('realm-description').textContent = realm.description;
    const realmLive = media === 'books' || media === 'audiobooks' || media === 'manhwa';
    $('realm-enter').dataset.media = media;
    $('realm-enter').querySelector('span').textContent = realmLive ? 'Enter realm' : 'Wing sealed';
    $('realm-enter').disabled = !realmLive;
    tabs.forEach(tab => {
      const active = tab.dataset.media === media;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    const copy = gateway.querySelector('.realm-copy');
    copy.classList.remove('realm-copy-shift');
    void copy.offsetWidth;
    copy.classList.add('realm-copy-shift');
  };

  const enterRealm = media => {
    if (media !== 'books' && media !== 'audiobooks' && media !== 'manhwa') return;
    if (gateway.classList.contains('gateway-exit')) return;
    document.body.dataset.sanctumMedia = media;
    sessionStorage.setItem('sanctum-media', media);
    gateway.classList.add('gateway-exit');
    if (media === 'manhwa') {
      window.setTimeout(() => {
        hide(gateway);
        show($('manhwa-realm'));
        document.body.classList.add('sanctum-manhwa');
        enterManhwaRealm();
      }, document.documentElement.classList.contains('reduce-motion') ? 0 : 160);
      return;
    }
    if (media === 'audiobooks') {
      window.setTimeout(() => {
        hide(gateway);
        show($('echo-realm'));
        document.body.classList.add('sanctum-echo');
        loadLibrary()
          .then(renderEchoCollection)
          .catch(error => console.error('[Sanctum] Echo hydration failed:', error));
      }, document.documentElement.classList.contains('reduce-motion') ? 0 : 160);
      return;
    }
    if (media === 'screen') {
      window.setTimeout(() => {
        hide(gateway);
        show($('screen-realm'));
        document.body.classList.add('sanctum-screen');
        loadScreenLibrary().catch(error => {
          console.error('[Sanctum] Theatre hydration failed:', error);
        });
      }, 620);
      return;
    }
    S.libraryFilter = 'epub';
    window.setTimeout(() => {
      hide(gateway);
      show($('archive-realm'));
      document.body.classList.add('sanctum-archive');
      renderArchiveRealm();
      loadLibrary().then(() => renderArchiveRealm()).catch(error => {
        console.error('[Sanctum] Archive hydration failed:', error);
      });
    }, document.documentElement.classList.contains('reduce-motion') ? 0 : 160);
  };

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      selectRealm(tab.dataset.media);
      enterRealm(tab.dataset.media);
    });
    tab.addEventListener('mouseenter', () => selectRealm(tab.dataset.media));
  });
  $('realm-enter').addEventListener('click', () => enterRealm(activeMedia));
  gateway.addEventListener('wheel', event => {
    if (wheelLocked || Math.abs(event.deltaY) < 12) return;
    wheelLocked = true;
    const index = tabs.findIndex(tab => tab.dataset.media === activeMedia);
    const next = (index + (event.deltaY > 0 ? 1 : -1) + tabs.length) % tabs.length;
    selectRealm(tabs[next].dataset.media);
    window.setTimeout(() => { wheelLocked = false; }, 360);
  }, { passive: true });

  const resetArchiveImport = () => {
    pendingEpubPath = '';
    pendingEpubFiles = [];
    importPreviewToken += 1;
    $('archive-author-input').value = '';
    $('archive-author-input').disabled = false;
    $('archive-title-input').disabled = false;
    pendingCoverPath = '';
    $('archive-epub-name').textContent = 'Choose .epub';
    $('archive-title-input').value = '';
    $('archive-cover-preview').removeAttribute('src');
    hide($('archive-cover-preview'));
    show($('archive-cover-placeholder'));
    hide($('archive-import-error'));
    $('archive-import-submit').disabled = false;
    $('archive-import-submit').firstChild.textContent = 'Add to the Archive ';
  };
  const closeArchiveImport = () => {
    hide($('archive-import-modal'));
    resetArchiveImport();
  };
  $('archive-add-book').addEventListener('click', () => {
    resetArchiveImport();
    show($('archive-import-modal'));
    window.setTimeout(() => $('archive-epub-picker').focus(), 50);
  });
  $('archive-home').addEventListener('click', () => {
    clearArchiveSearch();
    hide($('archive-realm'));
    document.body.classList.remove('sanctum-archive');
    gateway.classList.remove('gateway-exit');
    show(gateway);
    selectRealm('books');
  });
  $('archive-import-close').addEventListener('click', closeArchiveImport);
  $('archive-import-modal').addEventListener('click', event => {
    if (event.target === $('archive-import-modal')) closeArchiveImport();
  });
  const selectImportFiles = async paths => {
    const token = ++importPreviewToken;
    pendingEpubFiles = paths.filter(p => /\.epub$/i.test(p));
    pendingEpubPath = pendingEpubFiles[0] || '';
    if (!pendingEpubPath) return;
    const metadata = await api.previewEpub(pendingEpubPath);
    if (token !== importPreviewToken) return;
    if (metadata.error) { $('archive-import-error').textContent = metadata.error; show($('archive-import-error')); return; }
    hide($('archive-import-error'));
    const multiple = pendingEpubFiles.length > 1;
    $('archive-epub-name').textContent = multiple ? `${pendingEpubFiles.length} EPUB books selected` : pendingEpubPath.split(/[\\/]/).pop();
    $('archive-title-input').value = multiple ? 'Each book uses its embedded title' : metadata.title;
    $('archive-title-input').disabled = multiple;
    $('archive-author-input').value = multiple ? '' : metadata.author;
    $('archive-author-input').disabled = multiple;
    pendingCoverPath = metadata.coverPath || '';
    if (pendingCoverPath) { $('archive-cover-preview').src = pathToUrl(pendingCoverPath); show($('archive-cover-preview')); hide($('archive-cover-placeholder')); }
  };
  $('archive-epub-picker').addEventListener('click', async () => {
    const selected = await api.openEpubFiles();
    if (selected?.length) await selectImportFiles(selected);
  });
  document.addEventListener('dragover', event => { if ([...event.dataTransfer.types].includes('Files')) event.preventDefault(); });
  document.addEventListener('drop', async event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    const paths = [...event.dataTransfer.files].map(file => file.path).filter(Boolean);
    if (!paths.some(p => /\.epub$/i.test(p))) return;
    resetArchiveImport(); show($('archive-import-modal'));
    await selectImportFiles(paths);
  });
  $('archive-cover-picker').addEventListener('click', async () => {
    const selected = await api.openImageFile();
    if (!selected) return;
    pendingCoverPath = selected;
    $('archive-cover-preview').src = pathToUrl(selected);
    show($('archive-cover-preview'));
    hide($('archive-cover-placeholder'));
  });
  $('archive-import-form').addEventListener('submit', async event => {
    event.preventDefault();
    const title = $('archive-title-input').value.trim();
    const error = $('archive-import-error');
    if (!pendingEpubPath || !title) {
      error.textContent = !pendingEpubPath ? 'Choose an EPUB file.' : 'Give the volume a title.';
      show(error);
      return;
    }
    const submit = $('archive-import-submit');
    submit.disabled = true;
    submit.firstChild.textContent = 'Binding volume… ';
    hide(error);
    let book;
    try {
      for (const epubPath of [...pendingEpubFiles]) {
        submit.firstChild.textContent = `Adding ${pendingEpubFiles.indexOf(epubPath) + 1} of ${pendingEpubFiles.length}? `;
        book = await api.importEpub({ epubPath, title: pendingEpubFiles.length === 1 ? title : undefined, author: pendingEpubFiles.length === 1 ? $('archive-author-input').value.trim() : undefined, coverPath: pendingEpubFiles.length === 1 ? pendingCoverPath || null : null });
        if (book?.error) throw new Error(book.error);
        const existingIndex = S.books.findIndex(item => item.id === book.id);
        if (existingIndex >= 0) S.books[existingIndex] = book;
        else S.books.unshift(book);
      }
    } catch (importError) {
      renderArchiveRealm();
      error.textContent = `The volume could not be bound: ${importError?.message || 'import service unavailable'}`;
      show(error);
      submit.disabled = false;
      submit.firstChild.textContent = 'Try again ';
      return;
    }
    if (book?.error) {
      error.textContent = book.error;
      show(error);
      submit.disabled = false;
      submit.firstChild.textContent = 'Add to the Archive ';
      return;
    }
    const index = S.books.findIndex(item => item.id === book.id);
    if (index >= 0) S.books[index] = book;
    else S.books.unshift(book);
    closeArchiveImport();
    renderArchiveRealm(archiveQuery, archiveFilter);
  });

  const setNovelError = message => {
    $('novel-search-error').textContent = message || '';
    toggle($('novel-search-error'), !!message);
  };
  const setNovelBusy = (busy, message = '', progress = 0) => {
    toggle($('novel-progress'), busy);
    if (busy) {
      $('novel-progress-message').textContent = message;
      $('novel-progress-bar').style.width = `${progress}%`;
    }
    $('novel-query').disabled = busy;
    $('novel-query-form').querySelector('button').disabled = busy;
    $('novel-bind').disabled = busy;
  };
  const checkNovelEngine = async () => {
    const status = await api.novelSearch.status();
    $('novel-engine-state').textContent = status.ready ? `ENGINE ${status.version || 'READY'}` : 'ENGINE REQUIRED';
    $('novel-engine-state').classList.toggle('ready', !!status.ready);
    toggle($('novel-setup'), !status.ready);
    $('novel-query-form').classList.toggle('hidden', !status.ready);
    return status.ready;
  };
  const closeNovelSearch = () => {
    novelSearchToken += 1;
    if (novelJobId) api.novelSearch.cancel(novelJobId);
    novelJobId = '';
    novelSelection = null;
    novelImporting = false;
    hide($('novel-acquire-panel'));
    hide($('novel-search-modal'));
    setNovelBusy(false);
    setNovelError('');
  };
  const renderNovelResults = results => {
    const host = $('novel-results');
    if (!results.length) {
      host.innerHTML = '<div class="novel-results-empty"><span>NO MATCHING VOLUMES</span><p>Try another title or spelling.</p></div>';
      return;
    }
    host.innerHTML = results.map((result, index) => `
      <button class="novel-result" type="button" data-novel-index="${index}">
        <span class="novel-result-index">NO. ${String(index + 1).padStart(3, '0')}</span>
        <span><strong>${escHtml(result.title)}</strong><small>${result.sources.length} SOURCE${result.sources.length === 1 ? '' : 'S'} · ${escHtml(result.sources.map(source => source.domain).slice(0, 3).join(' / '))}</small></span>
        <span>→</span>
      </button>
    `).join('');
    host.querySelectorAll('[data-novel-index]').forEach(button => {
      button.addEventListener('click', () => {
        novelSelection = results[Number(button.dataset.novelIndex)];
        $('novel-acquire-title').textContent = novelSelection.title;
        $('novel-source-select').innerHTML = novelSelection.sources.map((source, index) =>
          `<option value="${index}">${escHtml(source.domain)}${source.info ? ` — ${escHtml(source.info.slice(0, 80))}` : ''}</option>`
        ).join('');
        $('novel-rights-confirm').checked = false;
        show($('novel-acquire-panel'));
      });
    });
  };
  api.novelSearch.onProgress?.(data => {
    if (data.kind === 'novel-download') {
      backgroundNovelJobs.set(data.jobId, data);
      renderBackgroundNovelJobs();
      if (data.status === 'completed' && data.artifact && !data.imported && !data.deferImport) {
        shelveCompletedNovelJob(data);
      }
      return;
    }
    if (data.jobId) novelJobId = data.jobId;
    show($('novel-progress'));
    $('novel-progress-bar').style.width = `${Math.max(0, Math.min(100, Number(data.progress) || 0))}%`;
    $('novel-progress-message').textContent = data.message || 'Working…';
  });
  $('archive-find-novel').addEventListener('click', async () => {
    const openToken = ++novelSearchToken;
    show($('novel-search-modal'));
    setNovelError('');
    await checkNovelEngine();
    if (openToken !== novelSearchToken || $('novel-search-modal').classList.contains('hidden')) return;
    window.setTimeout(() => $('novel-query').focus(), 50);
  });
  $('novel-search-close').addEventListener('click', closeNovelSearch);
  $('novel-search-modal').addEventListener('click', event => {
    if (event.target === $('novel-search-modal')) closeNovelSearch();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || $('novel-search-modal').classList.contains('hidden')) return;
    event.preventDefault();
    if (!$('novel-acquire-panel').classList.contains('hidden')) hide($('novel-acquire-panel'));
    else closeNovelSearch();
  });
  $('novel-setup-button').addEventListener('click', async () => {
    setNovelBusy(true, 'Preparing the acquisition engine…', 5);
    setNovelError('');
    const result = await api.novelSearch.setup();
    setNovelBusy(false);
    if (!result.ready) setNovelError(result.error || 'The acquisition engine could not be prepared.');
    await checkNovelEngine();
  });
  $('novel-query-form').addEventListener('submit', async event => {
    event.preventDefault();
    const query = $('novel-query').value.trim();
    if (query.length < 2) return setNovelError('Enter at least two characters.');
    const searchToken = ++novelSearchToken;
    setNovelError('');
    hide($('novel-acquire-panel'));
    setNovelBusy(true, 'Consulting the index…', 8);
    let result;
    try {
      result = await api.novelSearch.search({ query });
    } catch (error) {
      if (searchToken !== novelSearchToken) return;
      novelJobId = '';
      setNovelBusy(false);
      setNovelError(error?.message || 'Book search failed. Please try again.');
      return;
    }
    if (searchToken !== novelSearchToken) return;
    novelJobId = '';
    setNovelBusy(false);
    if (result.error) {
      $('novel-results').innerHTML = '';
      if (result.error === 'crawler-not-installed') await checkNovelEngine();
      else setNovelError(result.error);
      return;
    }
    renderNovelResults(result.results || []);
  });
  $('novel-acquire-back').addEventListener('click', () => hide($('novel-acquire-panel')));
  $('novel-chapter-mode').addEventListener('change', event => {
    toggle($('novel-count-field'), event.target.value !== 'all');
  });
  $('novel-cancel').addEventListener('click', async () => {
    if (novelJobId) await api.novelSearch.cancel(novelJobId);
    novelJobId = '';
    setNovelBusy(false);
    setNovelError('Acquisition cancelled.');
  });
  $('novel-bind').addEventListener('click', async () => {
    if (!novelSelection) return;
    if (!$('novel-rights-confirm').checked) return setNovelError('Confirm that this is a legitimate personal copy before continuing.');
    const source = novelSelection.sources[Number($('novel-source-select').value) || 0];
    setNovelError('');
    setNovelBusy(true, 'Inspecting the source…', 10);
    const download = await api.novelSearch.download({
      title: novelSelection.title,
      url: source.url,
      provider: source.provider || null,
      mode: $('novel-chapter-mode').value,
      count: Number($('novel-chapter-count').value) || 10,
    });
    novelJobId = '';
    if (download.error) {
      setNovelBusy(false);
      return setNovelError(download.error);
    }
    backgroundNovelJobs.set(download.jobId, download);
    renderBackgroundNovelJobs();
    closeNovelSearch();
  });

  api.novelSearch.jobs().then(jobs => {
    for (const job of jobs || []) {
      backgroundNovelJobs.set(job.jobId, job);
      if (job.status === 'completed' && job.artifact && !job.imported && !job.deferImport) {
        shelveCompletedNovelJob(job);
      }
    }
    renderBackgroundNovelJobs();
  }).catch(error => console.error('[Sanctum] Could not restore acquisition ledger:', error));
  const openArchiveSearch = () => {
    show($('archive-local-search'));
    $('archive-search-trigger').classList.add('search-active');
    $('archive-local-search-input').focus();
    $('archive-local-search-input').select();
    requestAnimationFrame(() => {
      $('archive-local-search-input').focus();
      $('archive-local-search-input').select();
    });
  };
  const clearArchiveSearch = ({ close = true } = {}) => {
    archiveQuery = '';
    $('archive-local-search-input').value = '';
    $('archive-search-trigger').classList.remove('search-active');
    if (close) hide($('archive-local-search'));
    renderArchiveRealm(archiveQuery, archiveFilter);
  };
  $('archive-search-trigger').addEventListener('click', openArchiveSearch);
  $('archive-local-search-input').addEventListener('input', event => {
    archiveQuery = event.target.value.trim();
    $('archive-search-trigger').classList.toggle('search-active', !!archiveQuery);
    renderArchiveRealm(archiveQuery, archiveFilter);
  });
  $('archive-local-search-input').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (archiveQuery) clearArchiveSearch({ close: false });
    else hide($('archive-local-search'));
  });
  $('archive-local-search-clear').addEventListener('click', () => clearArchiveSearch());
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    if ($('archive-realm').classList.contains('hidden') || !$('reading-chamber').classList.contains('hidden')) return;
    event.preventDefault();
    openArchiveSearch();
  });
  document.querySelectorAll('[data-archive-filter]').forEach(button => {
    button.addEventListener('click', () => {
      archiveFilter = button.dataset.archiveFilter;
      document.querySelectorAll('[data-archive-filter]').forEach(item => {
        item.classList.toggle('active', item === button);
      });
      renderArchiveRealm(archiveQuery, archiveFilter);
    });
  });
}

// ── Manhwa realm (The Panels) ─────────────────────────────────────────────────

function manhwaCoverUrl(entry, slot = 'cover') {
  return mediaArtworkUrl(entry, slot);
}

function compareManhwaChaptersDesc(a, b) {
  const an = Number(a.number);
  const bn = Number(b.number);
  if (Number.isFinite(an) && Number.isFinite(bn)) return bn - an;
  return String(b.number).localeCompare(String(a.number), undefined, { numeric: true });
}

async function enterManhwaRealm() {
  const [library, jobs, readerStates] = await Promise.all([
    api.manhwa.getLibrary(),
    api.manhwa.listDownloadJobs(),
    api.manhwa.getAllReaderStates(),
  ]);
  MANHWA.library = library;
  MANHWA.downloadJobs = new Map((jobs || []).map(job => [job.id, job]));
  MANHWA.readerStateCache = new Map(Object.entries(readerStates || {}));
  renderManhwaWall();
  renderManhwaDownloadDock();
}

function renderManhwaDownloadDock() {
  const dock = $('manhwa-download-dock');
  const jobs = [...MANHWA.downloadJobs.values()]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  toggle(dock, jobs.length > 0);
  $('manhwa-download-count').textContent = String(jobs.length).padStart(2, '0');
  $('manhwa-download-list').innerHTML = jobs.map(job => {
    const complete = job.status === 'complete';
    const failed = ['failed', 'cancelled'].includes(job.status);
    const done = job.completedChapterIds?.length || 0;
    const total = job.chapterIds?.length || 0;
    const mode = String(job.mode || 'balanced').toUpperCase();
    const status = complete
      ? `${done} / ${total} chapters ready`
      : failed
        ? (job.message || job.error || 'Download interrupted.')
        : `${done} / ${total} · ${mode} · ${job.message || 'Preparing…'}`;
    const action = ['queued', 'running'].includes(job.status)
      ? '<button data-job-action="cancel">Cancel</button>'
      : failed
        ? '<button data-job-action="resume">Resume</button><button data-job-action="remove">Dismiss</button>'
        : '<button data-job-action="remove">Dismiss</button>';
    return `<article class="novel-job-entry${failed ? ' failed' : ''}${complete ? ' completed' : ''}" data-job-id="${escHtml(job.id)}">
      <strong>${escHtml(job.title || 'Untitled')}</strong>
      <p>${escHtml(status)}</p>
      <div class="novel-job-track"><i style="width:${Math.max(0, Math.min(100, Number(job.progress) || 0))}%"></i></div>
      <div class="novel-job-actions">${action}</div>
    </article>`;
  }).join('');
  $('manhwa-download-list').querySelectorAll('[data-job-action]').forEach(button => {
    button.addEventListener('click', async () => {
      const card = button.closest('[data-job-id]');
      const jobId = card?.dataset.jobId;
      if (!jobId) return;
      button.disabled = true;
      if (button.dataset.jobAction === 'cancel') await api.manhwa.cancelDownloadJob({ jobId });
      else if (button.dataset.jobAction === 'resume') await api.manhwa.resumeDownloadJob({ jobId });
      else {
        const result = await api.manhwa.removeDownloadJob({ jobId });
        if (!result.error) MANHWA.downloadJobs.delete(jobId);
      }
      renderManhwaDownloadDock();
    });
  });
}

function manhwaReadingTrack(entry) {
  const allChapters = entry.chapters || [];
  const mainChapters = allChapters.filter(chapter => !chapter.isExtra);
  const ordered = [...(mainChapters.length ? mainChapters : allChapters)].sort(compareManhwaChaptersAsc);
  const state = MANHWA.readerStateCache.get(entry.id) || {};
  const currentIndex = ordered.findIndex(chapter => chapter.id === state.currentChapterId);
  if (currentIndex < 0) return { current: '0', position: 0, total: ordered.length };
  const chapterNumber = Number(ordered[currentIndex].number);
  return {
    current: Number.isFinite(chapterNumber)
      ? String(chapterNumber).replace(/\.0+$/, '')
      : String(currentIndex + 1),
    position: currentIndex + 1,
    total: ordered.length,
  };
}

function renderManhwaWall() {
  if (window.SanctumDesign?.library('manhwa')) return;
  const wall = $('manhwa-wall');
  const empty = $('manhwa-empty');
  const visible = (window.SanctumDesign?.sorted('manhwa', MANHWA.library) || MANHWA.library)
    .filter(entry => !MANHWA.query || matchesSearchRecord([
      entry.title,
      entry.author,
      entry.artist,
      entry.sourceLabel,
      entry.source,
      ...(entry.alternativeTitles || []),
      ...(entry.tags || []),
    ], MANHWA.query))
    .sort((a, b) => MANHWA.query
      ? searchRecordScore([
          b.title, b.author, b.artist, ...(b.alternativeTitles || []), ...(b.tags || []),
        ], MANHWA.query)
        - searchRecordScore([
          a.title, a.author, a.artist, ...(a.alternativeTitles || []), ...(a.tags || []),
        ], MANHWA.query)
      : 0);
  const inProgress = MANHWA.library.filter(entry => {
    const state = MANHWA.readerStateCache.get(entry.id);
    const chapterStates = Object.values(state?.chapters || {});
    return chapterStates.length > 0 && chapterStates.some(c => !c.completed);
  }).length;
  $('manhwa-count').textContent = String(visible.length).padStart(2, '0');
  $('manhwa-progress-count').textContent = `${String(inProgress).padStart(2, '0')} IN PROGRESS`;
  if ($('manhwa-local-search-count')) {
    $('manhwa-local-search-count').textContent = MANHWA.query
      ? `${String(visible.length).padStart(2, '0')} FOUND`
      : 'ALL TITLES';
  }
  empty.querySelector('h2').textContent = MANHWA.query ? 'No matching panels.' : 'Nothing here yet.';
  empty.querySelector('p').textContent = MANHWA.query
    ? `Nothing in the collection answers “${MANHWA.query}”.`
    : 'Bring the first title into your collection.';
  toggle(empty, visible.length === 0);
  toggle(wall, visible.length > 0);
  wall.innerHTML = visible.map((entry, index) => {
    const cover = manhwaCoverUrl(entry, 'gallery');
    const track = manhwaReadingTrack(entry);
    const exactNewCount = Math.max(0, Number(entry.newChapterCount) || 0);
    const newCount = entry.hasNewChapters ? Math.max(1, exactNewCount) : 0;
    return `<button class="case${newCount ? ' has-new' : ''}" type="button" data-series-id="${escHtml(entry.id)}" aria-label="${escHtml(`${entry.title || 'Untitled'} — chapter ${track.current} of ${track.total}${newCount ? `, ${newCount} new` : ''}`)}">
      <span class="case-plate">${String(index + 1).padStart(2, '0')}</span>
      ${newCount ? `<span class="case-new-count">+${newCount} NEW</span>` : ''}
      <span class="cover"${cover ? ` style="background-image:url('${cover}')"` : ''}></span>
      <span class="case-meta"><h4>${escHtml(entry.title || 'Untitled')}</h4><p>${escHtml(track.current)} / ${track.total}</p></span>
    </button>`;
  }).join('');
  wall.querySelectorAll('.case').forEach(el => {
    el.addEventListener('click', () => openManhwaDetail(el.dataset.seriesId));
    el.addEventListener('contextmenu', event => {
      event.preventDefault();
      const entry = MANHWA.library.find(item => item.id === el.dataset.seriesId);
      if (entry) window.SanctumDesign?.editArtwork('manhwa', entry);
    });
  });
  // Centre the fan on whatever's already scrolled into view (or the start, on first render).
  window.requestAnimationFrame(updateManhwaWallTilt);
}

function updateManhwaWallTilt() {
  const wall = $('manhwa-wall');
  if (!wall || wall.classList.contains('hidden')) return;
  const rect = wall.getBoundingClientRect();
  if (!rect.width) return;
  const centerX = rect.left + rect.width / 2;
  wall.querySelectorAll('.case').forEach(card => {
    const cardRect = card.getBoundingClientRect();
    const cardCenter = cardRect.left + cardRect.width / 2;
    const delta = Math.max(-1.6, Math.min(1.6, (cardCenter - centerX) / (rect.width / 2)));
    const rotate = delta * 26;
    const scale = 1 - Math.min(0.24, Math.abs(delta) * 0.18);
    const translateY = Math.abs(delta) * 22;
    const translateZ = -Math.abs(delta) * 90;
    card.style.transform = `perspective(1400px) rotateY(${-rotate}deg) translateY(${translateY}px) translateZ(${translateZ}px) scale(${scale})`;
    card.style.zIndex = String(200 - Math.round(Math.abs(delta) * 100));
    card.style.filter = `brightness(${1 - Math.min(0.4, Math.abs(delta) * 0.32)})`;
  });
}

async function openManhwaDetail(seriesId) {
  const entry = MANHWA.library.find(m => m.id === seriesId);
  if (!entry) return;
  MANHWA.detailId = seriesId;
  let range = {};
  try { range = JSON.parse(localStorage.getItem(`sanctum-manhwa-range-${seriesId}`) || '{}'); } catch {}
  $('manhwa-bulk-count').value = range.start ?? entry.chapters.find(chapter => !chapter.downloaded && Number.isFinite(Number(chapter.number)))?.number ?? 1;
  $('manhwa-bulk-end').value = range.end ?? '';
  updateManhwaRangePreview();
  if (!MANHWA.readerStateCache.has(seriesId)) {
    const state = await api.manhwa.getReaderState({ seriesId });
    MANHWA.readerStateCache.set(seriesId, state || {});
  }
  renderManhwaLedger(entry);
  show($('manhwa-detail'));
  if (entry.hasNewChapters) {
    entry.hasNewChapters = false;
    entry.newChapterCount = 0;
    renderManhwaWall();
    api.manhwa.markSeen({ seriesId }).catch(() => {});
  }
}

function updateManhwaRangePreview() {
  const entry = MANHWA.library.find(item => item.id === MANHWA.detailId);
  if (!entry) return;
  const startText = $('manhwa-bulk-count').value;
  const endText = $('manhwa-bulk-end').value;
  const start = Number(startText), end = endText.trim() ? Number(endText) : Infinity;
  if (!startText.trim() || !Number.isFinite(start) || start < 0 || end < start || endText && !Number.isFinite(end)) {
    $('manhwa-range-status').textContent = 'Enter a valid starting chapter and an end at or after it.';
    return;
  }
  const count = entry.chapters.filter(chapter => !chapter.downloaded && String(chapter.number ?? '').trim() && Number.isFinite(Number(chapter.number)) && Number(chapter.number) >= start && Number(chapter.number) <= end).length;
  $('manhwa-range-status').textContent = `${count} missing chapter${count === 1 ? '' : 's'} · Chapter ${start}${end === Infinity ? ' onward' : ` through ${end}`}`;
  localStorage.setItem(`sanctum-manhwa-range-${entry.id}`, JSON.stringify({ start: startText, end: endText }));
}

function renderManhwaLedger(entry) {
  $('manhwa-detail-title').textContent = entry.title || 'Untitled';
  const sourceLabels = { mangadex: 'MangaDex', weebcentral: 'WeebCentral' };
  $('manhwa-detail-source').textContent =
    `Acquired from ${entry.sourceLabel || sourceLabels[entry.source] || entry.source || 'the remote index'}`;
  const cover = manhwaCoverUrl(entry);
  $('manhwa-detail-cover').style.backgroundImage = cover ? `url('${cover}')` : '';
  const scanlatorOptions = entry.scanlatorOptions || [];
  toggle($('manhwa-scanlator-field'), entry.source === 'suwayomi' && scanlatorOptions.length > 0);
  if (entry.source === 'suwayomi' && scanlatorOptions.length) {
    $('manhwa-scanlator-select').innerHTML = scanlatorOptions.map(option =>
      `<option value="${escHtml(option.name)}"${option.name === entry.preferredScanlator ? ' selected' : ''}>${escHtml(option.name)} · ${option.chapterCount}</option>`
    ).join('');
    $('manhwa-scanlator-note').textContent =
      `One release per chapter · ${entry.rawReleaseCount || entry.chapters.length} raw releases collapsed`;
  }
  const state = MANHWA.readerStateCache.get(entry.id) || {};
  const track = manhwaReadingTrack(entry);
  const downloadedCount = entry.chapters.filter(c => c.downloaded).length;
  $('manhwa-detail-progress-bar').style.width = track.total
    ? `${Math.round((track.position / track.total) * 100)}%` : '0%';
  const extras = entry.chapters.filter(chapter => chapter.isExtra).length;
  $('manhwa-detail-chapter-count').textContent =
    `${track.current} / ${track.total}${extras ? ` · ${extras} extras` : ''}`;
  $('manhwa-detail-chapter-count').title = `${downloadedCount} of ${entry.chapters.length} chapters downloaded`;
  const sorted = [...entry.chapters].sort(compareManhwaChaptersDesc);
  $('manhwa-detail-ledger').innerHTML = sorted.map(chapter => {
    const read = !!state.chapters?.[chapter.id]?.completed;
    const label = chapter.title ? chapter.title : `Chapter ${chapter.number ?? '?'}`;
    const dateLabel = chapter.publishAt ? new Date(chapter.publishAt).toLocaleDateString() : '';
    return `<div class="row${read ? ' read' : chapter.downloaded ? ' unread' : ''}${chapter.downloaded ? '' : ' not-downloaded'}" data-chapter-id="${escHtml(chapter.id)}">
      <span class="num">${escHtml(String(chapter.number ?? '—'))}</span>
      <span class="ttl">${escHtml(label)}</span>
      <span class="date">${chapter.downloaded ? escHtml(dateLabel) : 'Download ↓'}</span>
      <span class="tick"></span>
    </div>`;
  }).join('');
  window.SanctumDesign?.manhwaDetail(entry);
}

function setManhwaSearchError(message) {
  $('manhwa-search-error').textContent = message || '';
  toggle($('manhwa-search-error'), !!message);
}

function renderManhwaResults(results, { pending = false, reset = false } = {}) {
  const host = $('manhwa-results');
  if (reset) host.replaceChildren();
  if (!results.length) {
    if (!host.querySelector('[data-result-key]')) host.innerHTML = pending
      ? '<div class="novel-results-empty"><span>SEARCHING</span><p>Checking available archives…</p></div>'
      : '<div class="novel-results-empty"><span>NO MATCHING TITLES</span><p>Try another title or spelling.</p></div>';
    return;
  }
  host.querySelector('.novel-results-empty')?.remove();
  const existing = new Map([...host.querySelectorAll('[data-result-key]')].map(button => [button.dataset.resultKey, button]));
  // Keep existing buttons in place while a pointer or keyboard focus is on the
  // list. A late source must never replace a button during a click.
  const interacting = host.matches(':hover') || host.contains(document.activeElement);
  const ordered = [];
  for (const [index, result] of results.entries()) {
    const key = result.source + ':' + result.sourceId;
    let button = existing.get(key);
    if (!button) {
      button = document.createElement('button'); button.type = 'button'; button.className = 'novel-result'; button.dataset.resultKey = key;
      button.innerHTML = '<span class="novel-result-index"></span><span><strong></strong><small></small></span><span aria-hidden="true">→</span>';
      button.addEventListener('click', async () => {
        const picked = button._manhwaResult;
        const selectionToken = MANHWA.selectionToken = (MANHWA.selectionToken || 0) + 1;
        MANHWA.selection = picked;
        $('manhwa-acquire-title').textContent = picked.title;
        $('manhwa-acquire-meta').textContent = [picked.sourceLabel, picked.author, picked.status, picked.year].filter(Boolean).join(' · ');
        $('manhwa-chapter-picker').textContent = 'Loading chapter list…';
        $('manhwa-bind').disabled = true;
        show($('manhwa-acquire-panel'));
        try {
          const detail = await api.manhwa.getSeries({ sourceId: picked.sourceId, source: picked.source, manga: picked });
          if (selectionToken !== MANHWA.selectionToken || MANHWA.selection !== picked) return;
          if (detail.error) { $('manhwa-chapter-picker').textContent = detail.error; return; }
          const main = detail.manga?.mainChapterCount || detail.chapters.filter(chapter => !chapter.isExtra).length;
          const extras = detail.manga?.extraChapterCount || detail.chapters.filter(chapter => chapter.isExtra).length;
          $('manhwa-chapter-picker').textContent = detail.chapters.length
            ? main + ' main chapters' + (extras ? ' + ' + extras + ' extras' : '') + ' available (English)'
            : 'No downloadable chapters on this source. Try another result.';
          $('manhwa-bind').disabled = false;
        } catch (error) {
          if (selectionToken === MANHWA.selectionToken) $('manhwa-chapter-picker').textContent = error.message || 'Could not load chapters.';
        }
      });
      host.append(button);
    }
    button._manhwaResult = result;
    button.querySelector('.novel-result-index').textContent = 'NO. ' + String(index + 1).padStart(3, '0');
    button.querySelector('strong').textContent = result.title;
    button.querySelector('small').textContent = [result.sourceLabel, Number.isFinite(Number(result.mainChapterCount)) ? result.mainChapterCount + ' main chapters' : '', result.author, result.status, result.year].filter(Boolean).join(' · ');
    ordered.push(button);
  }
  host._manhwaOrder = ordered;
  if (!interacting) ordered.forEach(button => host.append(button));
}

let manhwaChromeTimer = null;
let manhwaSaveTimer = null;
let manhwaReaderOpenToken = 0;
let manhwaPagedWheelAt = 0;

function flashManhwaChrome(duration = 5200) {
  const chrome = $('manhwa-reader-chrome');
  chrome.classList.add('visible');
  clearTimeout(manhwaChromeTimer);
  manhwaChromeTimer = setTimeout(() => {
    if (!$('manhwa-reader-shortcuts').classList.contains('hidden')) return;
    if (chrome.matches(':hover') || chrome.contains(document.activeElement)) return;
    hideManhwaChrome();
  }, duration);
}

function hideManhwaChrome() {
  clearTimeout(manhwaChromeTimer);
  $('manhwa-reader-chrome').classList.remove('visible');
  hide($('manhwa-reader-shortcuts'));
}

function toggleManhwaChrome() {
  const chrome = $('manhwa-reader-chrome');
  if (chrome.classList.contains('visible')) hideManhwaChrome();
  else flashManhwaChrome(7000);
}

function compareManhwaChaptersAsc(a, b) {
  const an = Number(a.number);
  const bn = Number(b.number);
  if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
  return String(a.number).localeCompare(String(b.number), undefined, { numeric: true });
}

function currentManhwaEntry() {
  return MANHWA.library.find(entry => entry.id === MANHWA.reader.seriesId) || null;
}

function adjacentManhwaChapter(direction) {
  const entry = currentManhwaEntry();
  if (!entry) return null;
  const ordered = [...entry.chapters].sort(compareManhwaChaptersAsc);
  const index = ordered.findIndex(chapter => chapter.id === MANHWA.reader.chapterId);
  return index < 0 ? null : ordered[index + direction] || null;
}

function showManhwaReaderToast(message, actionLabel = '', action = null) {
  $('manhwa-reader-toast-message').textContent = message || '';
  const button = $('manhwa-reader-toast-action');
  button.textContent = actionLabel || '';
  toggle(button, !!actionLabel);
  button.onclick = action || null;
  show($('manhwa-reader-toast'));
}

function hideManhwaReaderToast() {
  hide($('manhwa-reader-toast'));
  $('manhwa-reader-toast-action').onclick = null;
}

function manhwaReadingWidth() {
  const value = Number(MANHWA.readerSettings?.readingWidth);
  return MANHWA_READER_WIDTHS.includes(value) ? value : 820;
}

function applyManhwaReaderLayout() {
  const width = manhwaReadingWidth();
  $('manhwa-reader').style.setProperty('--manhwa-reading-width', `${width}px`);
  $('manhwa-reader-width-label').textContent = String(width);
}

function adjustManhwaReadingWidth(direction) {
  const current = manhwaReadingWidth();
  const index = MANHWA_READER_WIDTHS.indexOf(current);
  const next = MANHWA_READER_WIDTHS[Math.max(0, Math.min(MANHWA_READER_WIDTHS.length - 1, index + direction))];
  if (next === current) return;
  MANHWA.readerSettings = { ...(MANHWA.readerSettings || {}), readingWidth: next };
  applyManhwaReaderLayout();
  api.manhwa.saveReaderSettings(MANHWA.readerSettings);
  flashManhwaChrome();
}

function updateManhwaReaderChrome() {
  const { index, pages, mode, scrollFraction } = MANHWA.reader;
  const paged = mode === 'paged';
  toggle($('manhwa-reader-prev'), paged);
  toggle($('manhwa-reader-next'), paged);
  toggle(document.querySelector('.manhwa-reader-width'), !paged);
  $('manhwa-reader-prev').disabled = !paged || index <= 0;
  $('manhwa-reader-next').disabled = !paged || index >= pages.length - 1;
  $('manhwa-reader-page-count').textContent = paged
    ? `${index + 1} / ${pages.length}`
    : `${Math.round((scrollFraction || 0) * 100)}%`;
  $('manhwa-reader-mode-toggle').textContent = paged ? 'PAGED' : 'WEBTOON';
  const fraction = paged ? (pages.length ? (index + 1) / pages.length : 0) : (scrollFraction || 0);
  $('manhwa-reader-progress-bar').style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;

  const previousChapter = adjacentManhwaChapter(-1);
  const nextChapter = adjacentManhwaChapter(1);
  const previousButton = $('manhwa-reader-prev-chapter');
  const nextButton = $('manhwa-reader-next-chapter');
  previousButton.disabled = !previousChapter || MANHWA.reader.busy;
  nextButton.disabled = !nextChapter || MANHWA.reader.busy;
  previousButton.querySelector('span').textContent = previousChapter?.downloaded ? 'Previous chapter' : 'Download previous';
  nextButton.querySelector('span').textContent = nextChapter?.downloaded ? 'Next chapter' : 'Download next';
}

function restoreManhwaWebtoonPosition(host) {
  const reader = MANHWA.reader;
  const wanted = Math.max(0, Math.min(1, Number(reader.scrollFraction) || 0));
  if (!wanted) {
    host.scrollTop = 0;
    reader.restoring = false;
    return;
  }
  reader.restoring = true;
  const apply = () => {
    if (!reader.restoring || reader.chapterId !== host.dataset.rendered) return;
    host.scrollTop = wanted * Math.max(0, host.scrollHeight - host.clientHeight);
  };
  apply();
  const images = [...host.querySelectorAll('img')];
  images.forEach(image => {
    if (!image.complete) image.addEventListener('load', apply, { once: true });
  });
  Promise.all(images.map(image => {
    if (image.complete) return Promise.resolve();
    return new Promise(resolve => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', resolve, { once: true });
    });
  })).then(() => window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    apply();
    reader.restoring = false;
  })));
}

function renderManhwaReaderPage() {
  const reader = MANHWA.reader;
  if (reader.mode === 'paged') {
    show($('manhwa-reader-paged'));
    hide($('manhwa-reader-webtoon'));
    $('manhwa-reader-paged').src = reader.pages[reader.index] || '';
  } else {
    hide($('manhwa-reader-paged'));
    show($('manhwa-reader-webtoon'));
    const host = $('manhwa-reader-webtoon');
    if (host.dataset.rendered !== reader.chapterId) {
      host.innerHTML = '';
      const fragment = document.createDocumentFragment();
      reader.pages.forEach((src, index) => {
        const image = document.createElement('img');
        image.src = src;
        image.alt = `Page ${index + 1}`;
        image.loading = reader.scrollFraction > 0 || index < 3 ? 'eager' : 'lazy';
        fragment.appendChild(image);
      });
      const end = document.createElement('div');
      end.className = 'manhwa-reader-end';
      const next = adjacentManhwaChapter(1);
      end.innerHTML = `<span>END OF CHAPTER</span><strong>${next ? `Continue to chapter ${escHtml(String(next.number ?? ''))}` : 'You have reached the latest chapter.'}</strong>`;
      if (next) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = next.downloaded ? 'Read next chapter →' : 'Download next chapter →';
        button.addEventListener('click', event => {
          event.stopPropagation();
          manhwaReaderChapterStep(1);
        });
        end.appendChild(button);
      }
      fragment.appendChild(end);
      host.appendChild(fragment);
      host.dataset.rendered = reader.chapterId;
      restoreManhwaWebtoonPosition(host);
    }
  }
  applyManhwaReaderLayout();
  updateManhwaReaderChrome();
}

function saveManhwaReaderProgress() {
  const reader = MANHWA.reader;
  if (!reader.seriesId || !reader.chapterId) return;
  const state = MANHWA.readerStateCache.get(reader.seriesId) || { chapters: {} };
  if (!state.chapters) state.chapters = {};
  state.mode = reader.mode;
  state.currentChapterId = reader.chapterId;
  const prior = state.chapters[reader.chapterId] || {};
  const completed = prior.completed || (
    reader.mode === 'paged' ? reader.index >= reader.pages.length - 1 : (reader.scrollFraction || 0) > 0.985
  );
  state.chapters[reader.chapterId] = {
    page: reader.index,
    scrollFraction: reader.scrollFraction || 0,
    completed,
    updatedAt: new Date().toISOString(),
  };
  MANHWA.readerStateCache.set(reader.seriesId, state);
  api.manhwa.saveReaderState({ seriesId: reader.seriesId, state });
}

function queueManhwaReaderSave() {
  clearTimeout(manhwaSaveTimer);
  manhwaSaveTimer = setTimeout(saveManhwaReaderProgress, 400);
}

function manhwaReaderStep(direction) {
  const reader = MANHWA.reader;
  if (reader.mode !== 'paged') return;
  const next = reader.index + direction;
  if (next < 0 || next >= reader.pages.length) {
    const adjacent = adjacentManhwaChapter(direction);
    if (adjacent) {
      showManhwaReaderToast(
        `${direction > 0 ? 'End' : 'Start'} of chapter ${currentManhwaEntry()?.chapters.find(c => c.id === reader.chapterId)?.number ?? ''}.`,
        direction > 0 ? 'Next chapter' : 'Previous chapter',
        () => manhwaReaderChapterStep(direction),
      );
    }
    flashManhwaChrome();
    return;
  }
  reader.index = next;
  renderManhwaReaderPage();
  saveManhwaReaderProgress();
  flashManhwaChrome();
}

async function manhwaReaderChapterStep(direction) {
  const chapter = adjacentManhwaChapter(direction);
  const entry = currentManhwaEntry();
  if (!chapter || !entry || MANHWA.reader.busy) {
    if (!chapter) showManhwaReaderToast(direction > 0 ? 'You are at the latest chapter.' : 'This is the first chapter.');
    return;
  }
  saveManhwaReaderProgress();
  if (!chapter.downloaded) {
    const token = manhwaReaderOpenToken;
    MANHWA.reader.busy = true;
    updateManhwaReaderChrome();
    showManhwaReaderToast(
      `Preparing chapter ${chapter.number ?? ''}…`,
      'Cancel',
      () => api.manhwa.cancelDownload({ seriesId: entry.id, chapterId: chapter.id }),
    );
    const result = await api.manhwa.downloadChapter({ seriesId: entry.id, chapterId: chapter.id });
    MANHWA.reader.busy = false;
    if (result.error) {
      showManhwaReaderToast(result.error, 'Dismiss', hideManhwaReaderToast);
      updateManhwaReaderChrome();
      return;
    }
    const fresh = await api.manhwa.getOne({ seriesId: entry.id });
    const libraryIndex = MANHWA.library.findIndex(item => item.id === entry.id);
    if (fresh && libraryIndex >= 0) MANHWA.library[libraryIndex] = fresh;
    if (token !== manhwaReaderOpenToken || $('manhwa-reader').classList.contains('hidden')) return;
  }
  hideManhwaReaderToast();
  await openManhwaReader(entry.id, chapter.id);
}

async function openManhwaReader(seriesId, chapterId) {
  if (authUser) {
    MANHWA.readerStateCache.delete(seriesId);
  }
  const token = ++manhwaReaderOpenToken;
  const result = await api.manhwa.openChapter({ seriesId, chapterId });
  if (token !== manhwaReaderOpenToken) return;
  if (result.error) {
    showManhwaReaderToast(result.error, 'Dismiss', hideManhwaReaderToast);
    return;
  }
  if (!MANHWA.readerStateCache.has(seriesId)) {
    const state = await api.manhwa.getReaderState({ seriesId });
    MANHWA.readerStateCache.set(seriesId, state || {});
  }
  const state = MANHWA.readerStateCache.get(seriesId) || {};
  const chapterState = state.chapters?.[chapterId] || {};
  if (!MANHWA.readerSettings) MANHWA.readerSettings = (await api.manhwa.getReaderSettings()) || {};
  $('manhwa-reader-webtoon').innerHTML = '';
  $('manhwa-reader-webtoon').dataset.rendered = '';
  MANHWA.reader = {
    seriesId, chapterId,
    pages: result.pages || [],
    index: Math.min(chapterState.page || 0, Math.max(0, (result.pages || []).length - 1)),
    scrollFraction: chapterState.scrollFraction || 0,
    mode: state.mode || MANHWA.readerSettings.mode || 'webtoon',
    restoring: false,
    busy: false,
  };
  $('manhwa-reader-series').textContent = result.seriesTitle || '';
  $('manhwa-reader-chapter').textContent = [
    `CH. ${result.chapterNumber ?? ''}`,
    result.chapterTitle,
  ].filter(Boolean).join(' / ');
  hide($('manhwa-realm'));
  show($('manhwa-reader'));
  hideManhwaReaderToast();
  renderManhwaReaderPage();
  flashManhwaChrome(7000);
}

function closeManhwaReader() {
  manhwaReaderOpenToken += 1;
  saveManhwaReaderProgress();
  clearTimeout(manhwaSaveTimer);
  clearTimeout(manhwaChromeTimer);
  hide($('manhwa-reader'));
  show($('manhwa-realm'));
  hide($('manhwa-reader-shortcuts'));
  hideManhwaReaderToast();
  const lastMode = MANHWA.reader.mode;
  MANHWA.reader = {
    seriesId: null,
    chapterId: null,
    pages: [],
    index: 0,
    scrollFraction: 0,
    mode: lastMode,
    restoring: false,
    busy: false,
  };
  if (MANHWA.detailId) {
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (entry) renderManhwaLedger(entry);
  }
  renderManhwaWall();
}

function renderSourceHubStatus(status = MANHWA.sourceHubStatus) {
  MANHWA.sourceHubStatus = status || {};
  const state = $('source-hub-state');
  if (!state) return;
  if (status?.ready) {
    const count = Number(status.sourceCount) || 0;
    state.textContent = `${count} EXTENSION SOURCE${count === 1 ? '' : 'S'} + 4 DIRECT`;
    state.classList.add('ready');
  } else if (status?.installed) {
    state.textContent = status.phase === 'failed' ? 'ENGINE NEEDS ATTENTION' : 'ENGINE STARTING';
    state.classList.remove('ready');
  } else {
    state.textContent = '4 DIRECT SOURCES';
    state.classList.remove('ready');
  }
}

function setSourceHubError(message = '') {
  $('source-hub-error').textContent = message;
  toggle($('source-hub-error'), !!message);
}

function renderSourceExtensionList() {
  const host = $('source-extension-list');
  const query = MANHWA.sourceFilter.trim();
  const extensions = MANHWA.sourceExtensions.filter(extension => {
    if (!query) return true;
    return matchesSearchRecord([extension.name, extension.pkgName, extension.lang], query);
  });
  const installed = MANHWA.sourceExtensions.filter(extension => extension.isInstalled).length;
  $('source-extension-summary').textContent =
    `${String(installed).padStart(2, '0')} INSTALLED / ${String(MANHWA.sourceExtensions.length).padStart(2, '0')} AVAILABLE`;
  if (!extensions.length) {
    host.innerHTML = '<div class="source-extension-empty">No source extension matches this name.</div>';
    return;
  }
  host.innerHTML = extensions.map(extension => {
    const action = extension.hasUpdate ? 'update' : extension.isInstalled ? 'uninstall' : 'install';
    const actionLabel = extension.hasUpdate ? 'Update' : extension.isInstalled ? 'Remove' : 'Install';
    const warning = extension.contentWarning
      ? `<small>${escHtml(extension.contentWarning)}</small>`
      : '<small>Independent community source</small>';
    return `<article class="source-extension${extension.isInstalled ? ' installed' : ''}" data-package="${escHtml(extension.pkgName)}">
      <div class="source-extension-mark"><span>${escHtml(String(extension.name || '?').slice(0, 1).toUpperCase())}</span></div>
      <div>
        <h4>${escHtml(extension.name || extension.pkgName)}</h4>
        <p>${escHtml(extension.lang || 'all')} · ${escHtml(extension.versionName || 'unversioned')}</p>
        ${warning}
      </div>
      <button type="button" data-source-action="${action}">${actionLabel}</button>
    </article>`;
  }).join('');
  host.querySelectorAll('[data-source-action]').forEach(button => {
    button.addEventListener('click', async () => {
      const row = button.closest('[data-package]');
      const pkgName = row?.dataset.package;
      const action = button.dataset.sourceAction;
      if (!pkgName) return;
      if (action === 'uninstall' && !confirm('Remove this source extension from Sanctum? Your saved titles and downloaded chapters will remain.')) return;
      const original = button.textContent;
      button.disabled = true;
      button.textContent = action === 'uninstall' ? 'Removing…' : action === 'update' ? 'Updating…' : 'Installing…';
      setSourceHubError('');
      const result = await api.sourceHub.updateExtension({ pkgName, action });
      if (result.error) {
        setSourceHubError(result.error);
        button.disabled = false;
        button.textContent = original;
        return;
      }
      await loadSourceExtensions(false);
      await refreshSourceHubStatus();
    });
  });
}

async function refreshSourceHubStatus() {
  const status = await api.sourceHub.status();
  MANHWA.sourceHubStatus = status;
  renderSourceHubStatus(status);
  toggle($('source-hub-setup'), !status.ready);
  toggle($('source-hub-catalogue'), !!status.ready);
  if (status.error && !status.ready) setSourceHubError(status.error);
  return status;
}

async function loadSourceExtensions(refresh = false) {
  $('source-extension-list').innerHTML =
    '<div class="source-extension-empty">Consulting the extension catalogue…</div>';
  const result = await api.sourceHub.listExtensions({ refresh, language: 'en' });
  if (result.error) {
    setSourceHubError(result.error);
    $('source-extension-list').innerHTML = '';
    return;
  }
  MANHWA.sourceExtensions = result.extensions || [];
  renderSourceExtensionList();
}

async function openSourceHub() {
  show($('source-hub-panel'));
  hide($('manhwa-acquire-panel'));
  setSourceHubError('');
  const status = await refreshSourceHubStatus();
  if (status.ready) await loadSourceExtensions(false);
}

// ── The Echo ────────────────────────────────────────────────────────────────
function echoAudiobooks() {
  const query = ECHO.query.trim();
  return (window.SanctumDesign?.sorted('audiobooks', S.books) || S.books)
    .filter(book => SanctumMedia.inferMediaKind(book) === 'audiobook')
    .filter(book => !query || matchesSearchRecord([
      book.title,
      book.author,
      book.narrator,
      book.series,
      ...(book.tags || []),
    ], query))
    .sort((a, b) => query
      ? searchRecordScore([b.title, b.author, b.narrator, b.series], query)
        - searchRecordScore([a.title, a.author, a.narrator, a.series], query)
      : 0);
}

function mediaArtworkUrl(book, slot = 'cover') {
  const value = SanctumMedia.artworkPath(book, slot);
  if (value) return /^(https?:|data:|file:)/i.test(value) ? value : pathToUrl(value);
  if (slot !== 'shelf' && book?.isCatalog) return `https://grimoire-library.s3.us-east-1.amazonaws.com/catalog/${book.id}/cover.jpg`;
  return '';
}

function echoCoverUrl(book, slot = 'cover') {
  return mediaArtworkUrl(book, slot);
}

function echoSeedHash(seed) {
  const text = String(seed || 'sanctum');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function echoNoise(seed, index) {
  let value = (seed + Math.imul((index | 0) + 1, 0x9e3779b1)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

function echoSmoothNoise(seed, index, span) {
  const position = index / span;
  const left = Math.floor(position);
  const amount = position - left;
  const eased = amount * amount * (3 - (2 * amount));
  const a = echoNoise(seed, left);
  const b = echoNoise(seed, left + 1);
  return a + ((b - a) * eased);
}

function echoPhraseEnvelope(seed, index) {
  let cursor = 0;
  for (let phrase = 0; phrase < 64; phrase++) {
    const activeLength = 17 + Math.floor(echoNoise(seed ^ 0xa341316c, phrase * 2) * 35);
    const gapLength = 3 + Math.floor(echoNoise(seed ^ 0xc8013ea4, (phrase * 2) + 1) * 9);
    const activeEnd = cursor + activeLength;
    if (index < activeEnd) {
      const local = index - cursor;
      const attack = Math.min(1, (local + 1) / 4);
      const release = Math.min(1, (activeLength - local) / 6);
      const phraseShape = .38 + (echoSmoothNoise(seed ^ 0xad90777d, index, 8) * .62);
      return Math.max(.08, attack * release * phraseShape);
    }
    if (index < activeEnd + gapLength) {
      return .025 + (echoNoise(seed ^ 0x7e95761e, index) * .035);
    }
    cursor = activeEnd + gapLength;
  }
  return .06;
}

function echoAmplitude(seed, index) {
  const hash = echoSeedHash(seed);
  const envelope = echoPhraseEnvelope(hash, index);
  const grain = Math.pow(echoNoise(hash ^ 0x6d2b79f5, index * 3), .72);
  const cadence = .34 + (Math.abs(Math.sin(
    (index * (.39 + ((hash % 19) * .005))) + ((hash % 311) / 29)
  )) * .66);
  const transient = echoNoise(hash ^ 0xb5297a4d, index * 5) > .925 ? .28 : 0;
  const energy = Math.min(1, envelope * ((grain * .72) + (cadence * .28) + transient));
  return 4 + Math.round(energy * 94);
}

function echoWaveMarkup(seed, count = 96, progress = 0, className = 'echo-signal-bar') {
  const played = Math.round(Math.max(0, Math.min(1, progress)) * count);
  const amplitudeProperty = className === 'echo-wave-bar' ? '--wave-amplitude' : '--signal-amplitude';
  return Array.from({ length: count }, (_, index) =>
    `<i class="${className}${index < played ? ' played' : ''}" style="${amplitudeProperty}:${echoAmplitude(seed, index)}"></i>`
  ).join('');
}

function echoCarouselSlot(index, selectedIndex, total) {
  if (!total) return 0;
  let slot = index - selectedIndex;
  const half = Math.floor(total / 2);
  if (slot > half) slot -= total;
  if (slot < -half) slot += total;
  return slot;
}

function updateEchoSelectionCopy(book) {
  toggle($('echo-selection'), !!book);
  if (!book) {
    $('echo-stage')?.style.removeProperty('--echo-active-cover');
    return;
  }
  const chapter = Math.min(
    book.chapters.length,
    Math.max(1, Number(book.playback?.chapterIndex || 0) + 1),
  );
  $('echo-selection-title').textContent = book.title || 'Untitled voice';
  $('echo-selection-progress').textContent = `CHAPTER ${chapter} / ${book.chapters.length}`;
  $('echo-selection-narrator').textContent =
    `NARRATED BY ${book.narrator || book.author || 'VOICE UNKNOWN'}`;
  const cover = echoCoverUrl(book);
  if (cover) {
    const safeCover = String(cover).replace(/["\\\n\r]/g, character =>
      character === '"' ? '%22' : character === '\\' ? '/' : '');
    $('echo-stage')?.style.setProperty('--echo-active-cover', `url("${safeCover}")`);
  } else {
    $('echo-stage')?.style.removeProperty('--echo-active-cover');
  }
}

function selectEchoVolume(bookId, { focus = false } = {}) {
  const books = echoAudiobooks();
  const selectedIndex = books.findIndex(book => String(book.id) === String(bookId));
  if (selectedIndex < 0) return false;
  const selectedBook = books[selectedIndex];
  ECHO.selectedBookId = String(selectedBook.id);
  updateEchoSelectionCopy(selectedBook);

  $('echo-gallery').querySelectorAll('[data-echo-book]').forEach((card, index) => {
    const slot = echoCarouselSlot(index, selectedIndex, books.length);
    const selected = slot === 0;
    card.dataset.echoSlot = String(slot);
    card.classList.toggle('is-selected', selected);
    card.classList.toggle('is-offstage', Math.abs(slot) > 2);
    card.style.zIndex = String(20 - Math.min(10, Math.abs(slot)));
    card.setAttribute('aria-current', selected ? 'true' : 'false');
    const book = books[index];
    card.setAttribute('aria-label', `${selected ? 'Open' : 'Select'} ${book?.title || 'audiobook'}`);
  });
  if (focus) {
    $('echo-gallery').querySelector(`[data-echo-book="${CSS.escape(String(bookId))}"]`)?.focus();
  }
  return true;
}

function renderEchoCollection() {
  if (window.SanctumDesign?.library('audiobooks')) return;
  if (!$('echo-gallery')) return;
  const all = S.books.filter(book => SanctumMedia.inferMediaKind(book) === 'audiobook');
  const matchedBooks = echoAudiobooks();
  const preferredId = ECHO.selectedBookId || S.currentBook?.id;
  let selectedBook = matchedBooks.find(book => String(book.id) === String(preferredId));
  if (!selectedBook) selectedBook = matchedBooks[Math.floor(matchedBooks.length / 2)] || null;
  if (selectedBook) ECHO.selectedBookId = String(selectedBook.id);
  const books = [...matchedBooks];
  const selectedIndex = selectedBook
    ? books.findIndex(book => String(book.id) === String(selectedBook.id))
    : -1;
  const inProgress = all.filter(book => {
    const progress = bookProgress(book);
    return progress > 0 && progress < 0.995;
  }).length;

  $('echo-volume-count').textContent = String(all.length).padStart(2, '0');
  $('echo-progress-count').textContent = `${String(inProgress).padStart(2, '0')} IN PROGRESS`;
  $('echo-local-search-count').textContent = ECHO.query
    ? `${String(matchedBooks.length).padStart(2, '0')} FOUND`
    : 'ALL VOICES';
  $('echo-collection-signal').innerHTML = echoWaveMarkup(
    all.map(book => book.title).join('|'),
    320,
    all.length ? all.reduce((sum, book) => sum + bookProgress(book), 0) / all.length : 0,
  );
  toggle($('echo-empty'), matchedBooks.length === 0);
  toggle($('echo-gallery'), matchedBooks.length > 0);
  updateEchoSelectionCopy(selectedBook);

  $('echo-gallery').innerHTML = books.map((book, index) => {
    const progress = bookProgress(book);
    const playbackChapter = Math.min(
      book.chapters.length,
      Math.max(1, Number(book.playback?.chapterIndex || 0) + 1),
    );
    const narrator = book.narrator || book.author || 'Voice unknown';
    const isSelected = String(selectedBook?.id) === String(book.id);
    const slot = selectedIndex >= 0 ? echoCarouselSlot(index, selectedIndex, books.length) : index;
    return `<button class="echo-volume${isSelected ? ' is-selected' : ''}${Math.abs(slot) > 2 ? ' is-offstage' : ''}${String(S.currentBook?.id) === String(book.id) ? ' is-current' : ''}" type="button" data-echo-book="${escHtml(String(book.id))}" data-echo-slot="${slot}" aria-current="${isSelected ? 'true' : 'false'}" aria-label="${escHtml(`${isSelected ? 'Open' : 'Select'} ${book.title || 'audiobook'}`)}">
      <span class="echo-volume-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="echo-volume-cover">
        <span class="echo-volume-art"><span class="echo-volume-fallback">${escHtml(initials(book.title))}</span></span>
        <span class="echo-hardback-shell" aria-hidden="true"></span>
      </span>
      <span class="echo-volume-progress"><i style="width:${Math.round(progress * 100)}%"></i></span>
      <span class="echo-volume-meta">
        <strong>${escHtml(book.title || 'Untitled voice')}</strong>
        <small>${escHtml(narrator)} · <b>${playbackChapter} / ${book.chapters.length}</b></small>
      </span>
    </button>`;
  }).join('');

  books.forEach(book => {
    const cover = echoCoverUrl(book, 'gallery');
    if (!cover) return;
    const card = [...$('echo-gallery').querySelectorAll('[data-echo-book]')]
      .find(node => String(node.dataset.echoBook) === String(book.id));
    const coverNode = card?.querySelector('.echo-volume-art');
    if (coverNode) {
      coverNode.style.backgroundImage = `url("${String(cover).replace(/"/g, '%22')}")`;
      coverNode.classList.add('has-cover');
    }
  });
  $('echo-gallery').querySelectorAll('[data-echo-book]').forEach(card => {
    card.addEventListener('click', () => {
      if (card.classList.contains('is-selected')) openEchoBook(card.dataset.echoBook);
      else selectEchoVolume(card.dataset.echoBook);
    });
    card.addEventListener('contextmenu', event => {
      event.stopPropagation();
      if (!card.classList.contains('is-selected')) selectEchoVolume(card.dataset.echoBook);
      showContextMenu(event, card.dataset.echoBook, { echo: true });
    });
  });
}

function renderEchoWaveform(force = false) {
  const book = S.currentBook;
  if (!book || !$('echo-waveform')) return;
  const key = `${book.id}:${S.chapterIndex}`;
  if (force || ECHO.waveformKey !== key) {
    ECHO.waveformKey = key;
    $('echo-waveform').innerHTML = echoWaveMarkup(key, 104, 0, 'echo-wave-bar');
  }
}

function updateEchoProgress(timing) {
  if (!$('echo-player') || $('echo-player').classList.contains('hidden') || !S.currentBook) return;
  const snapshot = timing || getCurrentPlaybackSnapshot('echo-progress') || getNormalizedPlaybackTiming();
  const duration = Math.max(0, Number(snapshot?.chapterDuration) || 0);
  const position = clampProgress(Number(snapshot?.chapterPosition) || 0, duration);
  const ratio = duration > 0 ? position / duration : 0;
  $('echo-current-time').textContent = fmt(position);
  $('echo-remaining-time').textContent = `−${fmt(Math.max(0, duration - position))}`;
  $('echo-waveform').setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  const bars = $('echo-waveform').querySelectorAll('.echo-wave-bar');
  const played = Math.round(ratio * bars.length);
  bars.forEach((bar, index) => bar.classList.toggle('played', index < played));
}

function renderEchoChapterList() {
  const book = S.currentBook;
  if (!book || !$('echo-chapter-list')) return;
  $('echo-chapter-list').innerHTML = book.chapters.map((chapter, index) => {
    const title = cleanChapterTitle(chapter.title, book.title, index);
    return `<button type="button" class="echo-chapter-item${index === S.chapterIndex ? ' active' : ''}" data-echo-chapter="${index}">
      <b>${String(index + 1).padStart(2, '0')}</b>
      <span>${escHtml(title)}</span>
      <small>${chapter.duration ? fmt(chapter.duration) : ''}</small>
    </button>`;
  }).join('');
  $('echo-chapter-list').querySelectorAll('[data-echo-chapter]').forEach(button => {
    button.addEventListener('click', () => {
      playChapter(Number(button.dataset.echoChapter), 0);
      hide($('echo-chapters'));
    });
  });
  $('echo-chapter-list').querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  renderEchoChapterSequence();
}

function renderEchoChapterSequence() {
  const book = S.currentBook;
  const sequence = $('echo-chapter-sequence');
  if (!book || !sequence) return;
  sequence.innerHTML = book.chapters.map((chapter, index) => {
    const title = cleanChapterTitle(chapter.title, book.title, index);
    const active = index === S.chapterIndex;
    return `<button type="button" role="tab" class="${active ? 'active' : ''}" data-echo-sequence-chapter="${index}" aria-selected="${active ? 'true' : 'false'}" title="${escHtml(title)}">
      <b>${String(index + 1).padStart(2, '0')}</b>
      <span>${escHtml(title)}</span>
    </button>`;
  }).join('');
  sequence.querySelectorAll('[data-echo-sequence-chapter]').forEach(button => {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.echoSequenceChapter);
      if (!Number.isInteger(index) || index === S.chapterIndex) return;
      playChapter(index, 0);
    });
  });
  sequence.querySelector('.active')?.scrollIntoView({
    behavior: 'smooth',
    block: 'nearest',
    inline: 'center',
  });
}

function renderEchoMarkerList() {
  if (!$('echo-marker-list')) return;
  if (!S.bookmarks.length) {
    $('echo-marker-list').innerHTML = '<p class="echo-marker-empty">No moments marked yet.</p>';
    return;
  }
  $('echo-marker-list').innerHTML = S.bookmarks.map(marker =>
    `<button type="button" class="echo-marker-item" data-echo-marker="${escHtml(String(marker.id))}">
      <b>${String(Number(marker.chapterIndex || 0) + 1).padStart(2, '0')}</b>
      <span>${escHtml(marker.name || 'Marked moment')}</span>
      <small>${fmt(marker.position || 0)}</small>
    </button>`
  ).join('');
  $('echo-marker-list').querySelectorAll('[data-echo-marker]').forEach(button => {
    button.addEventListener('click', () => {
      const marker = S.bookmarks.find(item => String(item.id) === String(button.dataset.echoMarker));
      if (!marker) return;
      if (Number(marker.chapterIndex) !== S.chapterIndex) playChapter(Number(marker.chapterIndex), Number(marker.position) || 0);
      else seekToTime(Number(marker.position) || 0);
      hide($('echo-markers'));
    });
  });
}

function renderEchoPlayer() {
  const book = S.currentBook;
  if (!book || !$('echo-player')) return;
  const chapter = book.chapters[S.chapterIndex];
  const chapterTitle = chapter
    ? cleanChapterTitle(chapter.title, book.title, S.chapterIndex)
    : `Chapter ${S.chapterIndex + 1}`;
  $('echo-player-book-title').textContent = String(book.title || 'Untitled voice').toUpperCase();
  $('echo-player-chapter-title').textContent = chapterTitle;
  $('echo-narrator').textContent = String(book.narrator || book.author || 'Narrator unknown').toUpperCase();
  $('echo-speed').value = String(S.speed);
  toggle($('echo-split-toggle'), bookHasProcessableAudio(book) && book.chapters.length === 1);
  const cover = echoCoverUrl(book);
  const etherealTheme = document.documentElement.classList.contains('sanctum-theme-ethereal');
  $('echo-player-cover').style.backgroundImage = cover
    ? `${etherealTheme ? '' : 'linear-gradient(180deg, transparent 58%, rgba(5,5,7,.8)), '}url("${String(cover).replace(/"/g, '%22')}")`
    : '';
  $('echo-player-cover').classList.toggle('has-cover', !!cover);
  $('echo-player-cover-fallback').textContent = initials(book.title);
  if (cover) {
    const safeCover = String(cover).replace(/["\\\n\r]/g, character =>
      character === '"' ? '%22' : character === '\\' ? '/' : '');
    $('echo-player').style.setProperty('--echo-player-active-cover', `url("${safeCover}")`);
  } else {
    $('echo-player').style.removeProperty('--echo-player-active-cover');
  }
  renderEchoWaveform();
  renderEchoChapterList();
  renderEchoMarkerList();
  updateEchoProgress();
  updatePlayButton(S.isPlaying);
}

async function openEchoBook(bookId) {
  await openBook(bookId);
  if (!S.currentBook || String(S.currentBook.id) !== String(bookId)) return;
  window.SanctumDesign?.remember('audiobooks', S.currentBook);
  hide($('body'));
  hide($('player-bar'));
  hide($('echo-realm'));
  show($('echo-player'));
  document.body.classList.remove('sanctum-echo');
  document.body.classList.add('sanctum-echo-player');
  ECHO.waveformKey = '';
  renderEchoPlayer();
}

function closeEchoPlayer() {
  savePlayback().catch(error => console.error('[Echo] Save failed:', error));
  const returnHome = document.body.dataset.echoReturn === 'home';
  delete document.body.dataset.echoReturn;
  hide($('echo-player'));
  document.body.classList.remove('sanctum-echo-player');
  if (returnHome) {
    window.SanctumDesign?.navigate('home');
    return;
  }
  document.body.classList.add('sanctum-echo');
  show($('echo-realm'));
  renderEchoCollection();
}

function showEchoPanel(panelId) {
  ['echo-chapters', 'echo-markers', 'echo-sleep'].forEach(id => {
    const panel = $(id);
    if (id === panelId) panel.classList.toggle('hidden');
    else hide(panel);
  });
}

function setupEchoRealm() {
  if (!$('echo-realm') || $('echo-realm').dataset.ready === 'true') return;
  $('echo-realm').dataset.ready = 'true';
  let echoWheelLocked = false;

  $('echo-home').addEventListener('click', () => {
    ECHO.query = '';
    $('echo-local-search-input').value = '';
    hide($('echo-local-search'));
    hide($('echo-realm'));
    document.body.classList.remove('sanctum-echo');
    $('sanctum-gateway').classList.remove('gateway-exit');
    show($('sanctum-gateway'));
    document.querySelector('.realm-tab[data-media="audiobooks"]')
      ?.dispatchEvent(new MouseEvent('mouseenter'));
  });
  $('echo-add-audio').addEventListener('click', async () => {
    await importBook();
    await loadLibrary();
    renderEchoCollection();
  });
  const openSearch = () => {
    show($('echo-local-search'));
    $('echo-local-search-input').focus();
    $('echo-local-search-input').select();
  };
  const closeSearch = () => {
    ECHO.query = '';
    $('echo-local-search-input').value = '';
    hide($('echo-local-search'));
    renderEchoCollection();
  };
  $('echo-search-trigger').addEventListener('click', openSearch);
  $('echo-local-search-clear').addEventListener('click', closeSearch);
  $('echo-local-search-input').addEventListener('input', event => {
    ECHO.query = event.target.value;
    renderEchoCollection();
  });
  $('echo-gallery').addEventListener('wheel', event => {
    if (echoWheelLocked || Math.max(Math.abs(event.deltaY), Math.abs(event.deltaX)) < 8) return;
    event.preventDefault();
    const books = echoAudiobooks();
    if (books.length < 2) return;
    const selectedIndex = Math.max(0, books.findIndex(book => String(book.id) === String(ECHO.selectedBookId)));
    const direction = (event.deltaY || event.deltaX) > 0 ? 1 : -1;
    const nextIndex = (selectedIndex + direction + books.length) % books.length;
    echoWheelLocked = true;
    selectEchoVolume(books[nextIndex].id);
    window.setTimeout(() => { echoWheelLocked = false; }, 360);
  }, { passive: false });
  const stepEchoSelection = direction => {
    const books = echoAudiobooks();
    if (books.length < 2) return;
    const selectedIndex = Math.max(
      0,
      books.findIndex(book => String(book.id) === String(ECHO.selectedBookId)),
    );
    selectEchoVolume(books[(selectedIndex + direction + books.length) % books.length].id, {
      focus: true,
    });
  };
  $('echo-selection-previous').addEventListener('click', () => stepEchoSelection(-1));
  $('echo-selection-next').addEventListener('click', () => stepEchoSelection(1));
  const openEchoSelection = () => {
    if (ECHO.selectedBookId) openEchoBook(ECHO.selectedBookId);
  };
  $('echo-selection-listen').addEventListener('click', openEchoSelection);
  $('echo-selection-open').addEventListener('click', openEchoSelection);

  $('echo-player-back').addEventListener('click', closeEchoPlayer);
  $('echo-chapters-toggle').addEventListener('click', () => showEchoPanel('echo-chapters'));
  $('echo-split-toggle').addEventListener('click', () => {
    const book = S.currentBook;
    if (!book || !bookHasProcessableAudio(book) || book.chapters.length !== 1) return;
    const replacesCloudStructure = !book.cloudSource && Boolean(book.isCatalog || book.catalogId || book.sourceCatalogId || book.s3Prefix || book.uploadedBy);
    openSplitModal(book.id, replacesCloudStructure ? 'catalog-replace' : 'local');
  });

  $('ctx-edit-author').addEventListener('click', () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    $('author-input').value = book.author || '';
    show($('author-modal'));
    $('author-input').focus();
    $('author-input').select();
  });

  async function commitAuthor() {
    const author = $('author-input').value.trim();
    hide($('author-modal'));
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const updated = await api.updateBookMetadata({ bookId: book.id, author });
    if (updated?.error) {
      alert(updated.error);
      return;
    }
    book.author = updated.author;
    if (S.currentBook?.id === book.id) {
      S.currentBook.author = updated.author;
      updateNowPlayingDisplay();
      updatePlayerBarInfo();
    }
    publishLibraryChange();
  }

  $('author-save').addEventListener('click', commitAuthor);
  $('author-cancel').addEventListener('click', () => hide($('author-modal')));
  $('author-modal').addEventListener('click', event => {
    if (event.target === $('author-modal')) hide($('author-modal'));
  });
  $('author-input').addEventListener('keydown', event => {
    if (event.key === 'Enter') commitAuthor();
    if (event.key === 'Escape') hide($('author-modal'));
  });

  $('ctx-edit-description').addEventListener('click', () => {
    hideContextMenu();
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    $('description-input').value = book.description || '';
    show($('description-modal'));
    $('description-input').focus();
  });

  async function commitDescription() {
    const description = $('description-input').value.trim();
    hide($('description-modal'));
    const book = S.books.find(b => b.id === S.ctxBookId);
    if (!book) return;
    const updated = await api.updateBookMetadata({ bookId: book.id, description });
    if (updated?.error) {
      alert(updated.error);
      return;
    }
    book.description = updated.description;
    if (S.currentBook?.id === book.id) S.currentBook.description = updated.description;
    publishLibraryChange();
  }

  $('description-save').addEventListener('click', commitDescription);
  $('description-cancel').addEventListener('click', () => hide($('description-modal')));
  $('description-modal').addEventListener('click', event => {
    if (event.target === $('description-modal')) hide($('description-modal'));
  });
  $('description-input').addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') commitDescription();
    if (event.key === 'Escape') hide($('description-modal'));
  });
  $('echo-markers-toggle').addEventListener('click', () => showEchoPanel('echo-markers'));
  $('echo-sleep-toggle').addEventListener('click', () => showEchoPanel('echo-sleep'));
  $('echo-chapters-close').addEventListener('click', () => hide($('echo-chapters')));
  $('echo-markers-close').addEventListener('click', () => hide($('echo-markers')));
  $('echo-sleep-close').addEventListener('click', () => hide($('echo-sleep')));
  $('echo-marker-add').addEventListener('click', addBookmark);
  $('echo-focus-toggle').addEventListener('click', () => {
    $('echo-player').classList.toggle('echo-focus');
    $('echo-focus-toggle').classList.toggle('active', $('echo-player').classList.contains('echo-focus'));
  });
  $('echo-play').addEventListener('click', togglePlay);
  $('echo-skip-back').addEventListener('click', () => skip(-15));
  $('echo-skip-forward').addEventListener('click', () => skip(30));
  $('echo-prev-chapter').addEventListener('click', prevChapter);
  $('echo-next-chapter').addEventListener('click', nextChapter);
  $('echo-speed').addEventListener('change', event => setSpeed(event.target.value));
  $('echo-sleep').querySelectorAll('[data-echo-sleep]').forEach(button => {
    button.addEventListener('click', () => setSleepTimer(Number(button.dataset.echoSleep)));
  });
  $('echo-sleep-cancel').addEventListener('click', cancelSleepTimer);
  $('echo-waveform').addEventListener('pointerdown', event => {
    const duration = activeChapterDuration();
    const rect = $('echo-waveform').getBoundingClientRect();
    if (!duration || !rect.width) return;
    seekToTime(((event.clientX - rect.left) / rect.width) * duration);
    savePlayback();
  });
  $('echo-waveform').addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    skip(event.key === 'ArrowLeft' ? -10 : 10);
  });
  $('echo-window-minimize').addEventListener('click', () => api.minimize());
  $('echo-window-maximize').addEventListener('click', () => api.maximize());
  $('echo-window-close').addEventListener('click', () => api.close());

  document.addEventListener('keydown', event => {
    if (!$('echo-realm').classList.contains('hidden')
      && (event.ctrlKey || event.metaKey)
      && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      event.stopImmediatePropagation();
      openSearch();
      return;
    }
    if (!$('echo-realm').classList.contains('hidden')
      && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const books = echoAudiobooks();
      if (!books.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const selectedIndex = Math.max(0, books.findIndex(book => String(book.id) === String(ECHO.selectedBookId)));
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      selectEchoVolume(books[(selectedIndex + direction + books.length) % books.length].id);
      return;
    }
    if ($('echo-player').classList.contains('hidden')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = event.key.toLowerCase();
    if (![' ', '[', ']', 's', 'f', 'escape'].includes(key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === ' ') togglePlay();
    else if (key === '[') prevChapter();
    else if (key === ']') nextChapter();
    else if (key === 's') showEchoPanel('echo-sleep');
    else if (key === 'f') $('echo-focus-toggle').click();
    else if (key === 'escape') {
      const openPanel = ['echo-chapters', 'echo-markers', 'echo-sleep']
        .map(id => $(id)).find(panel => !panel.classList.contains('hidden'));
      if (openPanel) hide(openPanel);
      else if ($('echo-player').classList.contains('echo-focus')) $('echo-focus-toggle').click();
      else closeEchoPlayer();
    }
  });
}

async function removeManhwaFromLibrary(seriesId) {
  const entry = MANHWA.library.find(item => item.id === seriesId);
  if (!entry) return false;
  if (!confirm(`Delete “${entry.title}” and all its downloaded chapters from your library?`)) return false;
  const result = await api.manhwa.delete({ seriesId });
  if (result?.error || !result?.success) throw new Error(result?.error || 'Could not delete this series.');
  MANHWA.library = MANHWA.library.filter(item => item.id !== seriesId);
  MANHWA.readerStateCache.delete(seriesId);
  if (MANHWA.detailId === seriesId) {
    hide($('manhwa-detail'));
    MANHWA.detailId = null;
  }
  renderManhwaWall();
  window.SanctumDesign?.refresh();
  return true;
}

function setupManhwaRealm() {
  const home = $('manhwa-home');
  if (!home) return;

  home.addEventListener('click', () => {
    clearManhwaLocalSearch();
    hide($('manhwa-realm'));
    document.body.classList.remove('sanctum-manhwa');
    $('sanctum-gateway').classList.remove('gateway-exit');
    show($('sanctum-gateway'));
    document.querySelector('.realm-tab[data-media="books"]')
      ?.dispatchEvent(new MouseEvent('mouseenter'));
  });

  const wall = $('manhwa-wall');
  let wallTiltQueued = false;
  const queueManhwaWallTilt = () => {
    if (wallTiltQueued) return;
    wallTiltQueued = true;
    window.requestAnimationFrame(() => { wallTiltQueued = false; updateManhwaWallTilt(); });
  };
  wall.addEventListener('scroll', queueManhwaWallTilt, { passive: true });
  window.addEventListener('resize', queueManhwaWallTilt);

  // Most mice only scroll vertically — redirect that into horizontal motion,
  // eased toward a target instead of jumping scrollLeft by the raw wheel
  // delta, so a stack of wheel notches glides instead of stepping.
  let wallScrollTarget = null;
  let wallScrollAnimating = false;
  const settleManhwaWallScroll = () => {
    const current = wall.scrollLeft;
    const diff = wallScrollTarget - current;
    if (Math.abs(diff) < 0.5) {
      wall.scrollLeft = wallScrollTarget;
      updateManhwaWallTilt();
      wallScrollAnimating = false;
      return;
    }
    wall.scrollLeft = current + diff * 0.22;
    updateManhwaWallTilt();
    window.requestAnimationFrame(settleManhwaWallScroll);
  };
  wall.addEventListener('wheel', event => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    const maxScroll = wall.scrollWidth - wall.clientWidth;
    const base = wallScrollTarget == null ? wall.scrollLeft : wallScrollTarget;
    wallScrollTarget = Math.max(0, Math.min(maxScroll, base + event.deltaY));
    if (!wallScrollAnimating) {
      wallScrollAnimating = true;
      window.requestAnimationFrame(settleManhwaWallScroll);
    }
  }, { passive: false });

  const openManhwaLocalSearch = () => {
    show($('manhwa-local-search'));
    $('manhwa-search-trigger').classList.add('search-active');
    requestAnimationFrame(() => {
      $('manhwa-local-search-input').focus();
      $('manhwa-local-search-input').select();
    });
  };
  const clearManhwaLocalSearch = ({ close = true } = {}) => {
    MANHWA.query = '';
    $('manhwa-local-search-input').value = '';
    $('manhwa-search-trigger').classList.remove('search-active');
    if (close) hide($('manhwa-local-search'));
    renderManhwaWall();
  };
  $('manhwa-search-trigger').addEventListener('click', openManhwaLocalSearch);
  $('manhwa-local-search-input').addEventListener('input', event => {
    MANHWA.query = event.target.value.trim();
    $('manhwa-search-trigger').classList.toggle('search-active', !!MANHWA.query);
    renderManhwaWall();
  });
  $('manhwa-local-search-input').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (MANHWA.query) clearManhwaLocalSearch({ close: false });
    else hide($('manhwa-local-search'));
  });
  $('manhwa-local-search-clear').addEventListener('click', () => clearManhwaLocalSearch());
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    if ($('manhwa-realm').classList.contains('hidden') || !$('manhwa-reader').classList.contains('hidden')) return;
    event.preventDefault();
    openManhwaLocalSearch();
  });

  const closeManhwaSearch = () => {
    MANHWA.searchToken += 1;
    hide($('manhwa-search-modal'));
    hide($('manhwa-acquire-panel'));
    hide($('source-hub-panel'));
    MANHWA.selection = null;
    setManhwaSearchError('');
  };
  $('manhwa-acquire').addEventListener('click', () => {
    show($('manhwa-search-modal'));
    setManhwaSearchError('');
    $('manhwa-query').focus({ preventScroll: true });
  });
  $('manhwa-search-close').addEventListener('click', closeManhwaSearch);
  $('manhwa-search-modal').addEventListener('click', event => {
    if (event.target === $('manhwa-search-modal')) closeManhwaSearch();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || $('manhwa-search-modal').classList.contains('hidden')) return;
    event.preventDefault();
    if (!$('source-hub-panel').classList.contains('hidden')) hide($('source-hub-panel'));
    else if (!$('manhwa-acquire-panel').classList.contains('hidden')) hide($('manhwa-acquire-panel'));
    else closeManhwaSearch();
  });
  $('manhwa-acquire-back').addEventListener('click', () => { MANHWA.selectionToken = (MANHWA.selectionToken || 0) + 1; MANHWA.selection = null; hide($('manhwa-acquire-panel')); });

  $('source-hub-open').addEventListener('click', openSourceHub);
  $('source-hub-close').addEventListener('click', () => hide($('source-hub-panel')));
  $('source-extension-filter').addEventListener('input', event => {
    MANHWA.sourceFilter = event.target.value;
    renderSourceExtensionList();
  });
  $('source-extension-refresh').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Refreshing…';
    setSourceHubError('');
    await loadSourceExtensions(true);
    await refreshSourceHubStatus();
    button.disabled = false;
    button.textContent = 'Refresh catalogue';
  });
  $('source-hub-prepare').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    show($('source-hub-progress'));
    setSourceHubError('');
    const result = await api.sourceHub.setup();
    button.disabled = false;
    if (result.error || !result.ready) {
      setSourceHubError(result.error || 'The source engine did not become ready.');
      return;
    }
    renderSourceHubStatus(result);
    toggle($('source-hub-setup'), false);
    toggle($('source-hub-catalogue'), true);
    await loadSourceExtensions(false);
  });
  api.sourceHub.onProgress(progress => {
    const percent = Number.isFinite(Number(progress.progress)) ? Number(progress.progress) : 0;
    $('source-hub-progress-bar').style.width = `${Math.max(0, Math.min(100, percent))}%`;
    $('source-hub-progress-label').textContent = progress.message || 'Preparing source engine…';
    show($('source-hub-progress'));
    if (progress.phase === 'failed') setSourceHubError(progress.message);
    if (progress.phase === 'ready') refreshSourceHubStatus();
  });
  refreshSourceHubStatus().catch(() => {});

  const modeButtons = [...document.querySelectorAll('#manhwa-mode-toggle [data-mode]')];
  modeButtons.forEach(button => {
    button.addEventListener('click', () => {
      MANHWA.searchMode = button.dataset.mode;
      modeButtons.forEach(item => item.classList.toggle('active', item === button));
    });
  });

  const searchNotice = (result, pending) => {
    $('manhwa-search-status').textContent = pending
      ? (result.results?.length ? result.results.length + ' results · Checking more sources…' : 'Searching available sources…')
      : (result.results?.length || 0) + ' results' + (result.cached ? ' · From recent search' : '')
        + (result.warnings?.length ? ' · Some sources are unavailable' : '');
    $('manhwa-results').setAttribute('aria-busy', String(pending));
  };
  api.manhwa.onSearchUpdate(result => {
    if (result.requestId !== MANHWA.activeSearchId) return;
    renderManhwaResults(result.results || [], { pending: !result.done });
    searchNotice(result, !result.done);
  });
  $('manhwa-results').addEventListener('pointerleave', () => {
    const host = $('manhwa-results');
    if (!host.contains(document.activeElement)) host._manhwaOrder?.forEach(button => { if (button.parentElement === host) host.append(button); });
  });
  $('manhwa-query-form').addEventListener('submit', async event => {
    event.preventDefault();
    const query = $('manhwa-query').value.trim();
    if (query.length < 2) { setManhwaSearchError('Enter at least two characters.'); $('manhwa-query').focus(); return; }
    const searchToken = ++MANHWA.searchToken;
    const requestId = 'panels-' + searchToken + '-' + Date.now();
    MANHWA.activeSearchId = requestId;
    MANHWA.selectionToken = (MANHWA.selectionToken || 0) + 1;
    MANHWA.selection = null;
    setManhwaSearchError('');
    hide($('manhwa-acquire-panel'));
    renderManhwaResults([], { pending: true, reset: true });
    searchNotice({}, true);
    try {
      const result = await api.manhwa.search({ query, mode: MANHWA.searchMode, requestId });
      if (searchToken !== MANHWA.searchToken || result.cancelled) return;
      if (result.error) { setManhwaSearchError(result.error); searchNotice({}, false); return; }
      renderManhwaResults(result.results || []);
      searchNotice(result, false);
    } catch (error) {
      if (searchToken !== MANHWA.searchToken) return;
      setManhwaSearchError(error?.message || 'The search failed.'); searchNotice({}, false);
    }
  });

  $('manhwa-bind').addEventListener('click', async () => {
    if (!MANHWA.selection) return;
    const bindBtn = $('manhwa-bind');
    bindBtn.disabled = true;
    bindBtn.firstChild.textContent = 'Adding to the Panels… ';
    const result = await api.manhwa.add({
      sourceId: MANHWA.selection.sourceId, source: MANHWA.selection.source, language: 'en', manga: MANHWA.selection,
    });
    bindBtn.disabled = false;
    bindBtn.firstChild.textContent = 'Add to the Panels ';
    if (result.error) { setManhwaSearchError(result.error); return; }
    const idx = MANHWA.library.findIndex(m => m.id === result.manhwa.id);
    if (idx >= 0) MANHWA.library[idx] = result.manhwa; else MANHWA.library.unshift(result.manhwa);
    closeManhwaSearch();
    renderManhwaWall();
    openManhwaDetail(result.manhwa.id);
  });

  $('manhwa-detail-close').addEventListener('click', () => {
    hide($('manhwa-detail'));
    MANHWA.detailId = null;
  });

  $('manhwa-scanlator-select').addEventListener('change', async event => {
    if (!MANHWA.detailId) return;
    const entry = MANHWA.library.find(item => item.id === MANHWA.detailId);
    if (!entry) return;
    const select = event.currentTarget;
    const original = entry.preferredScanlator;
    select.disabled = true;
    $('manhwa-scanlator-note').textContent = 'Rebinding undownloaded chapters to this translation…';
    const result = await api.manhwa.setScanlator({
      seriesId: entry.id,
      scanlator: select.value,
    });
    select.disabled = false;
    if (result.error) {
      select.value = original || '';
      $('manhwa-scanlator-note').textContent = result.error;
      return;
    }
    const index = MANHWA.library.findIndex(item => item.id === entry.id);
    if (index >= 0) MANHWA.library[index] = result.manhwa;
    renderManhwaLedger(result.manhwa);
    renderManhwaWall();
  });

  $('manhwa-detail-remove').addEventListener('click', async () => {
    if (!MANHWA.detailId) return;
    try { await removeManhwaFromLibrary(MANHWA.detailId); }
    catch (error) { alert(error.message || 'Could not delete this series.'); }
  });

  $('manhwa-detail-inspect').addEventListener('click', async () => {
    if (!MANHWA.detailId) return;
    const label = $('manhwa-detail-inspect-label');
    const original = label.textContent;
    label.textContent = 'Inspecting…';
    const result = await api.manhwa.checkUpdates({ seriesId: MANHWA.detailId });
    if (result.error) {
      label.textContent = original;
      alert(result.error);
      return;
    }
    const idx = MANHWA.library.findIndex(m => m.id === result.manhwa.id);
    if (idx >= 0) MANHWA.library[idx] = result.manhwa;
    label.textContent = result.newChapters ? `${result.newChapters} new chapter(s) found` : 'No new chapters';
    renderManhwaLedger(result.manhwa);
    renderManhwaWall();
    window.setTimeout(() => { label.textContent = original; }, 2500);
  });

  $('manhwa-check-all').addEventListener('click', async () => {
    const btn = $('manhwa-check-all');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.lastChild.textContent = ' Inspecting…';
    const result = await api.manhwa.checkAllUpdates();
    MANHWA.library = await api.manhwa.getLibrary();
    renderManhwaWall();
    if (MANHWA.detailId) {
      const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
      if (entry) renderManhwaLedger(entry); else { hide($('manhwa-detail')); MANHWA.detailId = null; }
    }
    const total = (result.summary || []).reduce((sum, item) => sum + (item.newChapters || 0), 0);
    btn.lastChild.textContent = ` ${total ? `${total} new` : 'Up to date'}`;
    window.setTimeout(() => { btn.lastChild.textContent = ' Inspect all'; btn.disabled = false; }, 2500);
  });

  $('manhwa-detail-ledger').addEventListener('click', async event => {
    const row = event.target.closest('.row');
    if (!row) return;
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (!entry) return;
    const chapter = entry.chapters.find(c => c.id === row.dataset.chapterId);
    if (!chapter) return;
    if (chapter.downloaded) { openManhwaReader(entry.id, chapter.id); return; }
    if (row.classList.contains('downloading')) {
      row.querySelector('.date').textContent = 'Cancelling…';
      await api.manhwa.cancelDownload({ seriesId: entry.id, chapterId: chapter.id });
      return;
    }
    row.classList.add('downloading');
    const dateCell = row.querySelector('.date');
    const originalLabel = dateCell.textContent;
    dateCell.textContent = '0%';
    try {
      const result = await api.manhwa.downloadChapter({ seriesId: entry.id, chapterId: chapter.id });
      if (result.error) {
        dateCell.textContent = originalLabel;
        alert(result.error);
        return;
      }
      const fresh = await api.manhwa.getOne({ seriesId: entry.id });
      if (fresh) {
        const idx = MANHWA.library.findIndex(m => m.id === entry.id);
        if (idx >= 0) MANHWA.library[idx] = fresh;
        renderManhwaLedger(fresh);
        renderManhwaWall();
      }
    } catch (error) {
      dateCell.textContent = originalLabel;
      alert(error?.message || 'The download failed.');
    } finally {
      row.classList.remove('downloading');
    }
  });

  const runManhwaBulkDownload = async (chapterIds, range = {}) => {
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (!entry || !chapterIds.length) return;
    const buttons = [$('manhwa-bulk-download-all'), $('manhwa-bulk-download-range')];
    buttons.forEach(btn => { btn.disabled = true; });
    const allLabel = $('manhwa-bulk-download-all');
    const originalLabel = allLabel.textContent;
    try {
      allLabel.textContent = 'Queuing…';
      const mode = $('manhwa-download-mode')?.value || 'balanced';
      localStorage.setItem('sanctum-manhwa-download-mode', mode);
      const result = await api.manhwa.queueDownloads({ seriesId: entry.id, chapterIds, mode, ...range });
      if (result.error) {
        alert(result.error);
        return;
      }
      if (result.job) MANHWA.downloadJobs.set(result.job.id, result.job);
      renderManhwaDownloadDock();
    } catch (error) {
      alert(error?.message || 'The download could not be queued.');
    } finally {
      allLabel.textContent = originalLabel;
      buttons.forEach(btn => { btn.disabled = false; });
    }
  };

  $('manhwa-bulk-download-all').addEventListener('click', () => {
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (!entry) return;
    const chapterIds = entry.chapters.filter(c => !c.downloaded).map(c => c.id);
    runManhwaBulkDownload(chapterIds);
  });
  $('manhwa-bulk-download-range').addEventListener('click', () => {
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (!entry) return;
    const startText = $('manhwa-bulk-count').value;
    const endText = $('manhwa-bulk-end').value;
    const start = Number(startText), end = endText.trim() ? Number(endText) : Infinity;
    if (!startText.trim() || !Number.isFinite(start) || start < 0 || end < start || endText && !Number.isFinite(end)) {
      $('manhwa-range-status').textContent = 'Enter a valid starting chapter and an end at or after it.';
      $('manhwa-bulk-count').focus(); return;
    }
    const chapterIds = [...entry.chapters].sort(compareManhwaChaptersAsc)
      .filter(chapter => !chapter.downloaded && String(chapter.number ?? '').trim() && Number.isFinite(Number(chapter.number)) && Number(chapter.number) >= start && Number(chapter.number) <= end)
      .map(chapter => chapter.id);
    if (!chapterIds.length) {
      alert(`No undownloaded chapters were found from chapter ${start} onward.`);
      return;
    }
    runManhwaBulkDownload(chapterIds, { startChapter: start, endChapter: endText.trim() ? end : undefined });
  });

  $('manhwa-bulk-download-range').textContent = 'Download range';
  for (const id of ['manhwa-bulk-count', 'manhwa-bulk-end']) $(id).addEventListener('input', updateManhwaRangePreview);
  const savedDownloadMode = localStorage.getItem('sanctum-manhwa-download-mode');
  if (['gentle', 'balanced', 'fast'].includes(savedDownloadMode)) {
    $('manhwa-download-mode').value = savedDownloadMode;
  }
  $('manhwa-download-mode').addEventListener('change', event => {
    localStorage.setItem('sanctum-manhwa-download-mode', event.target.value);
  });

  const clearManhwaDownloads = async readOnly => {
    const entry = MANHWA.library.find(m => m.id === MANHWA.detailId);
    if (!entry) return;
    const count = entry.chapters.filter(chapter => chapter.downloaded).length;
    if (!count) {
      alert('This title has no downloaded chapters to clear.');
      return;
    }
    const scope = readOnly ? 'completed downloaded chapters' : 'downloaded chapters';
    if (!confirm(`Delete ${scope} from this device and cloud storage?\n\nThe title, chapter list, reading progress, and update checkpoint will be kept.`)) return;
    const buttons = [$('manhwa-clear-read'), $('manhwa-clear-all')];
    buttons.forEach(button => { button.disabled = true; });
    try {
      const result = await api.manhwa.removeDownloadedChapters({ seriesId: entry.id, readOnly });
      if (result.error) {
        alert(result.error);
        return;
      }
      const fresh = await api.manhwa.getOne({ seriesId: entry.id });
      if (fresh) {
        const index = MANHWA.library.findIndex(item => item.id === entry.id);
        if (index >= 0) MANHWA.library[index] = fresh;
        renderManhwaLedger(fresh);
        renderManhwaWall();
      }
      alert(result.removed
        ? `${result.removed} chapter${result.removed === 1 ? '' : 's'} cleared. Your progress was preserved.`
        : readOnly ? 'There are no completed downloaded chapters to clear.' : 'There are no downloaded chapters to clear.');
    } catch (error) {
      alert(error?.message || 'The chapter cleanup failed.');
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  };

  $('manhwa-clear-read').addEventListener('click', () => clearManhwaDownloads(true));
  $('manhwa-clear-all').addEventListener('click', () => clearManhwaDownloads(false));

  api.manhwa.onProgress(async data => {
    if (data?.kind === 'bulk-job' && data.job?.id) {
      const previous = MANHWA.downloadJobs.get(data.job.id);
      if (data.job.removed) MANHWA.downloadJobs.delete(data.job.id);
      else MANHWA.downloadJobs.set(data.job.id, { ...(previous || {}), ...data.job });
      renderManhwaDownloadDock();
      if (data.job.status === 'complete' && previous?.status !== 'complete') {
        MANHWA.library = await api.manhwa.getLibrary();
        renderManhwaWall();
        if (MANHWA.detailId) {
          const entry = MANHWA.library.find(item => item.id === MANHWA.detailId);
          if (entry) renderManhwaLedger(entry);
        }
      }
      return;
    }
    if (!data?.chapterId) return;
    const row = document.querySelector(`#manhwa-detail-ledger .row[data-chapter-id="${CSS.escape(data.chapterId)}"]`);
    if (row) {
      const dateCell = row.querySelector('.date');
      if (dateCell) dateCell.textContent = `${Math.round(data.progress || 0)}%`;
    }
    if (
      !$('manhwa-reader').classList.contains('hidden')
      && MANHWA.reader.busy
      && data.seriesId === MANHWA.reader.seriesId
    ) {
      showManhwaReaderToast(
        `${data.message || 'Preparing chapter…'} ${Math.round(data.progress || 0)}%`,
        'Cancel',
        () => api.manhwa.cancelDownload({ seriesId: data.seriesId, chapterId: data.chapterId }),
      );
    }
  });

  $('manhwa-reader-page').addEventListener('click', event => {
    if (MANHWA.reader.mode === 'paged') {
      const rect = event.currentTarget.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / rect.width;
      if (ratio < 0.3) { manhwaReaderStep(-1); return; }
      if (ratio > 0.7) { manhwaReaderStep(1); return; }
    }
    toggleManhwaChrome();
  });
  $('manhwa-reader-page').addEventListener('wheel', event => {
    if (MANHWA.reader.mode !== 'paged' || event.ctrlKey) return;
    event.preventDefault();
    const now = Date.now();
    if (now - manhwaPagedWheelAt < 260 || Math.abs(event.deltaY) < 8) return;
    manhwaPagedWheelAt = now;
    manhwaReaderStep(event.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  let readerSwipeStart = null;
  $('manhwa-reader-page').addEventListener('pointerdown', event => {
    if (MANHWA.reader.mode !== 'paged' || !['touch', 'pen'].includes(event.pointerType)) return;
    readerSwipeStart = { x: event.clientX, y: event.clientY };
  });
  $('manhwa-reader-page').addEventListener('pointerup', event => {
    if (!readerSwipeStart || MANHWA.reader.mode !== 'paged') return;
    const dx = event.clientX - readerSwipeStart.x;
    const dy = event.clientY - readerSwipeStart.y;
    readerSwipeStart = null;
    if (Math.abs(dx) < 55 || Math.abs(dx) <= Math.abs(dy)) return;
    manhwaReaderStep(dx < 0 ? 1 : -1);
  });
  $('manhwa-reader-webtoon').addEventListener('scroll', () => {
    const host = $('manhwa-reader-webtoon');
    const max = host.scrollHeight - host.clientHeight;
    if (MANHWA.reader.restoring) {
      updateManhwaReaderChrome();
      return;
    }
    MANHWA.reader.scrollFraction = max > 0 ? host.scrollTop / max : 0;
    updateManhwaReaderChrome();
    queueManhwaReaderSave();
  }, { passive: true });
  $('manhwa-reader-webtoon').addEventListener('wheel', event => {
    MANHWA.reader.restoring = false;
    if (!event.ctrlKey) return;
    event.preventDefault();
    adjustManhwaReadingWidth(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  $('manhwa-reader-webtoon').addEventListener('pointerdown', () => { MANHWA.reader.restoring = false; });
  $('manhwa-reader-prev').addEventListener('click', event => { event.stopPropagation(); manhwaReaderStep(-1); });
  $('manhwa-reader-next').addEventListener('click', event => { event.stopPropagation(); manhwaReaderStep(1); });
  $('manhwa-reader-prev-chapter').addEventListener('click', event => { event.stopPropagation(); manhwaReaderChapterStep(-1); });
  $('manhwa-reader-next-chapter').addEventListener('click', event => { event.stopPropagation(); manhwaReaderChapterStep(1); });
  $('manhwa-reader-close').addEventListener('click', event => { event.stopPropagation(); closeManhwaReader(); });
  $('manhwa-reader-window-minimize').addEventListener('click', event => { event.stopPropagation(); api.minimize(); });
  $('manhwa-reader-window-maximize').addEventListener('click', event => { event.stopPropagation(); api.maximize(); });
  $('manhwa-reader-window-close').addEventListener('click', event => { event.stopPropagation(); api.close(); });
  $('manhwa-reader-width-down').addEventListener('click', event => { event.stopPropagation(); adjustManhwaReadingWidth(-1); });
  $('manhwa-reader-width-up').addEventListener('click', event => { event.stopPropagation(); adjustManhwaReadingWidth(1); });
  $('manhwa-reader-help').addEventListener('click', event => {
    event.stopPropagation();
    const shortcuts = $('manhwa-reader-shortcuts');
    const opening = shortcuts.classList.contains('hidden');
    toggle(shortcuts, opening);
    if (opening) {
      clearTimeout(manhwaChromeTimer);
      $('manhwa-reader-chrome').classList.add('visible');
    } else {
      flashManhwaChrome();
    }
  });
  $('manhwa-reader-mode-toggle').addEventListener('click', event => {
    event.stopPropagation();
    if (MANHWA.reader.mode === 'webtoon') {
      MANHWA.reader.index = Math.max(0, Math.min(
        MANHWA.reader.pages.length - 1,
        Math.round((MANHWA.reader.scrollFraction || 0) * Math.max(0, MANHWA.reader.pages.length - 1)),
      ));
    } else {
      MANHWA.reader.scrollFraction = MANHWA.reader.pages.length
        ? (MANHWA.reader.index + 0.5) / MANHWA.reader.pages.length
        : 0;
    }
    MANHWA.reader.mode = MANHWA.reader.mode === 'webtoon' ? 'paged' : 'webtoon';
    if (MANHWA.reader.mode === 'webtoon') {
      $('manhwa-reader-webtoon').dataset.rendered = '';
    }
    MANHWA.readerSettings = { ...(MANHWA.readerSettings || {}), mode: MANHWA.reader.mode };
    api.manhwa.saveReaderSettings(MANHWA.readerSettings);
    renderManhwaReaderPage();
    saveManhwaReaderProgress();
    flashManhwaChrome();
  });
  document.addEventListener('keydown', event => {
    if ($('manhwa-reader').classList.contains('hidden')) return;
    const key = event.key.toLowerCase();
    const webtoon = MANHWA.reader.mode === 'webtoon';
    const host = $('manhwa-reader-webtoon');
    if (event.key === 'Escape') {
      if (!$('manhwa-reader-shortcuts').classList.contains('hidden')) hide($('manhwa-reader-shortcuts'));
      else closeManhwaReader();
      event.preventDefault();
    } else if (event.key === 'ArrowLeft') {
      webtoon ? manhwaReaderChapterStep(-1) : manhwaReaderStep(-1);
      event.preventDefault();
    } else if (event.key === 'ArrowRight') {
      webtoon ? manhwaReaderChapterStep(1) : manhwaReaderStep(1);
      event.preventDefault();
    } else if (key === '[') {
      manhwaReaderChapterStep(-1);
      event.preventDefault();
    } else if (key === ']') {
      manhwaReaderChapterStep(1);
      event.preventDefault();
    } else if (webtoon && [' ', 'arrowdown', 'pagedown'].includes(key)) {
      MANHWA.reader.restoring = false;
      host.scrollBy({ top: host.clientHeight * 0.82, behavior: 'smooth' });
      event.preventDefault();
    } else if (webtoon && ['arrowup', 'pageup'].includes(key)) {
      MANHWA.reader.restoring = false;
      host.scrollBy({ top: -host.clientHeight * 0.82, behavior: 'smooth' });
      event.preventDefault();
    } else if (webtoon && key === 'home') {
      MANHWA.reader.restoring = false;
      host.scrollTo({ top: 0, behavior: 'smooth' });
      event.preventDefault();
    } else if (webtoon && key === 'end') {
      MANHWA.reader.restoring = false;
      host.scrollTo({ top: host.scrollHeight, behavior: 'smooth' });
      event.preventDefault();
    } else if (key === 'm') {
      $('manhwa-reader-mode-toggle').click();
      event.preventDefault();
    } else if (key === 'f') {
      api.maximize();
      event.preventDefault();
    } else if (key === 'h') {
      flashManhwaChrome(7000);
      event.preventDefault();
    }
  });
  window.addEventListener('blur', saveManhwaReaderProgress);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveManhwaReaderProgress();
  });
}

function archiveBookCover(book, slot = 'cover') {
  return mediaArtworkUrl(book, slot);
}

function archiveChapterProgress(position, chapterCount) {
  const total = Math.max(0, Number(chapterCount) || 0);
  if (!total) return 'CHAPTERS BEING INDEXED';
  const hasPosition = position && (
    position.cfi
    || position.sectionIndex != null
    || Number(position.percentage) > 0
    || Number(position.progress) > 0
  );
  if (!hasPosition) return `${total} CHAPTER${total === 1 ? '' : 'S'}`;
  let current = Number(position.sectionIndex);
  if (Number.isFinite(current)) {
    current += 1;
  } else {
    const percentage = Math.max(0, Math.min(1, Number(position.percentage ?? position.progress) || 0));
    current = Math.floor(percentage * total) + 1;
  }
  current = Math.max(1, Math.min(total, current));
  return `${current} / ${total} CHAPTERS`;
}

async function hydrateArchiveTooltip(spine, book) {
  const tooltip = spine.querySelector('.archive-spine-tooltip');
  if (!tooltip || spine.dataset.tooltipReady === 'true') return;
  let metadata = ARCHIVE_EPUB_META.get(String(book.id));
  if (!metadata) {
    const [summary, position] = await Promise.all([
      api.epub.getSummary({ bookId: book.id }),
      api.epub.getReadingPos({ bookId: book.id }),
    ]);
    metadata = {
      chapterCount: Number(summary?.chapterCount) || Number(book.chapterCount) || 0,
      position: position || {},
    };
    ARCHIVE_EPUB_META.set(String(book.id), metadata);
    if (metadata.chapterCount) book.chapterCount = metadata.chapterCount;
  }
  if (!spine.isConnected) return;
  tooltip.querySelector('small').textContent = archiveChapterProgress(metadata.position, metadata.chapterCount);
  spine.dataset.tooltipReady = 'true';
}

function renderArchiveRealm(query = '', filter = 'all') {
  if (window.SanctumDesign?.library('books')) return;
  const books = (window.SanctumDesign?.sorted('books', S.books) || S.books)
    .filter(book => SanctumMedia.inferMediaKind(book) === 'book')
    .filter(book => !query || matchesSearchRecord([
      book.title,
      book.author,
      book.series,
      ...(book.tags || []),
    ], query))
    .filter(book => {
      const progress = bookProgress(book);
      if (filter === 'reading') return progress > 0 && progress < 1;
      if (filter === 'finished') return progress >= 1;
      return true;
    })
    .sort((a, b) => query
      ? searchRecordScore([b.title, b.author, b.series], query)
        - searchRecordScore([a.title, a.author, a.series], query)
      : 0);
  const shelves = $('archive-shelves');
  const inProgress = books.filter(book => {
    const progress = bookProgress(book);
    return progress > 0 && progress < 1;
  }).length;
  $('archive-volume-count').textContent = String(books.length).padStart(2, '0');
  $('archive-progress-count').textContent = `${String(inProgress).padStart(2, '0')} IN PROGRESS`;
  if ($('archive-local-search-count')) {
    $('archive-local-search-count').textContent = query
      ? `${String(books.length).padStart(2, '0')} FOUND`
      : 'ALL VOLUMES';
  }
  const archiveEmpty = $('archive-empty');
  archiveEmpty.querySelector('h2').textContent = query ? 'No matching worlds.' : 'The shelves are waiting.';
  archiveEmpty.querySelector('p').textContent = query
    ? `Nothing in the Archive answers “${query}”.`
    : 'Bring the first world into your archive.';
  toggle(archiveEmpty, books.length === 0);
  toggle(shelves, books.length > 0);

  const shelfGroups = [];
  const booksPerShelf = 10;
  for (let index = 0; index < books.length; index += booksPerShelf) {
    shelfGroups.push(books.slice(index, index + booksPerShelf));
  }
  const shelfCount = Math.max(1, shelfGroups.length);
  shelves.dataset.shelfCount = String(shelfCount);
  shelves.classList.toggle('archive-shelves-single', shelfCount === 1);
  shelves.classList.toggle('archive-shelves-double', shelfCount === 2);
  shelves.style.setProperty('--archive-shelf-height', (
    shelfCount === 1 ? 'min(62vh, 560px)'
      : shelfCount === 2 ? 'min(37vh, 340px)'
        : 'min(29vh, 285px)'
  ));
  shelves.style.setProperty('--archive-spine-width', shelfCount === 1 ? '68px' : shelfCount === 2 ? '58px' : '50px');
  shelves.style.setProperty('--archive-spine-height', shelfCount === 1 ? '310px' : shelfCount === 2 ? '264px' : '228px');
  shelves.innerHTML = shelfGroups.map((group, shelfIndex) => `
    <div class="archive-shelf${group.length <= 6 ? ' archive-shelf-sparse' : ''}" data-shelf="${shelfIndex + 1}"
      style="--shelf-book-count:${group.length}">
      <span class="archive-vault-index" data-ethereal-label="CURRENT ${String(shelfIndex + 1).padStart(2, '0')} / WRITTEN WORLDS">VAULT ${String(shelfIndex + 1).padStart(2, '0')} / WRITTEN WORLDS</span>
      <span class="archive-vault-keystone" aria-hidden="true"><i></i></span>
      <img class="archive-alcove-sigil" src="../assets/sanctum-mark.png" alt="" aria-hidden="true">
      <div class="archive-spines">
        ${group.map((book, index) => {
          const cover = archiveBookCover(book, 'shelf');
          const progress = Math.round(bookProgress(book) * 100);
          return `<button class="archive-spine" type="button" data-book-id="${escHtml(book.id)}"
            aria-label="${escHtml(book.title || 'Untitled').replace(/"/g, '&quot;')}"
            style="--spine-shift:0px">
            ${cover ? `<span class="archive-spine-cover" style="background-image:url('${cover}')"></span>` : ''}
            ${cover ? '' : '<span class="archive-spine-fallback"></span>'}
            <span class="archive-readable-spine">${escHtml(book.title || 'Untitled')}</span>
            <span class="archive-spine-tooltip">
              <strong>${escHtml(book.title || 'Untitled')}</strong>
              <small>${archiveChapterProgress(null, book.chapterCount)}</small>
            </span>
            <i style="height:${progress}%"></i>
          </button>`;
        }).join('')}
      </div>
      <div class="archive-shelf-edge">
        <span data-ethereal-label="HORIZON ${String(shelfIndex + 1).padStart(2, '0')}">RELIQUARY ${String(shelfIndex + 1).padStart(2, '0')}</span>
        <b aria-hidden="true">SANCTUM / PRIVATE ARCHIVE / MMXXVI</b>
      </div>
    </div>
  `).join('');

  shelves.querySelectorAll('.archive-spine').forEach(spine => {
    let hoverTimer = null;
    spine.addEventListener('mouseenter', () => {
      const book = books.find(item => String(item.id) === spine.dataset.bookId);
      if (!book) return;
      hoverTimer = window.setTimeout(() => hydrateArchiveTooltip(spine, book), 1800);
    });
    spine.addEventListener('mouseleave', () => {
      window.clearTimeout(hoverTimer);
      hoverTimer = null;
    });
    spine.addEventListener('contextmenu', event => {
      window.clearTimeout(hoverTimer);
      showContextMenu(event, spine.dataset.bookId, { archive: true });
    });
    spine.addEventListener('click', () => {
      const selectedBook = books.find(item => String(item.id) === spine.dataset.bookId);
      if (window.SanctumDesign && selectedBook) { window.SanctumDesign.showDetails('books', selectedBook); return; }
      const wasSelected = spine.classList.contains('selected');
      shelves.querySelectorAll('.archive-spine').forEach(item => item.classList.toggle('selected', item === spine));
      if (wasSelected) {
        const book = books.find(item => String(item.id) === spine.dataset.bookId);
        if (book) openSanctumReader(book);
      }
    });
  });
}

function publicationBytes(payload) {
  const raw = payload?.data;
  if (!raw) return null;
  if (raw instanceof ArrayBuffer) return raw;
  if (ArrayBuffer.isView(raw)) return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  if (raw.type === 'Buffer' && Array.isArray(raw.data)) return Uint8Array.from(raw.data).buffer;
  if (Array.isArray(raw)) return Uint8Array.from(raw).buffer;
  return null;
}

function sanctumReaderTheme() {
  const themes = {
    paper: { body: { color: '#211b15', background: '#f4efe4' }, a: { color: '#8b1c20' } },
    sepia: { body: { color: '#38291c', background: '#dfcfad' }, a: { color: '#7c2424' } },
    night: { body: { color: '#d8d0c3', background: '#11100e' }, a: { color: '#c35454' } },
    slate: { body: { color: '#d9e1e4', background: '#253039' }, a: { color: '#e5a68d' } },
    forest: { body: { color: '#dedac8', background: '#1c2922' }, a: { color: '#d87880' } },
    ivory: { body: { color: '#29231d', background: '#fffaf0' }, a: { color: '#8f2730' } },
  };
  return themes[SANCTUM_READER.settings.theme] || themes.paper;
}

function applySanctumReaderSettings({ redisplay = false } = {}) {
  const rendition = SANCTUM_READER.rendition;
  const settings = SANCTUM_READER.settings;
  document.body.dataset.readingTheme = settings.theme;
  $('reading-view').dataset.width = settings.width || 'comfortable';
  if ($('design-reading-progress')) $('design-reading-progress').classList.toggle('hidden', settings.showProgress === false);
  if (!rendition) return;
  rendition.themes.default({
    ...sanctumReaderTheme(),
    body: {
      ...sanctumReaderTheme().body,
      'font-family': `${settings.fontFamily} !important`,
      'font-size': `${settings.fontSize}% !important`,
      'line-height': `${settings.lineHeight} !important`,
      padding: '0 3.5% !important',
    },
    img: {
      display: 'block !important',
      width: 'auto !important',
      height: 'auto !important',
      'max-width': '100% !important',
      'max-height': '92vh !important',
      margin: '0 auto !important',
      'object-fit': 'contain',
      'image-rendering': 'auto',
    },
  });
  if (redisplay) rendition.display(SANCTUM_READER.rendition.currentLocation()?.start?.cfi);
}

function queueSanctumReaderSettingsSave() {
  clearTimeout(SANCTUM_READER.saveTimer);
  SANCTUM_READER.saveTimer = setTimeout(() => {
    const settings = { ...SANCTUM_READER.settings };
    // A novel's continuous mode must not change the preferred mode for books.
    if (SANCTUM_READER.isNovel) settings.flow = SANCTUM_READER.bookFlow;
    api.epub.saveReaderSettings({ ...EPUB.settings, sanctum: settings });
  }, 180);
}

function adjustSanctumFontSize(direction) {
  const nextSize = Math.max(75, Math.min(400, SANCTUM_READER.settings.fontSize + direction * 5));
  if (nextSize === SANCTUM_READER.settings.fontSize) return;
  SANCTUM_READER.settings.fontSize = nextSize;
  syncSanctumSettingsUi();
  applySanctumReaderSettings();
  queueSanctumReaderSettingsSave();
}

function updateSanctumReaderLocation(location) {
  if (!location?.start) return;
  const book = SANCTUM_READER.book;
  const percentage = Number.isFinite(location.start.percentage)
    ? location.start.percentage
    : (SANCTUM_READER.volume?.locations?.percentageFromCfi(location.start.cfi) || 0);
  const safePercentage = Math.max(0, Math.min(1, percentage || 0));
  window.SanctumDesign?.readerProgress(book, { cfi: location.start.cfi, percentage: safePercentage, updatedAt: new Date().toISOString() });
  const tocItem = SANCTUM_READER.volume?.navigation?.get(location.start.href);
  if (tocItem?.label) $('reading-chapter-title').textContent = tocItem.label.trim();
  updateSanctumChapterNavigation(location);
  if (SANCTUM_READER.restoring) return;
  if (!SANCTUM_READER.navigatingHistory) {
    const current = SANCTUM_READER.history[SANCTUM_READER.historyIndex];
    if (!current || current.cfi !== location.start.cfi) {
      SANCTUM_READER.history = SANCTUM_READER.history.slice(0, SANCTUM_READER.historyIndex + 1);
      SANCTUM_READER.history.push({ cfi: location.start.cfi, label: $('reading-chapter-title').textContent });
      SANCTUM_READER.historyIndex = SANCTUM_READER.history.length - 1;
      if (SANCTUM_READER.history.length > 80) {
        SANCTUM_READER.history.shift();
        SANCTUM_READER.historyIndex -= 1;
      }
      updateSanctumHistoryButtons();
    }
  }
  clearTimeout(SANCTUM_READER.positionTimer);
  SANCTUM_READER.positionTimer = setTimeout(() => {
    api.epub.saveReadingPos({
      bookId: book.id,
      position: { cfi: location.start.cfi, percentage: safePercentage, mode: 'sanctum-rendition' },
    });
  }, 350);
}

function sanctumChapterLabel(section) {
  return SANCTUM_READER.chapterTitles.get(section?.href)
    || SANCTUM_READER.volume?.navigation?.get(section?.href)?.label?.trim()
    || section?.idref?.replace(/[-_]+/g, ' ') || 'Untitled chapter';
}

function updateSanctumChapterNavigation(location = SANCTUM_READER.rendition?.currentLocation()) {
  const reader = SANCTUM_READER;
  const index = reader.chapters.findIndex(section => section.index === location?.start?.index);
  reader.chapterIndex = index;
  const previous = reader.chapters[index - 1];
  const next = index >= 0 ? reader.chapters[index + 1] : null;
  $('reading-prev-chapter').disabled = !previous || reader.chapterNavigation;
  $('reading-next-chapter').disabled = !next || reader.chapterNavigation;
  $('reading-prev-chapter-title').textContent = previous ? sanctumChapterLabel(previous) : 'Beginning of book';
  $('reading-next-chapter-title').textContent = next ? sanctumChapterLabel(next) : 'End of book';
  $('reading-prev-chapter').title = previous ? `Previous chapter: ${sanctumChapterLabel(previous)}` : 'Beginning of book';
  $('reading-next-chapter').title = next ? `Next chapter: ${sanctumChapterLabel(next)}` : 'End of book';
  $('reading-chapter-count').textContent = index >= 0 ? `Chapter ${index + 1} of ${reader.chapters.length}` : 'Opening book';
  const continuous = reader.settings.flow === 'scrolled-doc';
  $('reading-mode-toggle').textContent = continuous ? 'Keep scrolling · chapters continue automatically' : 'Page reading · switch to continuous';
  $('reading-mode-toggle').setAttribute('aria-label', continuous ? 'Continuous reading. Switch to pages' : 'Page reading. Switch to continuous');
  $('reading-prev').disabled = Boolean(location?.atStart);
  $('reading-next').disabled = Boolean(location?.atEnd);
  if (index >= 0) {
    const label = sanctumChapterLabel(reader.chapters[index]);
    $('reading-chapter-title').textContent = label;
    $('reading-chapter-title').title = label;
  }
  $('reading-toc-list').querySelectorAll('[data-href]').forEach(button => {
    const current = button.dataset.href.split('#')[0] === location?.start?.href?.split('#')[0];
    if (current) button.setAttribute('aria-current', 'location');
    else button.removeAttribute('aria-current');
  });
}

async function navigateSanctumChapter(direction) {
  const reader = SANCTUM_READER;
  if (reader.chapterNavigation || !reader.rendition) return;
  const section = reader.chapters[reader.chapterIndex + direction];
  if (!section) return;
  const rendition = reader.rendition;
  reader.chapterNavigation = true;
  updateSanctumChapterNavigation();
  try {
    rememberSanctumLocation();
    await rendition.display(section.href);
  } catch (error) {
    console.error('Chapter navigation failed:', error);
  } finally {
    if (reader.rendition === rendition) {
      reader.chapterNavigation = false;
      updateSanctumChapterNavigation();
    }
  }
}

async function setSanctumReadingFlow(flow) {
  const reader = SANCTUM_READER;
  const cfi = reader.rendition?.currentLocation()?.start?.cfi;
  reader.settings.flow = flow;
  if (reader.isNovel) {
    reader.readerState.readingFlow = flow;
    saveSanctumReaderState();
  }
  syncSanctumSettingsUi();
  await mountSanctumRendition(cfi);
  queueSanctumReaderSettingsSave();
}

async function openSanctumReader(book) {
  const token = ++SANCTUM_READER.openToken;
  SANCTUM_READER.book = book;
  SANCTUM_READER.chapters = [];
  SANCTUM_READER.chapterTitles = new Map();
  SANCTUM_READER.chapterIndex = -1;
  SANCTUM_READER.chapterNavigation = false;
  SANCTUM_READER.isNovel = /[\\/]novel-crawler[\\/]/i.test(book.importSourcePath || '') || book.isNovel === true;
  hide($('archive-realm'));
  show($('reading-chamber'));
  document.body.classList.add('sanctum-reading');
  $('reading-book-title').textContent = (book.title || 'Untitled volume').toUpperCase();
  $('reading-chapter-title').textContent = 'Preparing the chamber…';
  $('reading-book-title').title = book.title || 'Untitled volume';
  updateSanctumChapterNavigation(null);
  show($('reading-loading'));
  try {
    const [publication, position, savedSettings, readerState] = await Promise.all([
      api.epub.getPublication({ bookId: book.id, epubKey: book.epubKey || null }),
      api.epub.getReadingPos({ bookId: book.id }),
      api.epub.getReaderSettings(),
      api.epub.getReaderState({ bookId: book.id }),
    ]);
    if (token !== SANCTUM_READER.openToken) return;
    if (publication?.error) throw new Error(publication.error);
    const bytes = publicationBytes(publication);
    if (!bytes) throw new Error('The EPUB arrived without readable contents.');
    SANCTUM_READER.settings = {
      ...SANCTUM_READER_DEFAULTS,
      ...(savedSettings?.sanctum || {}),
    };
    SANCTUM_READER.readerState = readerState || {};
    SANCTUM_READER.bookFlow = SANCTUM_READER.settings.flow;
    if (SANCTUM_READER.isNovel) {
      SANCTUM_READER.settings.flow = readerState?.readingFlow === 'paginated' ? 'paginated' : 'scrolled-doc';
    }
    SANCTUM_READER.bookmarks = Array.isArray(readerState?.bookmarks) ? readerState.bookmarks : [];
    SANCTUM_READER.history = [];
    SANCTUM_READER.historyIndex = -1;
    SANCTUM_READER.volume?.destroy?.();
    SANCTUM_READER.rendition = null;
    SANCTUM_READER.volume = ePub(bytes);
    await SANCTUM_READER.volume.ready;
    if (token !== SANCTUM_READER.openToken) return;
    SANCTUM_READER.chapters = SANCTUM_READER.volume.spine.spineItems.filter(section => section.linear !== false && section.linear !== 'no');
    renderSanctumToc(SANCTUM_READER.volume.navigation?.toc || []);
    renderSanctumBookmarks();
    hide($('reading-loading'));
    await mountSanctumRendition(position?.cfi || undefined);
    SANCTUM_READER.volume.locations.generate(1200).catch(() => {});
    syncSanctumSettingsUi();
  } catch (error) {
    $('reading-chapter-title').textContent = 'This volume resisted opening';
    $('reading-loading').innerHTML = `<span>${escHtml(error.message || 'Unknown EPUB error')}</span>`;
    show($('reading-loading'));
  }
}

async function mountSanctumRendition(target) {
  const flow = SANCTUM_READER.settings.flow;
  $('reading-chamber').classList.toggle('reading-continuous', flow === 'scrolled-doc');
  SANCTUM_READER.rendition?.destroy?.();
  SANCTUM_READER.rendition = SANCTUM_READER.volume.renderTo('reading-view', {
    width: '100%',
    height: '100%',
    spread: flow === 'paginated' ? SANCTUM_READER.settings.spread || 'auto' : 'none',
    minSpreadWidth: 1100,
    manager: flow === 'scrolled-doc' ? 'continuous' : 'default',
    flow,
    allowScriptedContent: false,
  });
  applySanctumReaderSettings();
  SANCTUM_READER.rendition.on('relocated', updateSanctumReaderLocation);
  SANCTUM_READER.rendition.on('rendered', (section, view) => {
    view?.document?.documentElement?.setAttribute('lang', SANCTUM_READER.volume.package?.metadata?.language || 'en');
    const tocLabel = SANCTUM_READER.volume.navigation?.get(section?.href)?.label?.trim();
    const heading = view?.document?.querySelector('h1, h2')?.textContent?.replace(/\s+/g, ' ').trim();
    if (heading && (!tocLabel || /^chapter\s+\d+[.:]?$/i.test(tocLabel))) {
      SANCTUM_READER.chapterTitles.set(section.href, heading);
    }
    // Continuous mode preloads the next chapter. Only relocated determines
    // the heading; rendering an offscreen chapter must not change it.
    view?.document?.querySelectorAll('img, svg image').forEach(image => {
      image.style.cursor = 'zoom-in';
      image.addEventListener('dblclick', event => {
        event.preventDefault();
        const source = image.currentSrc || image.src || image.getAttribute('href') || image.getAttribute('xlink:href');
        if (!source) return;
        $('reading-image-full').src = source;
        show($('reading-image-modal'));
      });
    });
    view?.document?.querySelectorAll('a[href]').forEach(link => {
      link.addEventListener('click', () => rememberSanctumLocation(), { capture: true });
    });
    view?.document?.addEventListener('keydown', event => {
      const editable = event.target?.closest?.('input, textarea, select, [contenteditable="true"]');
      if (editable) return;
      const shortcut = event.ctrlKey || event.metaKey || event.altKey || ['F11', 'Escape', 'ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', '[', ']'].includes(event.key);
      if (!shortcut) return;
      event.preventDefault();
      document.dispatchEvent(new KeyboardEvent('keydown', {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        bubbles: true,
      }));
    });
    view?.document?.addEventListener('wheel', event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (api.zoom) api.zoom.wheel(event.deltaY, event.deltaMode);
      else adjustSanctumFontSize(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  });
  SANCTUM_READER.restoring = Boolean(target);
  await SANCTUM_READER.rendition.display(target || undefined);
  if (target && flow === 'scrolled-doc') {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await SANCTUM_READER.rendition.display(target);
    await new Promise(resolve => setTimeout(resolve, 240));
  }
  SANCTUM_READER.restoring = false;
  updateSanctumChapterNavigation();
}

function renderSanctumToc(items, depth = 0) {
  const list = $('reading-toc-list');
  const flatten = entries => entries.flatMap(item => [item, ...flatten(item.subitems || [])]);
  list.innerHTML = flatten(items).map(item =>
    `<button type="button" data-href="${escapeAttr(item.href || '')}" style="--toc-depth:${depth}">${escHtml(item.label?.trim() || 'Untitled section')}</button>`
  ).join('');
  list.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    rememberSanctumLocation();
    SANCTUM_READER.rendition?.display(button.dataset.href);
    hide($('reading-toc'));
  }));
}

function rememberSanctumLocation() {
  const cfi = SANCTUM_READER.rendition?.currentLocation()?.start?.cfi;
  if (!cfi) return;
  const current = SANCTUM_READER.history[SANCTUM_READER.historyIndex];
  if (current?.cfi === cfi) return;
  SANCTUM_READER.history = SANCTUM_READER.history.slice(0, SANCTUM_READER.historyIndex + 1);
  SANCTUM_READER.history.push({ cfi, label: $('reading-chapter-title').textContent });
  SANCTUM_READER.historyIndex = SANCTUM_READER.history.length - 1;
  updateSanctumHistoryButtons();
}

function updateSanctumHistoryButtons() {
  $('reading-history-back').disabled = SANCTUM_READER.historyIndex <= 0;
  $('reading-history-forward').disabled = SANCTUM_READER.historyIndex >= SANCTUM_READER.history.length - 1;
}

async function navigateSanctumHistory(direction) {
  const nextIndex = SANCTUM_READER.historyIndex + direction;
  const entry = SANCTUM_READER.history[nextIndex];
  if (!entry) return;
  SANCTUM_READER.navigatingHistory = true;
  SANCTUM_READER.historyIndex = nextIndex;
  await SANCTUM_READER.rendition?.display(entry.cfi);
  SANCTUM_READER.navigatingHistory = false;
  updateSanctumHistoryButtons();
}

function saveSanctumReaderState() {
  if (!SANCTUM_READER.book) return;
  api.epub.saveReaderState({
    bookId: SANCTUM_READER.book.id,
    state: { ...SANCTUM_READER.readerState, bookmarks: SANCTUM_READER.bookmarks },
  });
}

function renderSanctumBookmarks() {
  const list = $('reading-bookmark-list');
  if (!SANCTUM_READER.bookmarks.length) {
    list.innerHTML = '<div class="reading-bookmark-empty">NO PASSAGES MARKED</div>';
    return;
  }
  list.innerHTML = SANCTUM_READER.bookmarks.map((bookmark, index) => `
    <div class="reading-bookmark-entry">
      <button type="button" data-bookmark="${index}">
        <span>${escHtml(bookmark.label || 'Marked passage')}</span>
        <small>${escHtml(new Date(bookmark.createdAt).toLocaleDateString())}</small>
      </button>
      <button type="button" data-remove-bookmark="${index}" aria-label="Remove bookmark">×</button>
    </div>
  `).join('');
  list.querySelectorAll('[data-bookmark]').forEach(button => button.addEventListener('click', async () => {
    const bookmark = SANCTUM_READER.bookmarks[Number(button.dataset.bookmark)];
    if (!bookmark) return;
    rememberSanctumLocation();
    await SANCTUM_READER.rendition?.display(bookmark.cfi);
    hide($('reading-bookmarks'));
  }));
  list.querySelectorAll('[data-remove-bookmark]').forEach(button => button.addEventListener('click', () => {
    SANCTUM_READER.bookmarks.splice(Number(button.dataset.removeBookmark), 1);
    saveSanctumReaderState();
    renderSanctumBookmarks();
  }));
}

function addSanctumBookmark() {
  const cfi = SANCTUM_READER.rendition?.currentLocation()?.start?.cfi;
  if (!cfi || SANCTUM_READER.bookmarks.some(bookmark => bookmark.cfi === cfi)) return;
  SANCTUM_READER.bookmarks.unshift({
    cfi,
    label: $('reading-chapter-title').textContent || SANCTUM_READER.book?.title,
    createdAt: new Date().toISOString(),
  });
  saveSanctumReaderState();
  renderSanctumBookmarks();
}

function searchResultExcerpt(text, start, length) {
  const from = Math.max(0, start - 70);
  const to = Math.min(text.length, start + length + 110);
  return `${from ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
}

function foldSearchText(value, { keepSpaces = false, caseSensitive = false } = {}) {
  const source = String(value || '');
  let text = '';
  const map = [];
  for (let index = 0; index < source.length; index += 1) {
    let char = source[index].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!caseSensitive) char = char.toLocaleLowerCase();
    if (/[\p{L}\p{N}]/u.test(char) || (keepSpaces && /\s/.test(char))) {
      text += keepSpaces && /\s/.test(char) ? ' ' : char;
      map.push(index);
    }
  }
  return { text: keepSpaces ? text.replace(/\s+/g, ' ') : text, map };
}

function sectionSearchMatches(item, query, mode, caseSensitive) {
  const documentNode = item.document;
  const walker = documentNode.createTreeWalker(
    documentNode.body || documentNode.documentElement,
    documentNode.defaultView?.NodeFilter?.SHOW_TEXT || NodeFilter.SHOW_TEXT
  );
  const matches = [];
  let node;
  while ((node = walker.nextNode()) && matches.length < 100) {
    const source = node.nodeValue || '';
    if (!source.trim()) continue;
    let ranges = [];
    if (mode === 'contains') {
      if (caseSensitive) {
        let offset = -1;
        while ((offset = source.indexOf(query, offset + 1)) >= 0) ranges.push([offset, offset + query.length]);
      } else {
        const haystack = foldSearchText(source);
        const needle = foldSearchText(query).text;
        let offset = -1;
        while (needle && (offset = haystack.text.indexOf(needle, offset + 1)) >= 0) {
          ranges.push([haystack.map[offset], haystack.map[offset + needle.length - 1] + 1]);
        }
      }
    } else {
      let expression;
      try {
        if (mode === 'regex') expression = new RegExp(query, caseSensitive ? 'g' : 'gi');
        if (mode === 'whole') {
          const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          expression = new RegExp(`\\b${escaped}\\b`, caseSensitive ? 'g' : 'gi');
        }
        if (mode === 'nearby') {
          const parts = query.trim().split(/\s+/);
          const suppliedDistance = Number(parts.at(-1));
          const distance = Number.isFinite(suppliedDistance) ? Math.max(1, suppliedDistance) : 60;
          if (Number.isFinite(suppliedDistance)) parts.pop();
          const words = parts.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
          expression = new RegExp(words.map(word => `\\b${word}\\b`).join(`[\\s\\S]{0,${distance}}?`), caseSensitive ? 'g' : 'gi');
        }
        if (expression) {
          for (const match of source.matchAll(expression)) {
            ranges.push([match.index, match.index + Math.max(1, match[0].length)]);
            if (ranges.length >= 100) break;
          }
        }
      } catch (error) {
        throw new Error(`Invalid search pattern: ${error.message}`);
      }
    }
    ranges.forEach(([start, end]) => {
      const range = documentNode.createRange();
      range.setStart(node, start);
      range.setEnd(node, Math.min(source.length, end));
      matches.push({
        cfi: item.cfiFromRange(range),
        excerpt: searchResultExcerpt(source, start, end - start),
      });
    });
  }
  return matches;
}

async function searchSanctumVolume(query) {
  const searchToken = ++SANCTUM_READER.searchToken;
  const normalizedQuery = query.trim();
  const mode = $('reading-search-mode').value;
  const caseSensitive = $('reading-search-case').checked;
  const results = [];
  const status = $('reading-search-status');
  const resultList = $('reading-search-results');
  resultList.innerHTML = '';
  if (!normalizedQuery || !SANCTUM_READER.volume) {
    status.textContent = 'ENTER A WORD OR PHRASE';
    return;
  }
  status.textContent = 'SEARCHING EVERY LEAF…';
  const items = SANCTUM_READER.volume.spine?.spineItems || [];
  for (let sectionIndex = 0; sectionIndex < items.length; sectionIndex += 1) {
    if (searchToken !== SANCTUM_READER.searchToken) return;
    if (results.length >= 100) break;
    const item = items[sectionIndex];
    try {
      const wasLoaded = Boolean(item.document);
      await item.load(SANCTUM_READER.volume.load.bind(SANCTUM_READER.volume));
      const sectionMatches = mode === 'contains' && !caseSensitive
        ? sectionSearchMatches(item, normalizedQuery, mode, caseSensitive)
        : sectionSearchMatches(item, normalizedQuery, mode, caseSensitive);
      sectionMatches.forEach(match => {
        if (results.length >= 100) return;
        results.push({ ...match, section: item.href });
      });
      if (!wasLoaded) item.unload();
    } catch (error) {
      if (String(error.message).startsWith('Invalid search pattern:')) {
        status.textContent = error.message.toUpperCase();
        return;
      }
      console.warn('[Sanctum] Search skipped section:', item.href, error);
    }
    status.textContent = `SEARCHING ${sectionIndex + 1} / ${items.length}`;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  if (searchToken !== SANCTUM_READER.searchToken) return;
  status.textContent = results.length
    ? `${results.length}${results.length === 100 ? '+' : ''} PASSAGES FOUND`
    : 'NO PASSAGES FOUND';
  resultList.innerHTML = results.map((result, index) => {
    const toc = SANCTUM_READER.volume.navigation?.get(result.section);
    return `<button type="button" data-result="${index}">
      <span>${escHtml(toc?.label?.trim() || `Passage ${index + 1}`)}</span>
      <p>${escHtml(result.excerpt)}</p>
    </button>`;
  }).join('');
  resultList.querySelectorAll('button').forEach(button => button.addEventListener('click', async () => {
    const result = results[Number(button.dataset.result)];
    if (!result) return;
    rememberSanctumLocation();
    await SANCTUM_READER.rendition?.display(result.cfi);
    hide($('reading-search'));
  }));
}

function closeSanctumReader() {
  ++SANCTUM_READER.openToken;
  ++SANCTUM_READER.searchToken;
  const location = SANCTUM_READER.rendition?.currentLocation();
  if (location) updateSanctumReaderLocation(location);
  SANCTUM_READER.rendition?.destroy?.();
  SANCTUM_READER.volume?.destroy?.();
  SANCTUM_READER.rendition = null;
  SANCTUM_READER.volume = null;
  hide($('reading-chamber'));
  hide($('reading-toc'));
  hide($('reading-settings'));
  hide($('reading-search'));
  $('reading-chamber').classList.remove('reading-focus');
  $('reading-focus-toggle').classList.remove('active');
  $('reading-focus-toggle').setAttribute('aria-pressed', 'false');
  show($('archive-realm'));
  document.body.classList.remove('sanctum-reading');
  renderArchiveRealm();
}

function syncSanctumSettingsUi() {
  const settings = SANCTUM_READER.settings;
  $('reading-flow').value = settings.flow;
  $('reading-font').value = settings.fontFamily;
  $('reading-font-size').value = settings.fontSize;
  $('reading-font-size-output').textContent = `${settings.fontSize}%`;
  $('reading-line-height').value = settings.lineHeight;
  $('reading-line-height-output').textContent = settings.lineHeight;
  $('reading-width').value = settings.width || 'comfortable';
  $('reading-spread').value = settings.spread || 'auto';
  $('reading-show-progress').checked = settings.showProgress !== false;
  document.querySelectorAll('[data-reading-theme]').forEach(button => {
    button.classList.toggle('active', button.dataset.readingTheme === settings.theme);
  });
}

function setupReadingChamber() {
  if ($('reading-chamber')?.dataset.ready) return;
  $('reading-chamber').dataset.ready = 'true';
  let searchDebounce = null;
  const runReaderSearch = ({ immediate = false } = {}) => {
    window.clearTimeout(searchDebounce);
    const run = () => searchSanctumVolume($('reading-search-input').value);
    if (immediate) run();
    else searchDebounce = window.setTimeout(run, 320);
  };
  const closeReaderSearch = () => {
    window.clearTimeout(searchDebounce);
    SANCTUM_READER.searchToken += 1;
    hide($('reading-search'));
  };
  $('reading-back').addEventListener('click', closeSanctumReader);
  $('reading-window-minimize').addEventListener('click', () => api.minimize());
  $('reading-window-maximize').addEventListener('click', () => api.maximize());
  $('reading-window-close').addEventListener('click', () => api.close());
  $('reading-history-back').addEventListener('click', () => navigateSanctumHistory(-1));
  $('reading-history-forward').addEventListener('click', () => navigateSanctumHistory(1));
  $('reading-prev').addEventListener('click', () => SANCTUM_READER.rendition?.prev());
  $('reading-next').addEventListener('click', () => SANCTUM_READER.rendition?.next());
  $('reading-prev-chapter').addEventListener('click', () => navigateSanctumChapter(-1));
  $('reading-next-chapter').addEventListener('click', () => navigateSanctumChapter(1));
  $('reading-mode-toggle').addEventListener('click', () => setSanctumReadingFlow(SANCTUM_READER.settings.flow === 'paginated' ? 'scrolled-doc' : 'paginated'));
  $('reading-toc-toggle').addEventListener('click', () => $('reading-toc').classList.toggle('hidden'));
  $('reading-toc-close').addEventListener('click', () => hide($('reading-toc')));
  $('reading-settings-toggle').addEventListener('click', () => $('reading-settings').classList.toggle('hidden'));
  $('reading-settings-close').addEventListener('click', () => hide($('reading-settings')));
  $('reading-bookmarks-toggle').addEventListener('click', () => $('reading-bookmarks').classList.toggle('hidden'));
  $('reading-bookmarks-close').addEventListener('click', () => hide($('reading-bookmarks')));
  $('reading-bookmark-add').addEventListener('click', addSanctumBookmark);
  $('reading-focus-toggle').addEventListener('click', () => {
    $('reading-chamber').classList.toggle('reading-focus');
    const focused = $('reading-chamber').classList.contains('reading-focus');
    $('reading-focus-toggle').classList.toggle('active', focused);
    $('reading-focus-toggle').setAttribute('aria-pressed', String(focused));
  });
  $('reading-image-close').addEventListener('click', () => hide($('reading-image-modal')));
  $('reading-image-modal').addEventListener('click', event => {
    if (event.target === $('reading-image-modal')) hide($('reading-image-modal'));
  });
  $('reading-view').addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    adjustSanctumFontSize(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  $('reading-search-toggle').addEventListener('click', () => {
    if (!$('reading-search').classList.contains('hidden')) {
      closeReaderSearch();
      return;
    }
    show($('reading-search'));
    requestAnimationFrame(() => $('reading-search-input').focus());
  });
  $('reading-search-close').addEventListener('click', closeReaderSearch);
  $('reading-search-form').addEventListener('submit', event => {
    event.preventDefault();
    runReaderSearch({ immediate: true });
  });
  $('reading-search-input').addEventListener('input', () => runReaderSearch());
  $('reading-search-mode').addEventListener('change', () => runReaderSearch({ immediate: true }));
  $('reading-search-case').addEventListener('change', () => runReaderSearch({ immediate: true }));
  $('reading-flow').addEventListener('change', event => setSanctumReadingFlow(event.target.value));
  $('reading-font').addEventListener('change', event => {
    SANCTUM_READER.settings.fontFamily = event.target.value;
    applySanctumReaderSettings();
    queueSanctumReaderSettingsSave();
  });
  $('reading-width').addEventListener('change', event => {
    SANCTUM_READER.settings.width = event.target.value;
    applySanctumReaderSettings();
    SANCTUM_READER.rendition?.resize();
    queueSanctumReaderSettingsSave();
  });
  $('reading-spread').addEventListener('change', async event => {
    const cfi = SANCTUM_READER.rendition?.currentLocation()?.start?.cfi;
    SANCTUM_READER.settings.spread = event.target.value;
    await mountSanctumRendition(cfi);
    queueSanctumReaderSettingsSave();
  });
  $('reading-show-progress').addEventListener('change', event => {
    SANCTUM_READER.settings.showProgress = event.target.checked;
    applySanctumReaderSettings();
    queueSanctumReaderSettingsSave();
  });
  $('reading-font-size').addEventListener('input', event => {
    SANCTUM_READER.settings.fontSize = Number(event.target.value);
    $('reading-font-size-output').textContent = `${event.target.value}%`;
    applySanctumReaderSettings();
    queueSanctumReaderSettingsSave();
  });
  $('reading-line-height').addEventListener('input', event => {
    SANCTUM_READER.settings.lineHeight = Number(event.target.value);
    $('reading-line-height-output').textContent = event.target.value;
    applySanctumReaderSettings();
    queueSanctumReaderSettingsSave();
  });
  document.querySelectorAll('[data-reading-theme]').forEach(button => button.addEventListener('click', () => {
    SANCTUM_READER.settings.theme = button.dataset.readingTheme;
    syncSanctumSettingsUi();
    applySanctumReaderSettings();
    queueSanctumReaderSettingsSave();
  }));
  document.addEventListener('keydown', event => {
    if ($('reading-chamber').classList.contains('hidden')) return;
    if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === ' ' && event.target?.closest?.('button, a')) return;
    const command = event.ctrlKey || event.metaKey;
    if (command && !event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      show($('reading-search'));
      requestAnimationFrame(() => $('reading-search-input').focus());
      return;
    }
    if (command && event.key.toLowerCase() === 't') {
      event.preventDefault();
      $('reading-toc').classList.toggle('hidden');
      return;
    }
    if (command && event.altKey && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      addSanctumBookmark();
      show($('reading-bookmarks'));
      return;
    }
    if (command && event.key.toLowerCase() === 'b') {
      event.preventDefault();
      $('reading-bookmarks').classList.toggle('hidden');
      return;
    }
    if (command && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      const nextFlow = SANCTUM_READER.settings.flow === 'paginated' ? 'scrolled-doc' : 'paginated';
      setSanctumReadingFlow(nextFlow);
      return;
    }
    if (command && ['+', '='].includes(event.key)) {
      event.preventDefault();
      adjustSanctumFontSize(1);
      return;
    }
    if (command && event.key === '-') {
      event.preventDefault();
      adjustSanctumFontSize(-1);
      return;
    }
    if (command && event.key === '0') {
      event.preventDefault();
      SANCTUM_READER.settings.fontSize = 100;
      syncSanctumSettingsUi();
      applySanctumReaderSettings();
      queueSanctumReaderSettingsSave();
      return;
    }
    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      navigateSanctumHistory(-1);
      return;
    }
    if (['[', ']'].includes(event.key)) {
      event.preventDefault();
      navigateSanctumChapter(event.key === ']' ? 1 : -1);
      return;
    }
    if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      navigateSanctumHistory(1);
      return;
    }
    if (event.key === 'F11' || (command && event.shiftKey && event.key.toLowerCase() === 'f')) {
      event.preventDefault();
      if (document.fullscreenElement) document.exitFullscreen();
      else $('reading-chamber').requestFullscreen();
      return;
    }
    if (event.key === 'Escape') {
      if (!$('reading-image-modal').classList.contains('hidden')) hide($('reading-image-modal'));
      else if (!$('reading-toc').classList.contains('hidden')) hide($('reading-toc'));
      else if (!$('reading-settings').classList.contains('hidden')) hide($('reading-settings'));
      else if (!$('reading-search').classList.contains('hidden')) closeReaderSearch();
      else if (!$('reading-bookmarks').classList.contains('hidden')) hide($('reading-bookmarks'));
      else if ($('reading-chamber').classList.contains('reading-focus')) {
        $('reading-chamber').classList.remove('reading-focus');
        $('reading-focus-toggle').classList.remove('active');
        $('reading-focus-toggle').setAttribute('aria-pressed', 'false');
      }
      else closeSanctumReader();
    } else if (['ArrowRight', 'PageDown', ' '].includes(event.key)) {
      event.preventDefault();
      SANCTUM_READER.rendition?.next();
    } else if (['ArrowLeft', 'PageUp'].includes(event.key)) {
      event.preventDefault();
      SANCTUM_READER.rendition?.prev();
    }
  });
}

// ── Auto-updater UI ───────────────────────────────────────────────────────────

function setupAutoUpdater() {
  // Display current version in sidebar
  api.update.getVersion().then(version => {
    const el = $('app-version-label');
    if (el) el.textContent = `v${version}`;
  }).catch(() => {});

  let _updateReady = false;

  api.update.onAvailable(({ version }) => {
    $('update-bar-msg').textContent = `Version ${version} available`;
    show($('update-bar'));
    show($('update-download-btn'));
    hide($('update-restart-btn'));
    hide($('update-bar-progress'));
  });

  api.update.onProgress(({ percent, bytesPerSecond }) => {
    const mbps = bytesPerSecond ? ` · ${(bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s` : '';
    $('update-bar-progress').textContent = `${percent}%${mbps}`;
    show($('update-bar-progress'));
    hide($('update-download-btn'));
  });

  api.update.onDownloaded(({ version }) => {
    _updateReady = true;
    $('update-bar-msg').textContent = `Version ${version} ready`;
    hide($('update-bar-progress'));
    hide($('update-download-btn'));
    show($('update-restart-btn'));
  });

  $('update-download-btn').addEventListener('click', () => {
    hide($('update-download-btn'));
    show($('update-bar-progress'));
    $('update-bar-progress').textContent = 'Starting…';
    api.update.download();
  });

  $('update-restart-btn').addEventListener('click', () => {
    if (_updateReady) api.update.install();
  });

  $('update-dismiss-btn').addEventListener('click', () => {
    hide($('update-bar'));
  });
}

document.addEventListener('DOMContentLoaded', init);

