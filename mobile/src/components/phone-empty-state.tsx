import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { useSanctumTheme } from '@/providers/theme-provider';

export function PhoneEmptyState({ connected, searching = false, filtered = false, onReset }: {
  connected: boolean; searching?: boolean; filtered?: boolean; onReset?: () => void;
}) {
  const { palette } = useSanctumTheme();
  return <View style={[styles.panel, { backgroundColor: palette.surface + 'E6', borderColor: palette.line }]}>
    <Text style={[styles.mark, { color: palette.accent }]}>{searching ? '\u2315' : '\u25a4'}</Text>
    <Text style={[styles.title, { color: palette.text }]}>{searching ? 'No titles found' : filtered ? 'Nothing on this shelf yet' : connected ? 'Your collection starts on desktop' : 'Your library, wherever you go'}</Text>
    <Text style={[styles.copy, { color: palette.muted }]}>{searching ? 'Try another title or author.' : filtered ? 'Choose another format or filter to see more of your library.' : connected ? 'Add books, light novels, manhwa or audiobooks in Sanctum on your computer. Keep it open until the files sync, then pull down to refresh here.' : 'Connect your desktop account to bring your books, light novels, manhwa, audiobooks and saved place to this phone.'}</Text>
    {(!connected || onReset) && <Pressable accessibilityRole="button" onPress={onReset || (() => router.replace('/settings'))} style={[styles.action, { backgroundColor: palette.accent }]}>
      <Text style={styles.actionText}>{onReset ? 'Clear filters' : 'Connect library'}</Text>
    </Pressable>}
  </View>;
}
const styles = StyleSheet.create({ panel: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 24, alignItems: 'center', marginVertical: 20, gap: 13 }, mark: { fontSize: 32 }, title: { fontSize: 23, fontFamily: 'serif', textAlign: 'center' }, copy: { fontSize: 14, lineHeight: 22, textAlign: 'center', maxWidth: 400 }, action: { minHeight: 48, borderRadius: 24, justifyContent: 'center', paddingHorizontal: 24, marginTop: 5 }, actionText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' } });
