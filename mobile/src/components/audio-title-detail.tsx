import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CoverArtwork } from '@/components/cover-artwork';
import { DesktopWallpaper } from '@/components/desktop-wallpaper';
import { LibraryActions } from '@/components/library-actions';
import { Pressable } from '@/components/ui-pressable';
import { hasContent, progressPercent } from '@/lib/library-presentation';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';
import { MobileBook } from '@/types/sanctum';

export function AudioTitleDetail({ book, onBack, onPlay }: { book: MobileBook; onBack: () => void; onPlay: () => void }) {
  const { palette } = useSanctumTheme();
  const available = hasContent(book);
  const total = new Set(book.audioTracks.map(track => track.chapterIndex)).size || book.totalUnits;
  const current = Math.min(total, Math.max(1, book.unitIndex + 1));
  const progress = progressPercent(book);
  const started = book.positionMs > 0 || book.unitIndex > 0 || progress > 0 || book.status === 'in_progress';
  const action = !available ? 'Waiting for desktop' : started ? 'Resume listening' : 'Start listening';

  return <View style={[styles.screen, { backgroundColor: palette.background }]}>
    <DesktopWallpaper scene="detail" />
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Back to audio library" onPress={onBack} style={styles.back}>
          <Text style={[styles.backText, { color: palette.text }]}>{'\u2039'}  Library</Text>
        </Pressable>
        <Text style={[styles.eyebrow, { color: palette.muted }]}>AUDIOBOOK</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.coverFrame, { backgroundColor: palette.surfaceStrong, shadowColor: palette.shadow }]}>
          <CoverArtwork uri={book.coverUri} title={book.title} style={styles.cover} />
        </View>
        <View style={[styles.readingSurface, { backgroundColor: palette.background + 'F2' }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{book.title}</Text>
          <Text style={[styles.creator, { color: palette.muted }]}>{book.creator || 'Unknown author'}</Text>
          <Text style={[styles.progress, { color: palette.muted }]}>
            {total ? `${total} chapters` : 'Chapters will appear after sync'}{book.completed ? ' · Finished' : progress ? ` · ${progress}% listened` : ''}
          </Text>
          <Pressable accessibilityLabel={action} accessibilityState={{ disabled: !available }} disabled={!available} onPress={onPlay}
            style={[styles.primary, { backgroundColor: palette.text, opacity: available ? 1 : .5 }]}>
            <Text style={[styles.primaryText, { color: palette.background }]}>{available ? '\u25b6  ' : ''}{action}</Text>
          </Pressable>
          {started && available ? <Text style={[styles.resume, { color: palette.muted }]}>Pick up at chapter {current}{total ? ` of ${total}` : ''}</Text> : null}
          <LibraryActions book={book} />
          {book.description ? <View style={[styles.about, { borderColor: palette.line + '80' }]}>
            <Text style={[styles.aboutTitle, { color: palette.text }]}>About this audiobook</Text>
            <Text style={[styles.description, { color: palette.muted }]}>{book.description}</Text>
          </View> : null}
          <Text style={[styles.notice, { color: palette.muted }]}>{available
            ? 'Your listening position saves on this phone and syncs when connected.'
            : 'Open Sanctum on desktop and let this audiobook finish publishing, then refresh your mobile library.'}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' }, header: { minHeight: 56, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  back: { minHeight: 48, justifyContent: 'center', paddingRight: 16 }, backText: { fontFamily: typography.body, fontSize: 15 }, eyebrow: { fontSize: 10, letterSpacing: 1.6 },
  content: { alignItems: 'center', paddingBottom: 28, paddingHorizontal: 22, paddingTop: 22, maxWidth: 640, width: '100%', alignSelf: 'center' },
  coverFrame: { aspectRatio: 1, width: '70%', maxWidth: 260, borderRadius: 10, overflow: 'hidden', elevation: 12, shadowOffset: { width: 0, height: 12 }, shadowOpacity: .25, shadowRadius: 18 }, cover: { width: '100%', height: '100%' },
  readingSurface: { width: '100%', borderRadius: 24, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 18, marginTop: 24 },
  title: { fontFamily: typography.display, fontSize: 30, lineHeight: 36, textAlign: 'center' }, creator: { fontFamily: typography.body, fontSize: 15, lineHeight: 22, marginTop: 9, textAlign: 'center' }, progress: { fontSize: 13, lineHeight: 20, marginTop: 12, textAlign: 'center' },
  primary: { minHeight: 54, justifyContent: 'center', alignItems: 'center', borderRadius: 28, paddingHorizontal: 14, paddingVertical: 14, marginTop: 22 }, primaryText: { fontFamily: typography.body, fontSize: 15, fontWeight: '600', textAlign: 'center' }, resume: { fontSize: 12, lineHeight: 19, textAlign: 'center', marginTop: 12 },
  about: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 26, paddingTop: 22 }, aboutTitle: { fontFamily: typography.display, fontSize: 22 }, description: { fontFamily: typography.body, fontSize: 14, lineHeight: 23, marginTop: 10 }, notice: { fontSize: 12, lineHeight: 20, marginTop: 24 },
});
