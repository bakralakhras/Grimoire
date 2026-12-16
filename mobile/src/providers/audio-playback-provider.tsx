import Storage from 'expo-sqlite/kv-store';
import Constants from 'expo-constants';
import { audioCapabilities, createLockScreenControls } from '@/lib/audio-capabilities';
import { audioProgressMetadata } from '@/lib/audio-position';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';


import { subscribeLibrary } from '@/data/library-events';
import { updateCachedPlayback } from '@/data/database';
import { refreshAudioTracks } from '@/data/library';
import { freshAudioUri } from '@/data/asset-urls';
import { cacheAudioTrack, cachedAudioUri } from '@/data/media-cache';
import { flushQueuedProgress, persistProgress, queueProgress } from '@/data/progress-sync';
import { useSession } from '@/providers/session-provider';
import { MobileBook } from '@/types/sanctum';

const capabilities = audioCapabilities(Platform.OS, Constants.executionEnvironment);

type AudioPlaybackContextValue = {
  book: MobileBook | null;
  trackIndex: number;
  chapterIndex: number;
  chapters: { index: number; title: string }[];
  playing: boolean;
  loaded: boolean;
  buffering: boolean;
  error: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  sleepEndsAt: number | null;
  loadBook: (book: MobileBook, autoplay?: boolean) => void;
  selectChapter: (chapterIndex: number) => void;
  selectTrack: (trackOrdinal: number, positionSeconds?: number) => void;
  retry: () => void;
  toggle: () => void;
  seekBy: (seconds: number) => void;
  seekTo: (seconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  setSleepTimer: (minutes: number | null) => void;
  previousChapter: () => void;
  nextChapter: () => void;
  dismiss: () => void;
};

const AudioPlaybackContext = createContext<AudioPlaybackContextValue | null>(null);
const LoadAudioBookContext = createContext<AudioPlaybackContextValue['loadBook'] | null>(null);
const sleepKey = (userId: string) => `sanctum.audio.sleep:${userId}`;

export function AudioPlaybackProvider({ children }: PropsWithChildren) {
  const { session } = useSession();
  const userId = session?.user.id;
  const [book, setBook] = useState<MobileBook | null>(null);
  const [trackIndex, setTrackIndex] = useState(0);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [sleepEndsAt, setSleepEndsAt] = useState<number | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const pendingSeek = useRef(0);
  const shouldAutoPlay = useRef(false);
  const lastSavedSecond = useRef(-1);
  const loadedTrackKey = useRef<string | null>(null);
  const loadedTrackIdentity = useRef<string | null>(null);
  const handledFinishKey = useRef<string | null>(null);
  const previousUserId = useRef<string | undefined>(undefined);
  const player = useAudioPlayer(null, { updateInterval: 500, keepAudioSessionActive: true });
  const status = useAudioPlayerStatus(player);
  const lockScreenControls = useMemo(() => createLockScreenControls(player, capabilities.lockScreenControls), [player]);
  const bookRef = useRef(book);
  const trackIndexRef = useRef(trackIndex);
  const userIdRef = useRef(userId);
  const statusRef = useRef(status);
  useLayoutEffect(() => {
    bookRef.current = book;
    trackIndexRef.current = trackIndex;
    userIdRef.current = userId;
    statusRef.current = status;
  }, [book, trackIndex, userId, status]);

  useEffect(() => subscribeLibrary(snapshot => {
    if (snapshot.userId !== userId) return;
    const current = bookRef.current;
    if (!current) return;
    const next = snapshot.books.find(item => item.id === current.id);
    if (!next) {
      player.pause(); player.replace(null); lockScreenControls.clear();
      shouldAutoPlay.current = false; pendingSeek.current = 0;
      loadedTrackKey.current = null; loadedTrackIdentity.current = null;
      setBook(null); return;
    }
    if (next.contentRevision !== current.contentRevision) {
      player.pause();
      shouldAutoPlay.current = false;
      pendingSeek.current = 0;
      loadedTrackIdentity.current = null;
      setTrackIndex(0);
      setAudioError('Chapters changed on desktop. Start the updated version.');
    } else if (!statusRef.current.playing && next.lastPlayedAt && next.lastPlayedAt > (current.lastPlayedAt || '')) {
      const savedIndex = Math.max(0, next.audioTracks.findIndex(track => track.ordinal === next.trackOrdinal));
      const seconds = Math.max(0, next.positionMs / 1000);
      setPlaybackRateState(Math.max(.25,Math.min(4,next.playbackRate || 1)));
      if (savedIndex === trackIndexRef.current && statusRef.current.isLoaded) {
        pendingSeek.current = 0; void player.seekTo(seconds);
      } else { pendingSeek.current = seconds; setTrackIndex(savedIndex); }
    }
    setBook(next);
  }), [player, userId, lockScreenControls]);

  const tracks = useMemo(() => book?.audioTracks || [], [book?.audioTracks]);
  const activeTrack = tracks[trackIndex];
  const chapters = useMemo(() => {
    const seen = new Set<number>();
    return tracks.flatMap((track) => {
      if (seen.has(track.chapterIndex)) return [];
      seen.add(track.chapterIndex);
      return [{ index: track.chapterIndex, title: track.title.replace(/\s*·\s*Part\s+\d+$/i, '') }];
    });
  }, [tracks]);

  useEffect(() => {
    void setAudioModeAsync({
      allowsRecording: false,
      interruptionMode: 'doNotMix',
      playsInSilentMode: true,
      shouldPlayInBackground: capabilities.backgroundPlayback,
      shouldRouteThroughEarpiece: false,
    }).catch((error) => setAudioError(error instanceof Error ? error.message : 'Audio could not be initialized.'));
  }, []);

  useEffect(() => {
    player.setPlaybackRate(playbackRate, 'high');
  }, [playbackRate, player]);

  const persist = useCallback((nextTrackIndex: number, seconds: number, durationOverride?: number, sendToCloud = true) => {
    const currentBook = bookRef.current;
    const currentUserId = userIdRef.current;
    if (!currentBook || !currentUserId) return;
    const track = currentBook.audioTracks[nextTrackIndex];
    if (!track) return;
    const duration = durationOverride ?? statusRef.current.duration;
    const fraction = duration > 0 ? seconds / duration : 0;
    const completed = nextTrackIndex === currentBook.audioTracks.length - 1 && fraction >= .999;
    const clientUpdatedAt = new Date().toISOString();
    void updateCachedPlayback(
      currentUserId,
      currentBook.id,
      track.chapterIndex,
      track.ordinal,
      Math.round(seconds * 1000),
      Math.max(0, Math.min(1, fraction)),
      completed,
      player.playbackRate || 1,
    );
    void (sendToCloud ? persistProgress : queueProgress)(currentUserId, {
      mediaId: currentBook.id,
      unitIndex: track.chapterIndex,
      positionMs: Math.round(seconds * 1000),
      locationCfi: null,
      fraction: Math.max(0, Math.min(1, fraction)),
      playbackRate: player.playbackRate || 1,
      completed,
      clientUpdatedAt,
      metadata: { ...audioProgressMetadata(track, seconds), contentRevision: currentBook.contentRevision },
    });
  }, [player]);

  const stopForSleep = useCallback(() => {
    if (statusRef.current.isLoaded) persist(trackIndexRef.current, statusRef.current.currentTime);
    player.pause();
    setSleepEndsAt(null);
    setAudioError(null);
    const currentUserId = userIdRef.current;
    if (currentUserId) void Storage.removeItem(sleepKey(currentUserId));
  }, [persist, player]);
  const dismiss=useCallback(()=>{
    if(statusRef.current.isLoaded)persist(trackIndexRef.current,statusRef.current.currentTime);
    bookRef.current=null;shouldAutoPlay.current=false;pendingSeek.current=0;
    loadedTrackKey.current=null;loadedTrackIdentity.current=null;
    player.pause();player.replace(null);lockScreenControls.clear();
    setBook(null);setSleepEndsAt(null);setAudioError(null);
    if(userIdRef.current)void Storage.removeItem(sleepKey(userIdRef.current));
  },[persist,player,lockScreenControls]);

  useEffect(() => {
    if (!sleepEndsAt) return;
    const remaining = sleepEndsAt - Date.now();
    if (remaining <= 0) {
      stopForSleep();
      return;
    }
    const timer = setTimeout(stopForSleep, remaining);
    return () => clearTimeout(timer);
  }, [sleepEndsAt, stopForSleep]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        if (statusRef.current.isLoaded) persist(trackIndexRef.current, statusRef.current.currentTime);
        return;
      }
      if (sleepEndsAt && sleepEndsAt <= Date.now()) stopForSleep();
      if (userIdRef.current) void flushQueuedProgress(userIdRef.current).catch(() => undefined);
    });
    return () => subscription.remove();
  }, [persist, sleepEndsAt, stopForSleep]);

  useEffect(() => {
    if (!userId) {
      setSleepEndsAt(null);
      return;
    }
    void Storage.getItem(sleepKey(userId)).then((stored) => {
      const value = Number(stored || 0);
      if (value > Date.now()) setSleepEndsAt(value);
      else if (stored) void Storage.removeItem(sleepKey(userId));
    });
  }, [userId]);

  useEffect(() => {
    const previous = previousUserId.current;
    previousUserId.current = userId;
    if (!previous || previous === userId) return;
    player.pause();
    lockScreenControls.clear();
    setBook(null);
    setTrackIndex(0);
    setPlaybackRateState(1);
    setSleepEndsAt(null);
    loadedTrackKey.current = null;
    loadedTrackIdentity.current = null;
    handledFinishKey.current = null;
    pendingSeek.current = 0;
  }, [player, userId, lockScreenControls]);

  useEffect(() => {
    if (!activeTrack || !book || !userId) return;
    let active = true;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const trackIdentity = `${book.id}:${book.contentRevision || activeTrack.updatedAt}:${activeTrack.ordinal}`;

    void (async () => {
      const localUri = await cachedAudioUri(userId, book.id, activeTrack).catch(() => null);
      if (!active) return;
      const sourceUri = localUri || await freshAudioUri(activeTrack);
      if (!active) return;
      const sourceKey = `${trackIdentity}:${sourceUri}`;
      if (loadedTrackKey.current === sourceKey || (loadedTrackIdentity.current === trackIdentity && statusRef.current.isLoaded)) {
        lockScreenControls.activate({
          title: activeTrack.title.replace(/\s*·\s*Part\s+\d+$/i, ''),
          artist: book.creator || 'Sanctum',
          albumTitle: book.title,
          artworkUrl: book.coverUri || undefined,
        });
        return;
      }
      if (loadedTrackIdentity.current === trackIdentity && statusRef.current.isLoaded) {
        pendingSeek.current = Math.max(0, statusRef.current.currentTime);
        shouldAutoPlay.current = shouldAutoPlay.current || statusRef.current.playing;
      }
      player.replace({ uri: sourceUri });
      setAudioError(null);
      loadedTrackKey.current = sourceKey;
      loadedTrackIdentity.current = trackIdentity;
      handledFinishKey.current = null;
      loadTimer = setTimeout(() => {
        if (active && loadedTrackKey.current === sourceKey && !statusRef.current.isLoaded) {
          setAudioError('This audio is taking too long to load.');
        }
      }, 20_000);
      lastSavedSecond.current = -1;
      lockScreenControls.activate({
        title: activeTrack.title.replace(/\s*·\s*Part\s+\d+$/i, ''),
        artist: book.creator || 'Sanctum',
        albumTitle: book.title,
        artworkUrl: book.coverUri || undefined,
      });

      if (!localUri) {
        void cacheAudioTrack(userId, book.id, { ...activeTrack, uri: sourceUri }).then((downloadedUri) => {
          if (!active || !downloadedUri || loadedTrackKey.current !== sourceKey || statusRef.current.isLoaded) return;
          player.replace({ uri: downloadedUri });
        }).catch(() => undefined);
      }
    })().catch(error => { if (active) setAudioError(error instanceof Error ? error.message : 'This audio is unavailable. Refresh to reconnect.'); });
    return () => {
      active = false;
      if (loadTimer) clearTimeout(loadTimer);
    };
  }, [activeTrack, book, player, userId, lockScreenControls]);

  useEffect(() => {
    if (!status.isLoaded) return;
    setAudioError(null);
    if (pendingSeek.current > 0) {
      void player.seekTo(pendingSeek.current);
      pendingSeek.current = 0;
    }
    if (shouldAutoPlay.current) {
      shouldAutoPlay.current = false;
      player.play();
    }
  }, [player, status.isLoaded]);

  useEffect(() => {
    if (!activeTrack || !status.isLoaded) return;
    const wholeSecond = Math.floor(status.currentTime);
    if (wholeSecond !== lastSavedSecond.current && wholeSecond % 5 === 0) {
      lastSavedSecond.current = wholeSecond;
      persist(trackIndex, status.currentTime, status.duration, false);
    }
    if (!status.didJustFinish) return;
    if (handledFinishKey.current === loadedTrackKey.current) return;
    handledFinishKey.current = loadedTrackKey.current;
    persist(trackIndex, status.duration, status.duration);
    if (trackIndex < tracks.length - 1) {
      setTrackIndex(trackIndex + 1);
      pendingSeek.current = 0;
      shouldAutoPlay.current = true;
    }
  }, [activeTrack, persist, status.currentTime, status.didJustFinish, status.duration, status.isLoaded, trackIndex, tracks.length]);

  const loadBook = useCallback((nextBook: MobileBook, autoplay = false) => {
    const currentBook = bookRef.current;
    if (currentBook?.id === nextBook.id) {
      const currentOrdinal = currentBook.audioTracks[trackIndexRef.current]?.ordinal;
      const refreshedIndex = nextBook.audioTracks.findIndex((track) => track.ordinal === currentOrdinal);
      setBook(nextBook);
      if (refreshedIndex >= 0) setTrackIndex(refreshedIndex);
      if (autoplay) {
        if (statusRef.current.isLoaded) player.play();
        else shouldAutoPlay.current = true;
      }
      return;
    }
    if (currentBook && statusRef.current.isLoaded) persist(trackIndexRef.current, statusRef.current.currentTime);
    const savedOrdinal = Number(nextBook.trackOrdinal ?? 0);
    const savedIndex = Math.max(0, nextBook.audioTracks.findIndex((track) => track.ordinal === savedOrdinal));
    shouldAutoPlay.current = autoplay;
    pendingSeek.current = Math.max(0, Number(nextBook.positionMs || 0) / 1000);
    setPlaybackRateState(Math.max(.5, Math.min(2, Number(nextBook.playbackRate || 1))));
    setBook(nextBook);
    setTrackIndex(savedIndex);
  }, [persist, player]);

  const selectTrack = useCallback((trackOrdinal: number, positionSeconds = 0) => {
    const currentBook = bookRef.current;
    if (!currentBook) return;
    const index = currentBook.audioTracks.findIndex((track) => track.ordinal === trackOrdinal);
    if (index < 0) return;
    if (statusRef.current.isLoaded) persist(trackIndexRef.current, statusRef.current.currentTime);
    if (index === trackIndexRef.current && statusRef.current.isLoaded) {
      void player.seekTo(Math.max(0, positionSeconds));
      player.play();
      return;
    }
    pendingSeek.current = Math.max(0, positionSeconds);
    shouldAutoPlay.current = true;
    setTrackIndex(index);
  }, [persist, player]);

  const selectChapter = useCallback((nextChapter: number) => {
    const currentBook = bookRef.current;
    const track = currentBook?.audioTracks.find((item) => item.chapterIndex === nextChapter);
    if (track) selectTrack(track.ordinal, 0);
  }, [selectTrack]);

  const retry = useCallback(() => {
    const currentBook = bookRef.current;
    if (!currentBook || !userIdRef.current) return;
    setAudioError(null);
    loadedTrackKey.current = null;
    void refreshAudioTracks(currentBook)
      .then((refreshed) => setBook(refreshed))
      .catch(() => {
        const track = currentBook.audioTracks[trackIndexRef.current];
        if (track) player.replace({ uri: track.uri });
      });
  }, [player]);

  const chapterPosition = Math.max(0, chapters.findIndex((chapter) => chapter.index === activeTrack?.chapterIndex));
  const togglePlayback = useCallback(() => {
    const currentStatus = statusRef.current;
    if (!currentStatus.isLoaded) {
      shouldAutoPlay.current = true;
      return;
    }
    if (currentStatus.playing) {
      persist(trackIndexRef.current, currentStatus.currentTime);
      player.pause();
      return;
    }
    if (currentStatus.didJustFinish || (currentStatus.duration > 0 && currentStatus.currentTime >= currentStatus.duration - .1)) {
      void player.seekTo(0).then(() => player.play());
      return;
    }
    player.play();
  }, [persist, player]);
  const value: AudioPlaybackContextValue = {
    book,
    trackIndex,
    chapterIndex: activeTrack?.chapterIndex ?? 0,
    chapters,
    playing: status.playing,
    loaded: status.isLoaded,
    buffering: status.isBuffering,
    error: audioError,
    currentTime: status.currentTime,
    duration: status.duration,
    playbackRate,
    sleepEndsAt,
    loadBook,
    dismiss,
    selectChapter,
    selectTrack,
    retry,
    toggle: togglePlayback,
    seekBy: (seconds) => void player.seekTo(Math.max(0, Math.min(status.duration || Infinity, status.currentTime + seconds))),
    seekTo: (seconds) => void player.seekTo(Math.max(0, Math.min(status.duration || Infinity, seconds))),
    setPlaybackRate: (rate) => setPlaybackRateState(Math.max(0.5, Math.min(2, rate))),
    setSleepTimer: (minutes) => {
      const endsAt = minutes ? Date.now() + minutes * 60_000 : null;
      setSleepEndsAt(endsAt);
      if (userId) {
        if (endsAt) void Storage.setItem(sleepKey(userId), String(endsAt));
        else void Storage.removeItem(sleepKey(userId));
      }
    },
    previousChapter: () => chapterPosition > 0 && selectChapter(chapters[chapterPosition - 1].index),
    nextChapter: () => chapterPosition < chapters.length - 1 && selectChapter(chapters[chapterPosition + 1].index),
  };

  return <LoadAudioBookContext.Provider value={loadBook}>
    <AudioPlaybackContext.Provider value={value}>{children}</AudioPlaybackContext.Provider>
  </LoadAudioBookContext.Provider>;
}

// Library screens only need this stable action, not the playback clock.
export function useLoadAudioBook() {
  const loadBook = useContext(LoadAudioBookContext);
  if (!loadBook) throw new Error('useLoadAudioBook must be used inside AudioPlaybackProvider.');
  return loadBook;
}

export function useAudioPlayback() {
  const context = useContext(AudioPlaybackContext);
  if (!context) throw new Error('useAudioPlayback must be used inside AudioPlaybackProvider.');
  return context;
}
