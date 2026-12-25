import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import {
  ImageBackground,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandMark } from '@/components/brand-mark';
import { ThemeToggle } from '@/components/theme-toggle';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

const realms = [
  { number: '01', name: 'BOOKS', detail: 'THE WRITTEN WORD', route: '/archive?kind=book', active: true },
  { number: '02', name: 'AUDIO', detail: 'THE LIVING VOICE', route: '/archive?kind=audiobook', active: true },
  { number: '03', name: 'SCREEN', detail: 'SEALED', active: false, sealed: true },
  { number: '04', name: 'MANHWA', detail: 'THE PANELS', route: '/archive?kind=manhwa', active: true },
] as const;

export function ThresholdScreen() {
  const { mode, palette } = useSanctumTheme();
  const background =
    mode === 'nocturne'
      ? require('../../assets/sanctum-nocturne-florals-v1.png')
      : require('../../assets/sanctum-ethereal-lilies-v1.png');

  return (
    <ImageBackground source={background} resizeMode="cover" style={styles.background}>
      <LinearGradient
        colors={
          mode === 'nocturne'
            ? ['rgba(5,5,6,0.15)', 'rgba(5,5,6,0.82)', '#050506']
            : ['rgba(234,240,247,0.05)', 'rgba(234,240,247,0.78)', '#EAF0F7']
        }
        locations={[0, 0.56, 1]}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.safe}>
        <View style={styles.topline}>
          <BrandMark />
          <ThemeToggle />
        </View>

        <View style={styles.hero}>
          <Text style={[styles.kicker, { color: palette.muted }]}>
            A PRIVATE ARCHIVE OF EVERYTHING THAT MOVES YOU
          </Text>
          <Text style={[styles.title, { color: palette.text }]}>SANCTUM</Text>
          <View style={styles.mottoRow}>
            <View style={[styles.mottoLine, { backgroundColor: palette.accent }]} />
            <Text style={[styles.motto, { color: palette.muted }]}>
              Every story leaves a mark.{'\n'}Choose the form it takes.
            </Text>
          </View>
        </View>

        <View style={styles.realms}>
          {realms.map((realm) => (
            <Pressable
              accessibilityRole="button"
              disabled={!realm.active}
              key={realm.number}
              onPress={() => {
                if ('route' in realm) router.push(realm.route as never);
              }}
              style={({ pressed }) => [
                styles.realm,
                {
                  borderBottomColor: realm.active ? palette.accent : palette.line,
                  opacity: realm.active ? 1 : 0.52,
                },
                pressed && styles.realmPressed,
              ]}
            >
              <Text style={[styles.realmNumber, { color: palette.accent }]}>
                {realm.number}
              </Text>
              <View style={styles.realmCopy}>
                <Text style={[styles.realmName, { color: palette.text }]}>{realm.name}</Text>
                <Text style={[styles.realmDetail, { color: palette.muted }]}>
                  {realm.detail}
                </Text>
              </View>
              <Text style={[styles.realmGlyph, { color: palette.accent }]}>
                {'sealed' in realm && realm.sealed ? '╳' : '◇'}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: palette.faint }]}>
            ANDROID PASSAGE / 01
          </Text>
          <View style={[styles.footerLine, { backgroundColor: palette.line }]} />
          <Text style={[styles.footerText, { color: palette.faint }]}>
            THE ARCHIVE NEVER FORGETS
          </Text>
        </View>
      </SafeAreaView>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  background: {
    flex: 1,
    overflow: 'hidden',
    width: '100%',
  },
  safe: {
    flex: 1,
    paddingHorizontal: 22,
  },
  topline: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  hero: {
    flex: 1,
    justifyContent: 'center',
    paddingTop: 28,
  },
  kicker: {
    fontFamily: typography.label,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2.5,
    maxWidth: 280,
  },
  title: {
    fontFamily: typography.label,
    fontSize: 52,
    fontWeight: '800',
    letterSpacing: -3,
    marginLeft: -3,
    marginTop: 13,
  },
  mottoRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 13,
    marginTop: 11,
  },
  mottoLine: {
    height: 1,
    marginTop: 9,
    width: 30,
  },
  motto: {
    fontFamily: typography.body,
    fontSize: 16,
    fontStyle: 'italic',
    lineHeight: 22,
  },
  realms: {
    marginBottom: 30,
  },
  realm: {
    alignItems: 'center',
    borderBottomWidth: 1,
    flexDirection: 'row',
    minHeight: 64,
  },
  realmPressed: {
    opacity: 0.58,
  },
  realmNumber: {
    fontFamily: typography.label,
    fontSize: 11,
    width: 38,
  },
  realmCopy: {
    flex: 1,
  },
  realmName: {
    fontFamily: typography.label,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2.4,
  },
  realmDetail: {
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 1.5,
    marginTop: 4,
  },
  realmGlyph: {
    fontSize: 14,
  },
  footer: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingBottom: 7,
  },
  footerLine: {
    flex: 1,
    height: 1,
  },
  footerText: {
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 1.2,
  },
});
