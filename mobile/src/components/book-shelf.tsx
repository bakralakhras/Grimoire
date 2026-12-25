import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';
import { MobileBook } from '@/types/sanctum';

type BookShelfProps = {
  books: MobileBook[];
  shelfIndex: number;
  onOpen: (book: MobileBook) => void;
};

function progressLabel(book: MobileBook) {
  if (book.completed || book.status === 'completed') return 'COMPLETE';
  if (!book.totalUnits) return 'UNOPENED';
  if (book.status === 'unstarted' && !book.fraction) return `${book.totalUnits}`;
  return `${Math.min(book.unitIndex + 1, book.totalUnits)} / ${book.totalUnits}`;
}

export function BookShelf({ books, shelfIndex, onOpen }: BookShelfProps) {
  const { mode, palette } = useSanctumTheme();

  return (
    <View style={styles.shelf}>
      <LinearGradient
        colors={
          mode === 'nocturne'
            ? ['rgba(30,26,24,0.72)', 'rgba(5,5,6,0.04)']
            : ['rgba(127,173,224,0.15)', 'rgba(234,240,247,0.02)']
        }
        style={[StyleSheet.absoluteFill, styles.recess]}
      />
      <View style={styles.books}>
        {books.map((book, index) => (
          <Pressable
            accessibilityLabel={`Open ${book.title}`}
            accessibilityRole="button"
            key={book.id}
            onPress={() => onOpen(book)}
            style={({ pressed }) => [
              styles.book,
              { height: 224 - ((shelfIndex + index) % 3) * 9 },
              pressed && styles.pressed,
            ]}
          >
            {book.shelfCoverUri ? (
              <Image
                cachePolicy="disk"
                contentFit="cover"
                source={{ uri: book.shelfCoverUri }}
                style={StyleSheet.absoluteFill}
                transition={0}
              />
            ) : (
              <LinearGradient
                colors={mode === 'nocturne' ? ['#27232A', '#09090B'] : ['#C8DBEF', '#7FADE0']}
                style={StyleSheet.absoluteFill}
              />
            )}
            <LinearGradient
              colors={['rgba(255,255,255,0.18)', 'transparent', 'rgba(0,0,0,0.35)']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
            {!book.shelfCoverUri && (
              <Text numberOfLines={3} style={styles.fallbackTitle}>{book.title}</Text>
            )}
            <View style={styles.bookFoot}>
              <Text numberOfLines={1} style={styles.progress}>{progressLabel(book)}</Text>
            </View>
          </Pressable>
        ))}
      </View>
      <View style={[styles.lipHighlight, { backgroundColor: palette.accent }]} />
      <View style={[styles.shelfLip, { backgroundColor: palette.surfaceStrong, borderColor: palette.line }]}>
        <Text style={[styles.shelfLabel, { color: palette.muted }]}>
          SHELF {String(shelfIndex + 1).padStart(2, '0')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shelf: {
    height: 292,
    justifyContent: 'flex-end',
    marginBottom: 25,
    overflow: 'hidden',
    paddingHorizontal: 18,
  },
  recess: {
    borderTopLeftRadius: 120,
    borderTopRightRadius: 120,
  },
  books: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  book: {
    borderRadius: 3,
    elevation: 9,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 7 },
    shadowOpacity: 0.34,
    shadowRadius: 8,
    width: 62,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ translateY: -5 }],
  },
  fallbackTitle: {
    color: '#F5F0E8',
    fontFamily: typography.display,
    fontSize: 12,
    left: 8,
    lineHeight: 14,
    position: 'absolute',
    right: 8,
    top: 18,
  },
  bookFoot: {
    backgroundColor: 'rgba(0,0,0,0.52)',
    bottom: 0,
    left: 0,
    paddingHorizontal: 5,
    paddingVertical: 5,
    position: 'absolute',
    right: 0,
  },
  progress: {
    color: 'rgba(255,255,255,0.82)',
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 0.7,
    textAlign: 'center',
  },
  lipHighlight: {
    height: 2,
    opacity: 0.8,
  },
  shelfLip: {
    borderBottomWidth: 1,
    borderTopWidth: 1,
    height: 25,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  shelfLabel: {
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 1.4,
  },
});
