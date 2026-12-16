import { router, useFocusEffect } from 'expo-router';
import { PropsWithChildren, useCallback } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BrandMark } from '@/components/brand-mark';
import { DesktopWallpaper } from '@/components/desktop-wallpaper';
import { MiniPlayer } from '@/components/mini-player';
import { NavigationIcon } from '@/components/navigation-icon';
import { Pressable } from '@/components/ui-pressable';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';

export type PhoneTab = 'home' | 'library' | 'search' | 'settings';
const tabs = [
  { key: 'home', label: 'Home', route: '/' },
  { key: 'library', label: 'Library', route: '/library' },
  { key: 'search', label: 'Search', route: '/search' },
  { key: 'settings', label: 'Settings', route: '/settings' },
] as const;
export function PhoneShell({ tab, children }: PropsWithChildren<{ tab: PhoneTab }>) {
  const { palette } = useSanctumTheme();
  const { session, needsSignIn } = useSession();
  useFocusEffect(useCallback(() => {
    if (tab === 'home') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { router.replace('/'); return true; });
    return () => listener.remove();
  }, [tab]));
  return <View style={[styles.screen, { backgroundColor: palette.background }]}>
    <DesktopWallpaper scene={tab} />
    <SafeAreaView style={styles.screen}>
    <View style={styles.header}><BrandMark />
      <Pressable accessibilityRole="button" accessibilityLabel="Open device sync settings" onPress={() => router.replace('/settings')} style={styles.connection}>
        <View style={[styles.dot, { backgroundColor: session && !needsSignIn ? palette.accent : palette.faint }]} />
        <Text style={[styles.connectionText, { color: palette.muted }]}>{!session ? 'Connect library' : needsSignIn ? 'Reconnect' : 'My library'}</Text>
      </Pressable>
    </View>
    <View style={styles.body}>{children}</View>
    <MiniPlayer onOpen={id => router.push({ pathname: '/book/[id]', params: { id, play: '1' } })} />
    <View accessibilityRole="tablist" style={[styles.navigation, { borderColor: palette.line, backgroundColor: palette.background + 'E6' }]}>
      {tabs.map(item => <Pressable key={item.key} accessibilityRole="tab" accessibilityLabel={item.label} accessibilityState={{ selected: tab === item.key }}
        onPress={() => { if (tab !== item.key) router.replace(item.route); }} style={styles.tab}>
        <View style={[styles.iconPill, { backgroundColor: tab === item.key ? palette.accentSoft : 'transparent' }]}><NavigationIcon name={item.key} color={tab === item.key ? palette.accent : palette.muted} /></View>
        <Text style={[styles.label, { color: tab === item.key ? palette.text : palette.muted }]}>{item.label}</Text>
      </Pressable>)}
    </View>
    </SafeAreaView>
  </View>;
}
const styles = StyleSheet.create({
  screen: { flex: 1 }, body: { flex: 1 }, header: { minHeight: 54, paddingHorizontal: 22, gap: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  connection: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 7 }, dot: { width: 5, height: 5, borderRadius: 3 }, connectionText: { fontSize: 12 },
  navigation: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth }, tab: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, paddingTop: 5, paddingBottom: 7, minHeight: 62, gap: 3 },
  iconPill: { width: 48, height: 30, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, label: { fontSize: 11, fontWeight: '600' },
});
