import { CoverArtwork } from '@/components/cover-artwork';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';

import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';
import { availabilityLabel, progressLabel } from '@/lib/library-presentation';
import { MobileBook } from '@/types/sanctum';

type BookCardProps = {
  book: MobileBook;
  index: number;
  width: number;
  onPress: () => void;
};


export function BookCard({ book, index, onPress, width }: BookCardProps) {
  const { palette } = useSanctumTheme();
  const offset = 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${book.title}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.shell,
        { marginTop: offset, width },
        pressed && styles.pressed,
      ]}
    >
      <View
        style={[
          styles.coverFrame,
          {
            backgroundColor: palette.surfaceStrong,
            shadowColor: palette.shadow,
          },
        ]}
      >
        <CoverArtwork uri={book.coverUri} title={book.title} style={styles.cover} fit="contain" />
        <LinearGradient
          colors={['transparent', 'rgba(0,0,0,0.16)']}
          locations={[0.56, 1]}
          style={styles.coverShade}
        />
        <Text style={styles.sequence}>{String(index + 1).padStart(2, '0')}</Text>
        {book.favorite && <Text style={styles.favorite}>◆</Text>}
      </View>

      <View style={styles.meta}>
        <Text numberOfLines={3} style={[styles.title, { color: palette.text }]}>
          {book.title}
        </Text>
        <View style={styles.metaLine}>
          <Text style={[styles.progress, { color: palette.accent }]}>
            {progressLabel(book)}
          </Text>

          <Text numberOfLines={1} style={[styles.creator, { color: palette.muted }]}>
            {book.creator}
          </Text>
        </View>
        <Text style={[styles.creator, { color: palette.muted, marginTop: 5 }]}>{availabilityLabel(book)}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shell: {
    marginBottom: 28,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.985 }],
  },
  coverFrame: {
    aspectRatio: 0.665,
    borderRadius: 7,
    elevation: 3,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
  },
  cover: {
    ...StyleSheet.absoluteFill,
  },
  coverShade: {
    ...StyleSheet.absoluteFill,
  },
  fallback: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  fallbackMark: {
    height: 65,
    opacity: 0.22,
    width: 65,
  },
  fallbackLetter: {
    fontFamily: typography.display,
    fontSize: 46,
    marginTop: -44,
  },
  sequence: {
    color: 'rgba(255,255,255,0.72)',
    fontFamily: typography.label,
    fontSize: 11,
    left: 12,
    letterSpacing: 1,
    position: 'absolute',
    top: 12,
  },
  favorite: {
    color: '#FFFFFF',
    fontSize: 10,
    position: 'absolute',
    right: 12,
    top: 11,
  },
  coverCaption: {
    bottom: 14,
    left: 13,
    position: 'absolute',
    right: 13,
  },
  coverTitle: {
    color: '#FFFFFF',
    fontFamily: typography.display,
    fontSize: 17,
    lineHeight: 20,
  },
  coverCreator: {
    color: 'rgba(255,255,255,0.64)',
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 1.2,
    marginTop: 6,
    textTransform: 'uppercase',
  },
  meta: {
    paddingHorizontal: 3,
    paddingTop: 11,
  },
  title: {
    fontFamily: typography.display,
    fontSize: 17,
  },
  metaLine: {
    alignItems: 'flex-start',
    gap: 5,
    marginTop: 5,
  },
  progress: {
    fontFamily: typography.label,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  dot: {
    borderRadius: 2,
    height: 3,
    width: 3,
  },
  creator: {
    flexShrink: 1,
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
});
