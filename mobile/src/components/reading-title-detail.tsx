import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoverArtwork } from '@/components/cover-artwork';
import { DesktopWallpaper } from '@/components/desktop-wallpaper';
import { LibraryActions } from '@/components/library-actions';
import { Pressable } from '@/components/ui-pressable';
import { hasLibraryStarted } from '@/lib/library-collection';
import { hasContent, progressLabel, progressPercent } from '@/lib/library-presentation';
import { useSanctumTheme } from '@/providers/theme-provider';
import { MobileBook } from '@/types/sanctum';

export function ReadingTitleDetail({ book, notice, onBack, onRead }: {
  book: MobileBook; notice: string | null; onBack: () => void; onRead: () => void;
}) {
  const { palette } = useSanctumTheme();
  const available = hasContent(book);
  const panels = book.kind === 'manhwa';
  const action = !available ? 'Waiting for desktop' : hasLibraryStarted(book) ? 'Resume reading' : 'Start reading';
  return <View style={[styles.screen, { backgroundColor: palette.background }]}>
    <DesktopWallpaper scene="detail" />
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to library" onPress={onBack} style={styles.back}><Text style={{ color: palette.text, fontSize: 15 }}>{'\u2039'}  Library</Text></Pressable>
        <Text style={[styles.eyebrow, { color: palette.muted }]}>{panels ? 'MANHWA & MANGA' : 'BOOKS & LIGHT NOVELS'}</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.coverFrame, { backgroundColor: palette.surfaceStrong }]}><CoverArtwork uri={book.coverUri} title={book.title} fit="contain" style={styles.cover} /></View>
        <View style={[styles.surface, { backgroundColor: palette.background + 'F2' }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{book.title}</Text>
          <Text style={[styles.creator, { color: palette.muted }]}>{book.creator || 'Unknown author'}</Text>
          <Text style={[styles.meta, { color: palette.muted }]}>{panels ? `${book.panelChapters?.filter(chapter => chapter.uri).length || 0} of ${book.totalUnits || book.panelChapters?.length || 0} chapters available · ` : ''}{progressLabel(book)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={action} accessibilityState={{ disabled: !available }} disabled={!available} onPress={onRead}
            style={[styles.primary, { backgroundColor: palette.text, opacity: available ? 1 : .5 }]}><Text style={{ color: palette.background, fontSize: 15, fontWeight: '600' }}>{action}</Text></Pressable>
          {hasLibraryStarted(book) ? <View style={[styles.rail, { backgroundColor: palette.line }]}><View style={{ height: 3, backgroundColor: palette.accent, width: `${progressPercent(book)}%` }} /></View> : null}
          {notice ? <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: palette.accent }]}>{notice}</Text> : null}
          <LibraryActions book={book} />
          {!available ? <Text style={[styles.copy, { color: palette.muted }]}>Keep Sanctum open on your computer until {panels ? 'the downloaded chapters finish' : 'this EPUB finishes'} syncing. Refresh your phone library, then open it here.</Text> : null}
          {available && panels && book.panelChapters?.some(chapter => !chapter.uri) ? <Text style={[styles.copy, { color: palette.muted }]}>Some chapters are still waiting for desktop. Available chapters can be read now.</Text> : null}
          {book.description ? <Text style={[styles.copy, { color: palette.muted }]}>{book.description}</Text> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { paddingHorizontal: 22, minHeight: 56, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  back: { minHeight: 48, justifyContent: 'center' }, eyebrow: { fontSize: 10, letterSpacing: 1.2 }, content: { maxWidth: 720, width: '100%', alignSelf: 'center', paddingTop: 20, paddingBottom: 24 },
  coverFrame: { width: '47%', maxWidth: 220, alignSelf: 'center', aspectRatio: .69, borderRadius: 8, overflow: 'hidden', marginBottom: 24 }, cover: { width: '100%', height: '100%' },
  surface: { paddingHorizontal: 24, paddingTop: 24, paddingBottom: 36 }, title: { fontFamily: 'serif', fontSize: 30, lineHeight: 37, textAlign: 'center' }, creator: { fontSize: 14, textAlign: 'center', marginTop: 10 },
  meta: { fontSize: 12, lineHeight: 20, textAlign: 'center', marginTop: 14 }, primary: { minHeight: 54, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 22, padding: 16 },
  rail: { height: 3, borderRadius: 2, overflow: 'hidden', marginTop: 20 }, copy: { fontSize: 14, lineHeight: 23, marginTop: 24 },
});
