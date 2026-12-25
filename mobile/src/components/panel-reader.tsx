import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { panelDocument } from '@/reader/panels';
import { persistProgress } from '@/data/progress-sync';
import { updateCachedPanels } from '@/data/database';
import { cachePanelChapter } from '@/data/media-cache';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { MobileBook } from '@/types/sanctum';

export function PanelReader({ book, onClose }: { book: MobileBook; onClose: () => void }) {
  const { session } = useSession();
  const { palette: p } = useSanctumTheme();
  const chapters = book.panelChapters || [];
  const [index, setIndex] = useState(Math.max(0, chapters.findIndex(chapter => chapter.ordinal === book.unitIndex)));
  const [encoded, setEncoded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState(false);
  const [retry, setRetry] = useState(0);
  const chapter = chapters[index];
  const initialFraction = chapter?.ordinal === book.unitIndex ? book.fraction || 0 : 0;
  const latest = useRef(initialFraction);
  const userId = session?.user.id;
  useEffect(() => {
    let active = true;
    setEncoded(null); setError(null); latest.current = initialFraction;
    void (async () => {
      try {
        if (!userId || !chapter) throw new Error('Download a chapter on desktop first, then sync.');
        const target = await cachePanelChapter(userId, book.id, chapter);
        const info = await FileSystem.getInfoAsync(target);
        if (info.exists && info.size > 100 * 1024 * 1024) throw new Error('This chapter is too large for the mobile reader.');
        const value = await FileSystem.readAsStringAsync(target, { encoding: FileSystem.EncodingType.Base64 });
        if (active) setEncoded(value);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : 'Chapter unavailable.'); }
    })();
    return () => { active = false; };
  }, [book.id, chapter, initialFraction, retry, userId]);
  const html = useMemo(() => encoded ? panelDocument(encoded, initialFraction, p.background) : null, [encoded, initialFraction, p.background]);
  const save = async (fraction: number) => {
    if (!userId || !chapter) return;
    latest.current = fraction;
    await updateCachedPanels(userId, book.id, chapter.ordinal, fraction);
    void persistProgress(userId, { mediaId: book.id, unitId: chapter.id, unitIndex: chapter.ordinal, fraction,
      positionMs: 0, locationCfi: null, playbackRate: 1, completed: fraction >= .995 && chapter.ordinal >= book.totalUnits - 1,
      clientUpdatedAt: new Date().toISOString(), metadata: { contentRevision: book.contentRevision, reader: 'sanctum-android', mode: 'webtoon', chapterCompleted: fraction >= .995 },
    });
  };
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (list) setList(false);
      else void save(latest.current).finally(onClose);
      return true;
    });
    return () => listener.remove();
  });
  return <SafeAreaView style={{ flex: 1, backgroundColor: p.background }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, minHeight: 56, borderBottomWidth: 1, borderColor: p.line }}>
      <Pressable accessibilityLabel={list ? 'Close chapter list' : 'Close panel reader'} onPress={() => { if (list) setList(false); else void save(latest.current).finally(onClose); }} style={{ minWidth: 48, minHeight: 48, justifyContent: 'center' }}><Text style={{ color: p.text }}>Close</Text></Pressable>
      <Pressable accessibilityLabel="Chapters" accessibilityState={{ expanded: list }} onPress={() => setList(value => !value)} style={{ padding: 12, flex: 1, minHeight: 48, justifyContent: 'center' }}><Text numberOfLines={1} style={{ color: p.accent, textAlign: 'center' }}>{chapter?.title || 'Chapters'}</Text></Pressable>
      <Pressable accessibilityLabel="Next chapter" disabled={index >= chapters.length - 1} onPress={() => { void save(latest.current); setIndex(value => value + 1); }} style={{ minWidth: 48, minHeight: 48, alignItems: 'flex-end', justifyContent: 'center' }}><Text style={{ color: index >= chapters.length - 1 ? p.muted : p.accent }}>Next</Text></Pressable>
    </View>
    {list ? <ScrollView>{chapters.map((entry, ordinal) => <Pressable key={entry.id} onPress={() => { save(latest.current); setIndex(ordinal); setList(false); }} style={{ padding: 20, borderBottomWidth: 1, borderColor: p.line }}><Text style={{ color: ordinal === index ? p.accent : p.text }}>{entry.title}</Text></Pressable>)}</ScrollView>
      : error ? <View style={{ padding: 24 }}><Text style={{ color: p.muted }}>{error}</Text><Pressable onPress={() => setRetry(value => value + 1)} style={{ paddingVertical: 20 }}><Text style={{ color: p.accent }}>Retry</Text></Pressable></View>
      : html ? <WebView originWhitelist={['*']} source={{ html }} javaScriptEnabled onMessage={event => {
        try { const message = JSON.parse(event.nativeEvent.data); if (message.type === 'progress' && Number.isFinite(message.fraction)) save(Math.max(0, Math.min(1, message.fraction))); if (message.type === 'error') setError(message.message); } catch {}
      }} onShouldStartLoadWithRequest={request => request.url === 'about:blank' || request.url.startsWith('data:')} style={{ flex: 1, backgroundColor: p.background }} />
      : <ActivityIndicator style={{ marginTop: 60 }} color={p.accent} />}
  </SafeAreaView>;
}
