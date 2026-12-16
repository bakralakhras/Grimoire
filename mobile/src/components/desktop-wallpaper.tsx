import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { useSanctumTheme } from '@/providers/theme-provider';
import { homeHeroHeight } from '@/theme/sanctum';

type WallpaperScene = 'home' | 'library' | 'search' | 'settings' | 'player' | 'detail' | 'auth';

// Reserve an image stage above the reading surface, rather than tinting a photo
// uniformly across text and controls. Use the desktop focal point as the base.
export function DesktopWallpaper({ scene = 'home', quiet = false }: { scene?: WallpaperScene; quiet?: boolean }) {
  const { mode, palette, backgroundUri, backgroundCacheKey, backgroundPosition } = useSanctumTheme();
  const { height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const custom = Boolean(backgroundUri && backgroundUri !== failedUri);
  const source = custom ? { uri: backgroundUri!, cacheKey: backgroundCacheKey } : mode === 'nocturne'
    ? require('../../assets/sanctum-nocturne-florals-v1.png')
    : require('../../assets/sanctum-ethereal-lilies-v1.png');
  const position = (value: number) => `${Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 50}%` as `${number}%`;
  const collection = scene === 'library' || scene === 'search';
  const subdued = quiet || scene === 'settings' || scene === 'auth';
  const player = scene === 'player' || scene === 'detail';
  const stageHeight = collection ? Math.min(390, height * .52) : player ? Math.min(560, height * .66)
    : subdued ? height * .72 : homeHeroHeight(height) + 150;
  return <View testID="desktop-wallpaper" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.wallpaper, { backgroundColor: palette.background }]}>
    <View style={[styles.stage, { height: stageHeight }]}>
    <Image testID="desktop-wallpaper-image" source={source} contentFit="cover"
      contentPosition={{ left: position(backgroundPosition.x - (player ? 8 : 0)), top: position(backgroundPosition.y) }}
      cachePolicy="disk" recyclingKey={custom ? backgroundCacheKey || backgroundUri : mode}
      transition={reducedMotion ? 0 : 200} onError={() => { if (custom) setFailedUri(backgroundUri); }} style={StyleSheet.absoluteFill} />
    <LinearGradient colors={subdued
      ? [palette.background + 'B3', palette.background + 'CC', palette.background + 'ED', palette.background]
      : player ? [palette.background + '80', palette.background + '14', palette.background + '26', palette.background]
      : [palette.background + '99', palette.background + '26', palette.background + '33', palette.background]}
      locations={subdued ? [0, .35, .7, 1] : [0, .24, .55, 1]} style={StyleSheet.absoluteFill} />
    <LinearGradient colors={player
      ? [palette.background + '4D', palette.background + '00', palette.background + '1A']
      : [palette.background + 'B3', palette.background + '33', palette.background + '00']}
      start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
    </View>
  </View>;
}
const styles = StyleSheet.create({ wallpaper: { overflow: 'hidden' }, stage: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' } });
