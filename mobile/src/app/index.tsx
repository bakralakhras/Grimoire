import { router } from 'expo-router';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { LibraryCoverCard } from '@/components/library-cover-card';
import { CoverArtwork } from '@/components/cover-artwork';
import { PhoneEmptyState } from '@/components/phone-empty-state';
import { PhoneShell } from '@/components/phone-shell';
import { Pressable } from '@/components/ui-pressable';
import { useLiveLibrary } from '@/hooks/use-live-library';
import { AudioFilter, continueListening } from '@/lib/audiobook-library';
import { LibraryKind, continueReading, mediaKindLabel, selectLibrary } from '@/lib/library-collection';
import { progressLabel, progressPercent } from '@/lib/library-presentation';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { homeHeroHeight } from '@/theme/sanctum';
import { MobileBook } from '@/types/sanctum';

export default function HomeScreen() {
  const { session } = useSession();
  const { palette } = useSanctumTheme();
  const { height } = useWindowDimensions();
  const library = useLiveLibrary(session?.user.id);
  const books = selectLibrary(library.books);
  const continuing = continueListening(books);
  const featured = continuing[0];
  const reading = continueReading(books);
  const open = (book: MobileBook, play = false) => router.push({ pathname: '/book/[id]', params: { id: book.id, ...(play ? { play: '1' } : {}) } });
  const shelf = (title: string, items: MobileBook[], filter: AudioFilter = 'all', kind: LibraryKind = 'all') => items.length ? <View style={styles.section}>
    <View style={styles.sectionHeader}><Text style={[styles.sectionTitle, { color: palette.text }]}>{title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`See all ${title.toLowerCase()}`} onPress={() => router.replace({ pathname: '/library', params: { filter, kind } })} style={styles.seeAll}><Text style={{ color: palette.accent, fontSize: 13 }}>See all</Text></Pressable></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shelf}>{items.slice(0, 10).map(book => <LibraryCoverCard key={book.id} book={book} width={152} onPress={() => open(book)} />)}</ScrollView>
  </View> : null;
  const resumeCard = (book: MobileBook, title: string) => <View style={{ marginBottom: 20 }}>
    <Text style={[styles.sectionTitle, { color: palette.text, marginBottom: 12 }]}>{title}</Text>
    <View style={[styles.continue, { backgroundColor: palette.surfaceStrong + 'F2', borderColor: palette.line + '80' }]}>
      <View style={styles.continueRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${book.title}`} onPress={() => open(book)} style={styles.continueInfo}>
          <CoverArtwork uri={book.coverUri} title={book.title} fit={book.kind === 'audiobook' ? 'cover' : 'contain'} style={[styles.continueCover, { width: book.kind === 'audiobook' ? 64 : 46 }]} />
          <View style={styles.continueCopy}><Text numberOfLines={2} style={[styles.continueTitle, { color: palette.text }]}>{book.title}</Text><Text numberOfLines={1} style={[styles.author, { color: palette.muted }]}>{book.creator}</Text></View>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Resume ${book.title}`} onPress={() => open(book, true)} style={[styles.resume, { backgroundColor: palette.accent }]}><Text style={styles.resumeText}>{book.kind === 'audiobook' ? '\u25b6' : '\u2192'}</Text></Pressable>
      </View>
      <View style={styles.resumeRow}><Text style={[styles.chapter, { color: palette.muted }]}>{mediaKindLabel(book.kind)}</Text><Text style={{ color: palette.muted, fontSize: 12 }}>{progressLabel(book)}</Text></View>
      <View style={[styles.rail, { backgroundColor: palette.line }]}><View style={{ height: 2, backgroundColor: palette.accent, width: `${progressPercent(book)}%` }} /></View>
    </View>
  </View>;
  return <PhoneShell tab="home"><ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(session) && library.refreshing} onRefresh={library.refresh} tintColor={palette.accent} colors={[palette.accent]} />}>
    <View style={[styles.hero, { minHeight: homeHeroHeight(height) }]}>
      <Text style={[styles.eyebrow, { color: palette.muted }]}>YOUR STORIES, WITH YOU</Text>
      <Text accessibilityRole="header" style={[styles.heroTitle, { color: palette.text, fontSize: height < 700 ? 30 : 36, lineHeight: height < 700 ? 35 : 41 }]}>A little further{'\n'}into the story.</Text>
    </View>
    <View style={styles.inset}>
      {library.warning && session ? <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: palette.muted, borderColor: palette.line }]}>{library.warning}</Text> : null}
      {reading[0] ? resumeCard(reading[0], 'Continue reading') : null}
      {featured ? resumeCard(featured, 'Continue listening') : null}
      {!books.length ? session && library.refreshing ? <View style={styles.loading}><ActivityIndicator color={palette.accent} /><Text style={{ color: palette.muted }}>Opening your library…</Text></View> : <PhoneEmptyState connected={Boolean(session)} /> : null}
    </View>
    {shelf('Pick up where you left off', [...reading.slice(1), ...continuing.slice(1)], 'in_progress')}
    {shelf('Recently added', books)}
    {shelf('Books & light novels', selectLibrary(books, { kind: 'book' }), 'all', 'book')}
    {shelf('Manhwa & manga', selectLibrary(books, { kind: 'manhwa' }), 'all', 'manhwa')}
    {shelf('Audiobooks', selectLibrary(books, { kind: 'audiobook' }), 'all', 'audiobook')}
    {shelf('Your favorites', selectLibrary(books, { filter: 'favorites' }), 'favorites')}
    <Text style={[styles.footer, { color: palette.muted }]}>GOOD STORIES GO WITH YOU.</Text>
  </ScrollView></PhoneShell>;
}
const styles = StyleSheet.create({
  content: { paddingBottom: 24, maxWidth: 900, width: '100%', alignSelf: 'center' }, hero: { paddingHorizontal: 24, paddingTop: 22, paddingBottom: 28, justifyContent: 'flex-end' }, eyebrow: { fontSize: 10, fontWeight: '600', letterSpacing: 1.6, lineHeight: 17 }, heroTitle: { fontFamily: 'serif', fontSize: 36, lineHeight: 41, marginTop: 12, maxWidth: 360 }, inset: { paddingHorizontal: 22 }, notice: { fontSize: 13, lineHeight: 20, paddingVertical: 14, marginBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  continue: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 16 }, continueRow: { flexDirection: 'row', alignItems: 'center', gap: 12 }, continueInfo: { flex: 1, flexDirection: 'row', gap: 12, minWidth: 0 }, continueCover: { width: 64, height: 64, borderRadius: 7 }, continueCopy: { flex: 1, minWidth: 0, justifyContent: 'center' }, continueTitle: { fontSize: 17, fontWeight: '600', lineHeight: 22 }, author: { fontSize: 13, marginTop: 5 }, chapter: { fontSize: 12 }, rail: { height: 2, borderRadius: 2, overflow: 'hidden', marginTop: 14 }, resumeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginTop: 14 }, resume: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center' }, resumeText: { color: '#FFFFFF', fontSize: 19, marginLeft: 2 },
  section: { marginTop: 22 }, sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 22 }, sectionTitle: { fontFamily: 'serif', fontSize: 23 }, seeAll: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 }, shelf: { paddingHorizontal: 22, gap: 16, paddingTop: 7, paddingBottom: 8 }, loading: { alignItems: 'center', gap: 12, padding: 32 }, footer: { fontSize: 9, letterSpacing: 2, textAlign: 'center', marginTop: 32, marginBottom: 8 },
});
