import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

// Keep failed and missing artwork intentional, without hiding the title.
export function CoverArtwork({ uri, title, style, fit = 'cover' }: {
  uri?: string | null;
  title: string;
  style?: StyleProp<ViewStyle>;
  fit?: 'cover' | 'contain';
}) {
  const { palette } = useSanctumTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  return <View style={[{ backgroundColor: palette.surfaceStrong, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
    <Text accessible={false} style={{ color: palette.muted, fontFamily: typography.display, fontSize: 30 }}>{title.trim().slice(0, 1).toUpperCase() || 'S'}</Text>
    {uri && failedUri !== uri ? <Image accessible={false} source={{ uri }} recyclingKey={uri} cachePolicy="disk" contentFit={fit} onError={() => setFailedUri(uri)} style={StyleSheet.absoluteFill} /> : null}
  </View>;
}
