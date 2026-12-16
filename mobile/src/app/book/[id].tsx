import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable } from '@/components/ui-pressable';
import { EpubReader } from '@/components/epub-reader';
import { PanelReader } from '@/components/panel-reader';
import { AudioReader } from '@/components/audio-reader';
import { AudioTitleDetail } from '@/components/audio-title-detail';
import { ReadingTitleDetail } from '@/components/reading-title-detail';
import { subscribeLibrary } from '@/data/library-events';
import { useLiveLibrary } from '@/hooks/use-live-library';
import { readCachedBook, updateCachedReading } from '@/data/database';
import { persistProgress } from '@/data/progress-sync';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { hasContent } from '@/lib/library-presentation';
import { MobileBook } from '@/types/sanctum';

export default function BookDetailScreen() {
  const { id, play } = useLocalSearchParams<{ id: string; play?: string }>();
  const { session } = useSession();
  const { palette } = useSanctumTheme();
  const latestPosition = useRef<{ cfi: string | null; fraction: number } | null>(null);
  const [book, setBook] = useState<MobileBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [reading, setReading] = useState(play === '1');
  const [desktopNotice, setDesktopNotice] = useState<string | null>(null);
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/');
  useLiveLibrary(session?.user.id);
  useEffect(() => subscribeLibrary(snapshot => {
    if (snapshot.userId !== session?.user.id) return;
    const next = snapshot.books.find(item => item.id === id);
    if (!next) { setReading(false); setBook(null); return; }
    if (book?.contentRevision !== next.contentRevision && book) {
      latestPosition.current = null;
      setReading(false);
      setDesktopNotice('Updated from desktop. Open the latest version below.');
    }
    setBook(current => reading && current && current.contentRevision === next.contentRevision ? { ...next, locationCfi: current.locationCfi, fraction: current.fraction, panelChapters: current.panelChapters } : next);
  }), [session?.user.id, id, book, reading]);
  const closeReader = () => {
    setReading(false);
    if (session?.user.id && id) void readCachedBook(session.user.id, id).then(cached => {
      if (cached) setBook(cached);
    });
  };

  useEffect(() => {
    if (!session?.user.id) {
      setBook(null);
      setLoading(false);
      router.replace('/');
      return;
    }
    if (!id) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setBook(null);
    latestPosition.current = null;
    setReading(play === '1');
    void readCachedBook(session.user.id, id)
      .then((cachedBook) => {
        if (active) setBook(cachedBook);
      })
      .catch(() => {
        if (active) setBook(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, play, session?.user.id]);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: palette.background }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  if (!book) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: palette.background }]}>
        <Text style={[styles.missing, { color: palette.text }]}>This volume is not cached.</Text>
        <Pressable onPress={goBack} style={styles.returnButton}>
          <Text style={[styles.returnText, { color: palette.accent }]}>RETURN TO THE ARCHIVE</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (reading && book.kind === 'audiobook' && hasContent(book)) {
    return (
      <AudioReader
        book={book}
        onClose={closeReader}
      />
    );
  }

  if (reading && book.kind === 'manhwa' && hasContent(book)) return <PanelReader book={book} onClose={() => {
    setReading(false);
    if (session?.user.id) void readCachedBook(session.user.id, book.id).then(cached => { if (cached) setBook(cached); });
  }} />;

  if (book.kind === 'audiobook') {
    return <AudioTitleDetail book={book} onBack={goBack} onPlay={() => setReading(true)} />;
  }

  if (reading && book.kind === 'book' && hasContent(book)) {
    return (
      <EpubReader
        assetUpdatedAt={book.mediaUpdatedAt}
        contentRevision={book.contentRevision}
        initialCfi={book.locationCfi}
        mediaId={book.id}
        onClose={() => {
          if (latestPosition.current) setBook({ ...book, locationCfi: latestPosition.current.cfi, fraction: latestPosition.current.fraction, overallFraction: latestPosition.current.fraction, completed: latestPosition.current.fraction >= .999, status: latestPosition.current.fraction >= .999 ? 'completed' : 'in_progress' });
          setReading(false);
        }}
        onProgress={(cfi, fraction) => {
          if (!session?.user.id) return;
          latestPosition.current = { cfi, fraction };
          void updateCachedReading(session.user.id, book.id, cfi, fraction);
          void persistProgress(session.user.id, {
            mediaId: book.id,
            unitIndex: book.unitIndex,
            positionMs: 0,
            locationCfi: cfi,
            fraction,
            playbackRate: 1,
            completed: fraction >= 0.999,
            clientUpdatedAt: new Date().toISOString(),
            metadata: { reader: 'sanctum-android', contentRevision: book.contentRevision },
          });
        }}
        publicationUri={book.mediaUri}
        publicationAsset={book.publicationAsset}
        title={book.title}
      />
    );
  }


  return <ReadingTitleDetail book={book} notice={desktopNotice} onBack={goBack} onRead={() => setReading(true)} />;
}
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 18 },
  missing: { fontFamily: 'serif', fontSize: 22, textAlign: 'center' },
  returnButton: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  returnText: { fontSize: 12, letterSpacing: 1 },
});
