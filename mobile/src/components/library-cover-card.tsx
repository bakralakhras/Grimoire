import { StyleSheet, Text, View } from 'react-native';
import { CoverArtwork } from '@/components/cover-artwork';
import { Pressable } from '@/components/ui-pressable';
import { progressLabel, progressPercent } from '@/lib/library-presentation';
import { mediaKindLabel } from '@/lib/library-collection';
import { useSanctumTheme } from '@/providers/theme-provider';
import { MobileBook } from '@/types/sanctum';

export function LibraryCoverCard({ book, width, onPress }: { book: MobileBook; width: number; onPress: () => void }) {
  const { palette } = useSanctumTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${book.title}`} onPress={onPress} style={{ width, gap: 7 }}>
    <View style={[styles.coverFrame, { aspectRatio: book.kind === 'audiobook' ? 1 : .72, backgroundColor: palette.surfaceStrong, borderColor: palette.line }]}>
      <CoverArtwork uri={book.coverUri || book.shelfCoverUri} title={book.title} style={styles.cover} fit={book.kind === 'audiobook' ? 'cover' : 'contain'} />
      <View style={[styles.rail, { backgroundColor: palette.line }]}><View style={{ height: 3, width: `${progressPercent(book)}%`, backgroundColor: palette.accent }} /></View>
    </View>
    <Text numberOfLines={2} style={[styles.title, { color: palette.text }]}>{book.title}</Text>
    <Text numberOfLines={1} style={[styles.creator, { color: palette.muted }]}>{book.creator || 'Unknown author'}</Text>
    <Text style={[styles.progress, { color: palette.muted }]}>{mediaKindLabel(book.kind)}</Text>
    <Text style={[styles.progress, { color: palette.accent }]}>{progressLabel(book)}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  coverFrame: { aspectRatio: 1, overflow: 'hidden', borderRadius: 10, borderWidth: StyleSheet.hairlineWidth }, cover: { width: '100%', height: '100%' }, rail: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 3 },
  title: { fontSize: 16, fontWeight: '600', lineHeight: 21 }, creator: { fontSize: 12 }, progress: { fontSize: 11, fontWeight: '600' },
});
