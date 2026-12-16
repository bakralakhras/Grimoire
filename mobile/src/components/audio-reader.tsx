import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Modal, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AudioSeekBar } from '@/components/audio-seek-bar';
import { CoverArtwork } from '@/components/cover-artwork';
import { DesktopWallpaper } from '@/components/desktop-wallpaper';

import { supabase } from '@/lib/supabase';
import { audioProgressMetadata } from '@/lib/audio-position';
import { useAudioPlayback } from '@/providers/audio-playback-provider';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';
import { MobileBook } from '@/types/sanctum';

type Panel = 'chapters' | 'speed' | 'sleep' | 'bookmarks' | null;
type AudioBookmark = {
  id: string;
  unit_index: number;
  position_ms: number;
  label: string;
  metadata: Record<string, unknown> | null;
};
const rates = [.75, 1, 1.25, 1.5, 1.75, 2];
const timers = [15, 30, 45, 60, 90];
const clock = (value: number) => `${Math.floor(Math.max(0, value) / 60)}:${String(Math.floor(Math.max(0, value)) % 60).padStart(2, '0')}`;

function Tool({ label, caption, accessibilityLabel = caption, action }: { label: string; caption: string; accessibilityLabel?: string; action: () => void }) {
  const { palette } = useSanctumTheme();
  return <Pressable accessibilityLabel={accessibilityLabel} accessibilityRole="button" onPress={action} style={styles.tool}>
    <Text style={[styles.toolIcon, { color: palette.text }]}>{label}</Text>
    <Text style={[styles.toolLabel, { color: palette.muted }]}>{caption}</Text>
  </Pressable>;
}

export function AudioReader({ book, onClose }: { book: MobileBook; onClose: () => void }) {
  const reducedMotion = useReducedMotion();
  const { palette } = useSanctumTheme();
  const { session } = useSession();
  const audio = useAudioPlayback();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [panel, setPanel] = useState<Panel>(null);
  const [bookmarks, setBookmarks] = useState<AudioBookmark[]>([]);
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);

  const loadBook = audio.loadBook;
  const latestBook = useRef(book);
  useLayoutEffect(() => { latestBook.current = book; }, [book]);
  useEffect(() => loadBook(latestBook.current, true), [loadBook, book.id, book.contentRevision]);
  const chapter = audio.chapters.find((item) => item.index === audio.chapterIndex);
  const chapterPosition = Math.max(0, audio.chapters.findIndex((item) => item.index === audio.chapterIndex));
  const coverWidth = Math.max(144, Math.min(248, (height - insets.top - insets.bottom - 440) * .75));
  const currentBookmark = useMemo(() => bookmarks.find((bookmark) =>
    bookmark.unit_index === audio.chapterIndex
      && Math.abs(bookmark.position_ms - audio.currentTime * 1000) <= 5000,
  ), [audio.chapterIndex, audio.currentTime, bookmarks]);

  useEffect(() => {
    if (!session?.user.id) {
      setBookmarks([]);
      return;
    }
    let active = true;
    void supabase.from('sanctum_bookmarks')
      .select('id,unit_index,position_ms,label,metadata')
      .eq('user_id', session.user.id)
      .eq('media_id', book.id)
      .order('position_ms', { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setBookmarkError(error.message);
        else setBookmarks((data || []) as AudioBookmark[]);
      });
    return () => {
      active = false;
    };
  }, [book.id, session?.user.id]);

  const toggleBookmark = async () => {
    if (!session?.user.id) return;
    setBookmarkError(null);
    if (currentBookmark) {
      const { error } = await supabase.from('sanctum_bookmarks').delete()
        .eq('id', currentBookmark.id).eq('user_id', session.user.id);
      if (error) setBookmarkError(error.message);
      else setBookmarks((current) => current.filter((bookmark) => bookmark.id !== currentBookmark.id));
      return;
    }
    const track = book.audioTracks[audio.trackIndex];
    if (!track) return;
    const id = `audio-${book.id}-${Date.now()}`;
    const next: AudioBookmark = {
      id,
      unit_index: audio.chapterIndex,
      position_ms: Math.round(audio.currentTime * 1000),
      label: `${chapter?.title || 'Audio bookmark'} · ${clock(audio.currentTime)}`,
      metadata: { ...audioProgressMetadata(track, audio.currentTime), contentRevision: book.contentRevision },
    };
    const { error } = await supabase.from('sanctum_bookmarks').insert({
      id, user_id: session.user.id, media_id: book.id,
      unit_index: next.unit_index, position_ms: next.position_ms,
      label: next.label, metadata: next.metadata,
    });
    if (error) setBookmarkError(error.message);
    else setBookmarks((current) => [...current, next].sort((left, right) => left.unit_index - right.unit_index || left.position_ms - right.position_ms));
  };

  const removeBookmark = async (bookmark: AudioBookmark) => {
    if (!session?.user.id) return;
    const { error } = await supabase.from('sanctum_bookmarks').delete()
      .eq('id', bookmark.id).eq('user_id', session.user.id);
    if (error) setBookmarkError(error.message);
    else setBookmarks((current) => current.filter((item) => item.id !== bookmark.id));
  };

  const openBookmark = (bookmark: AudioBookmark) => {
    const chapterTrack = book.audioTracks.find((track) => track.chapterIndex === bookmark.unit_index);
    const ordinal = Number(bookmark.metadata?.trackOrdinal ?? chapterTrack?.ordinal);
    if (Number.isFinite(ordinal)) audio.selectTrack(ordinal, bookmark.position_ms / 1000);
    setPanel(null);
  };

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { if (panel) setPanel(null); else onClose(); return true; });
    return () => listener.remove();
  });
  return <View style={[styles.screen, { backgroundColor: palette.background }]}>
    <DesktopWallpaper scene="player" />
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Close audiobook player" accessibilityRole="button" onPress={onClose} style={[styles.iconButton, { backgroundColor: palette.surface }]}>
          <Text style={[styles.icon, { color: palette.text }]}>{'\u2304'}</Text>
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={[styles.overline, { color: palette.accent }]}>NOW PLAYING</Text>
          <Text numberOfLines={1} style={[styles.headerTitle, { color: palette.text }]}>{book.title}</Text>
        </View>
        <Pressable accessibilityLabel={currentBookmark ? 'Remove bookmark near current position' : 'Bookmark current position'} accessibilityRole="button" onPress={() => void toggleBookmark()} style={[styles.iconButton, { backgroundColor: palette.surface }]}>
          <Text style={[styles.icon, { color: currentBookmark ? palette.accent : palette.text }]}>{currentBookmark ? '◆' : '◇'}</Text>
        </Pressable>
      </View>

      <ScrollView bounces={false} contentContainerStyle={styles.body}>
        <View style={[styles.coverStage, { width: coverWidth, backgroundColor: palette.surfaceStrong, borderColor: palette.line, shadowColor: palette.shadow }]}>
          <View style={[styles.coverEdge, { backgroundColor: palette.line }]} />
          <CoverArtwork uri={book.coverUri} title={book.title} style={styles.cover} />
          <LinearGradient colors={['rgba(255,255,255,.13)', 'transparent', 'rgba(0,0,0,.25)']} locations={[0, .23, 1]} pointerEvents="none" style={styles.coverFinish} />
        </View>

        <View style={[styles.playerSurface, { backgroundColor: palette.background + 'F2' }]}>
        <Text numberOfLines={2} style={[styles.title, { color: palette.text }]}>{book.title}</Text>
        <Text accessibilityLiveRegion="polite" style={[styles.chapter, { color: audio.error ? palette.danger : palette.muted }]}>{audio.error || (audio.buffering ? 'Buffering…' : chapter?.title || 'Preparing audio')}</Text>
        {audio.error ? (
          <Pressable accessibilityRole="button" onPress={audio.retry} style={[styles.retryAudio, { borderColor: palette.line }]}>
            <Text style={[styles.optionText, { color: palette.accent }]}>RETRY AUDIO</Text>
          </Pressable>
        ) : null}

        <AudioSeekBar currentTime={audio.currentTime} duration={audio.duration} disabled={!audio.loaded} onSeek={audio.seekTo} />

        <View style={styles.controls}>
          <Pressable accessibilityLabel="Back 15 seconds" accessibilityRole="button" onPress={() => audio.seekBy(-15)} style={styles.control}><Text style={[styles.skip, { color: palette.text }]}>{'\u21B6'}</Text><Text style={[styles.skipLabel, { color: palette.text }]}>15</Text></Pressable>
          <Pressable accessibilityLabel="Previous chapter" disabled={chapterPosition === 0} onPress={audio.previousChapter} style={[styles.control, chapterPosition === 0 && styles.disabled]}><Text style={[styles.previous, { color: palette.text }]}>{'|\u25C0'}</Text></Pressable>
          <Pressable accessibilityLabel={audio.playing ? 'Pause' : 'Play'} accessibilityState={{ busy: !audio.loaded || audio.buffering }} onPress={audio.toggle} style={[styles.play, { backgroundColor: palette.text, shadowColor: palette.shadow }]}>{!audio.error && (!audio.loaded || audio.buffering) ? <ActivityIndicator color={palette.background} /> : <Text style={[styles.playText, { color: palette.background }]}>{audio.playing ? 'Ⅱ' : '▶'}</Text>}</Pressable>
          <Pressable accessibilityLabel="Next chapter" disabled={chapterPosition >= audio.chapters.length - 1} onPress={audio.nextChapter} style={[styles.control, chapterPosition >= audio.chapters.length - 1 && styles.disabled]}><Text style={[styles.previous, { color: palette.text }]}>{'\u25B6|'}</Text></Pressable>
          <Pressable accessibilityLabel="Forward 30 seconds" accessibilityRole="button" onPress={() => audio.seekBy(30)} style={styles.control}><Text style={[styles.skip, { color: palette.text }]}>{'\u21B7'}</Text><Text style={[styles.skipLabel, { color: palette.text }]}>30</Text></Pressable>
        </View>

        <View style={[styles.tools, { borderColor: palette.line + '80' }]}>
          <Tool label={`${audio.playbackRate}×`} caption="SPEED" accessibilityLabel="Narration speed" action={() => setPanel('speed')} />
          <Tool label="☷" caption={`${audio.chapters.length ? chapterPosition + 1 : 0} / ${audio.chapters.length}`} accessibilityLabel="Chapters" action={() => setPanel('chapters')} />
          <Tool label="◷" caption={audio.sleepEndsAt ? 'TIMER ON' : 'SLEEP'} accessibilityLabel="Sleep timer" action={() => setPanel('sleep')} />
          <Tool label="◇" caption={`${bookmarks.length} MARKS`} accessibilityLabel="Bookmarks" action={() => setPanel('bookmarks')} />
        </View>
        </View>
      </ScrollView>
    </SafeAreaView>

    <Modal transparent animationType={reducedMotion ? 'none' : 'slide'} visible={panel !== null} onRequestClose={() => setPanel(null)}>
      <Pressable accessible={false} style={styles.scrim} onPress={() => setPanel(null)} />
      <SafeAreaView edges={['bottom', 'left', 'right']} accessibilityViewIsModal style={[styles.sheet, { backgroundColor: palette.surfaceStrong }]}>
        <View style={[styles.handle, { backgroundColor: palette.line }]} />
        <View style={styles.sheetHeader}>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: palette.text }]}>{panel === 'chapters' ? 'Chapters' : panel === 'speed' ? 'Narration speed' : panel === 'bookmarks' ? 'Bookmarks' : 'Sleep timer'}</Text>
          <Pressable accessibilityLabel="Close player options" onPress={() => setPanel(null)} style={styles.sheetClose}><Text style={{ color: palette.text, fontSize: 22 }}>×</Text></Pressable>
        </View>
        {panel === 'chapters' ? (
          <FlatList data={audio.chapters} keyExtractor={item => String(item.index)} extraData={audio.chapterIndex} initialNumToRender={12} contentContainerStyle={styles.list} renderItem={({ item, index }) => (
            <Pressable accessibilityLabel={`Play ${item.title}`} accessibilityState={{ selected: item.index === audio.chapterIndex }} key={item.index} onPress={() => { audio.selectChapter(item.index); setPanel(null); }} style={[styles.row, { borderBottomColor: palette.line }]}>
              <Text style={[styles.number, { color: item.index === audio.chapterIndex ? palette.accent : palette.muted }]}>{String(index + 1).padStart(2, '0')}</Text>
              <Text style={[styles.rowTitle, { color: item.index === audio.chapterIndex ? palette.text : palette.muted }]}>{item.title}</Text>
            </Pressable>
          )} />
        ) : panel === 'bookmarks' ? (
          <ScrollView contentContainerStyle={styles.list}>
            <Pressable onPress={() => void toggleBookmark()} style={[styles.addBookmark, { backgroundColor: palette.accentSoft, borderColor: palette.line }]}>
              <Text style={[styles.optionText, { color: palette.text }]}>{currentBookmark ? 'REMOVE CURRENT BOOKMARK' : 'BOOKMARK CURRENT POSITION'}</Text>
            </Pressable>
            {bookmarkError ? <Text style={[styles.bookmarkError, { color: palette.danger }]}>{bookmarkError}</Text> : null}
            {!bookmarks.length ? <Text style={[styles.emptyBookmarks, { color: palette.muted }]}>No saved listening positions yet.</Text> : bookmarks.map((bookmark) => (
              <View key={bookmark.id} style={[styles.bookmarkRow, { borderBottomColor: palette.line }]}>
                <Pressable accessibilityLabel={`Open ${bookmark.label}`} onPress={() => openBookmark(bookmark)} style={styles.bookmarkOpen}>
                  <Text numberOfLines={2} style={[styles.rowTitle, { color: palette.text }]}>{bookmark.label}</Text>
                </Pressable>
                <Pressable accessibilityLabel={`Delete ${bookmark.label}`} onPress={() => void removeBookmark(bookmark)} style={styles.bookmarkDelete}>
                  <Text style={[styles.optionText, { color: palette.danger }]}>DELETE</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.options}>
            {(panel === 'speed' ? rates : timers).map((value) => (
              <Pressable key={value} accessibilityState={{ selected: panel === 'speed' && audio.playbackRate === value }} onPress={() => { if (panel === 'speed') audio.setPlaybackRate(value); else audio.setSleepTimer(value); setPanel(null); }} style={[styles.option, { borderColor: palette.line, backgroundColor: panel === 'speed' && audio.playbackRate === value ? palette.accentSoft : palette.surface }]}>
                <Text style={[styles.optionText, { color: palette.text }]}>{panel === 'speed' ? `${value}×` : `${value} min`}</Text>
              </Pressable>
            ))}
            {panel === 'sleep' && audio.sleepEndsAt ? <Pressable onPress={() => { audio.setSleepTimer(null); setPanel(null); }} style={styles.cancel}><Text style={[styles.optionText, { color: palette.danger }]}>TURN TIMER OFF</Text></Pressable> : null}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' }, safe: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', minHeight: 56, paddingHorizontal: 14 },
  disabled: { opacity: .35 },
  iconButton: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 }, icon: { fontSize: 17 },
  headerCopy: { alignItems: 'center', flex: 1, minWidth: 0, paddingHorizontal: 10 }, overline: { fontFamily: typography.label, fontSize: 11, fontWeight: '800', letterSpacing: 2.1 },
  headerTitle: { fontFamily: typography.body, fontSize: 13, marginTop: 4, maxWidth: '100%' },
  body: { alignItems: 'center', width: '100%', maxWidth: 480, alignSelf: 'center', paddingBottom: 24, paddingHorizontal: 20, paddingTop: 16 },
  playerSurface: { width: '100%', paddingHorizontal: 10, paddingTop: 22, paddingBottom: 10, marginTop: 24, borderRadius: 24 },
  coverStage: { aspectRatio: 1, borderRadius: 8, borderWidth: 1, elevation: 24, padding: 5, shadowOffset: { width: 0, height: 18 }, shadowOpacity: .48, shadowRadius: 24, width: '57%' },
  coverEdge: { bottom: -8, height: 10, left: 10, opacity: .7, position: 'absolute', right: -6 }, cover: { borderRadius: 4, height: '100%', width: '100%' },
  coverFinish: { ...StyleSheet.absoluteFill, borderRadius: 4, margin: 5 },
  title: { fontFamily: typography.display, fontSize: 27, lineHeight: 32, textAlign: 'center' }, chapter: { fontFamily: typography.body, fontSize: 13, lineHeight: 20, marginTop: 7, textAlign: 'center' },
  retryAudio: { borderWidth: 1, marginTop: 12, paddingHorizontal: 20, paddingVertical: 10 },
  controls: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: 17, width: '100%' }, control: { alignItems: 'center', height: 48, justifyContent: 'center', width: 48 },
  skip: { fontSize: 24, lineHeight: 25 }, skipLabel: { fontFamily: typography.label, fontSize: 10, lineHeight: 13 }, previous: { fontSize: 15 },
  play: { alignItems: 'center', borderRadius: 32, elevation: 6, height: 64, justifyContent: 'center', shadowOffset: { width: 0, height: 5 }, shadowOpacity: .18, shadowRadius: 10, width: 64 }, playText: { fontSize: 24 },
  tools: { flexDirection: 'row', gap: 7, justifyContent: 'center', marginTop: 22, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, width: '100%' }, tool: { minWidth: 0, alignItems: 'center', flex: 1, minHeight: 58, paddingVertical: 9 },
  toolIcon: { fontFamily: typography.body, fontSize: 15 }, toolLabel: { fontFamily: typography.label, fontSize: 10, letterSpacing: .3, marginTop: 6, textAlign: 'center' },
  scrim: { backgroundColor: 'rgba(0,0,0,.68)', flex: 1 }, sheet: { width: '100%', maxWidth: 640, alignSelf: 'center', borderTopLeftRadius: 28, borderTopRightRadius: 28, bottom: 0, maxHeight: '76%', paddingHorizontal: 22, paddingTop: 10, position: 'absolute' },
  handle: { alignSelf: 'center', borderRadius: 2, height: 4, width: 40 }, sheetHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }, sheetClose: { height: 48, width: 48, alignItems: 'center', justifyContent: 'center' }, sheetTitle: { flex: 1, fontFamily: typography.display, fontSize: 27, paddingVertical: 10 }, list: { paddingBottom: 28, paddingTop: 12 },
  row: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 58 }, number: { fontFamily: typography.label, fontSize: 11, width: 40 }, rowTitle: { flex: 1, fontFamily: typography.body, fontSize: 15 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingBottom: 30, paddingTop: 18 }, option: { flexGrow: 1, flexBasis: '28%', alignItems: 'center', borderRadius: 14, borderWidth: 1, justifyContent: 'center', minHeight: 52, paddingHorizontal: 10, paddingVertical: 14 }, optionText: { fontFamily: typography.label, fontSize: 12, fontWeight: '700', textAlign: 'center' }, cancel: { alignItems: 'center', paddingVertical: 18, width: '100%' },
  addBookmark: { alignItems: 'center', borderRadius: 14, borderWidth: 1, justifyContent: 'center', minHeight: 52, marginBottom: 12, paddingHorizontal: 12 },
  bookmarkError: { fontFamily: typography.body, fontSize: 13, marginBottom: 12 }, emptyBookmarks: { fontFamily: typography.body, fontSize: 15, paddingVertical: 20 },
  bookmarkRow: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 64 }, bookmarkOpen: { flex: 1, paddingVertical: 12 }, bookmarkDelete: { paddingHorizontal: 10, paddingVertical: 18 },
});
