import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

type BrandMarkProps = {
  compact?: boolean;
};

export function BrandMark({ compact = false }: BrandMarkProps) {
  const { palette } = useSanctumTheme();

  return (
    <View style={styles.row}>
      <Image
        source={require('../../assets/sanctum-mark-256.png')}
        style={[styles.mark, compact && styles.markCompact]}
        contentFit="contain"
      />
      {!compact && (
        <Text style={[styles.wordmark, { color: palette.text }]}>SANCTUM</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  mark: {
    height: 34,
    width: 34,
  },
  markCompact: {
    height: 28,
    width: 28,
  },
  wordmark: {
    fontFamily: typography.label,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 4,
  },
});
