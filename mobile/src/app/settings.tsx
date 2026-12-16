import Constants from 'expo-constants';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { BackHandler, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AuthScreen } from '@/components/auth-screen';
import { PhoneShell } from '@/components/phone-shell';
import { Pressable } from '@/components/ui-pressable';
import { useLiveLibrary } from '@/hooks/use-live-library';
import { useSyncHealth } from '@/hooks/use-sync-health';
import { audioCapabilities } from '@/lib/audio-capabilities';
import { selectLibrary } from '@/lib/library-collection';
import { hasContent } from '@/lib/library-presentation';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';

export default function SettingsScreen() {
  const { session, needsSignIn, signOut } = useSession();
  const { palette, mode, syncWarning } = useSanctumTheme();
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const library = useLiveLibrary(session?.user.id);
  const health = useSyncHealth();
  const books = selectLibrary(library.books);
  const ready = books.filter(hasContent).length;
  const capabilities = audioCapabilities(Platform.OS, Constants.executionEnvironment);
  useFocusEffect(useCallback(() => {
    if (!connecting && !disconnecting) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setConnecting(false); setDisconnecting(false); return true; });
    return () => listener.remove();
  }, [connecting, disconnecting]));
  const sync = async () => {
    if (checking) return;
    setChecking(true);
    try { await Promise.all([library.refresh(), health.refresh()]); } finally { setChecking(false); }
  };
  const panel = (title: string, children: React.ReactNode) => <View style={[styles.panel, { backgroundColor: palette.surface + 'E0', borderColor: palette.line }]}><Text style={[styles.panelTitle, { color: palette.text }]}>{title}</Text>{children}</View>;
  const copy = (value: string) => <Text style={[styles.copy, { color: palette.muted }]}>{value}</Text>;
  const button = (label: string, onPress: () => void, danger = false, disabled = false) => <Pressable accessibilityRole="button" accessibilityState={{ disabled, busy: disabled }} disabled={disabled} onPress={onPress} style={[styles.button, { borderColor: palette.line, opacity: disabled ? .6 : 1 }]}><Text style={{ color: danger ? palette.danger : palette.accent, fontSize: 14, fontWeight: '600' }}>{label}</Text></Pressable>;

  if (connecting) return <AuthScreen onCancel={() => setConnecting(false)} cancelLabel="Back to Settings" onSignedIn={() => setConnecting(false)} />;
  return <PhoneShell tab="settings"><ScrollView contentContainerStyle={styles.content}>
    <Text style={[styles.eyebrow, { color: palette.accent }]}>MAKE YOURSELF AT HOME</Text>
    <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>Settings</Text>
    {panel('Device sync', session ? <>
      <Text selectable style={[styles.email, { color: palette.text }]}>{session.user.email || 'Your Sanctum account'}</Text>
      {copy(needsSignIn ? 'Reconnect to sync. Your saved library and reading or listening position stay available on this phone.' : 'Pull to refresh, or tap Sync now, to load desktop changes, cover art, appearance and progress. Your place is saved while you read or listen.')}
      <View style={[styles.status, { backgroundColor: palette.surfaceStrong }]}>
        <Text accessibilityLiveRegion="polite" style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>{checking ? 'Checking sync…' : needsSignIn ? 'Sign in again to reconnect' : health.status === 'synced' ? 'Progress up to date' : health.status === 'saved' ? 'Saved on this phone · refresh to sync' : health.status === 'queued' ? `${health.queued} change${health.queued === 1 ? '' : 's'} waiting to sync` : health.status === 'offline' ? 'Offline · your place is saved' : 'Checking connection…'}</Text>
        {copy(`${ready} of ${books.length} titles have content available.`)}
        {copy(`${books.filter(book => book.kind === 'book').length} books & novels · ${books.filter(book => book.kind === 'manhwa').length} manhwa · ${books.filter(book => book.kind === 'audiobook').length} audiobooks`)}
        {health.lastCheckedAt ? copy(`Last checked ${new Date(health.lastCheckedAt).toLocaleString()}`) : null}
      </View>
      {library.warning ? copy(library.warning) : null}
      {button(checking ? 'Checking…' : 'Sync now', () => void sync(), false, checking)}
      {button('Sign in again', () => setConnecting(true))}
      {disconnecting ? <View style={[styles.confirm, { borderColor: palette.line }]}>{copy('Disconnect this account from the phone? Cached files stay on this device. Connect the same account again to use them.')}{button('Keep connected', () => setDisconnecting(false))}{button('Disconnect account', () => { setDisconnecting(false); void signOut(); }, true)}</View> : button('Disconnect this phone', () => setDisconnecting(true), true)}
    </> : <>
      {copy('Bring your books, light novels, manhwa and audiobooks to your phone. Sign in with the same Sanctum account you connect under desktop Settings → Device sync.')}
      {button('Connect library', () => setConnecting(true))}
      {copy('Keep desktop open until your books, chapters and audio finish syncing. Then refresh your library here.')}
    </>)}
    {panel('Appearance', <>{copy(`${mode === 'nocturne' ? 'Nocturne' : 'Ethereal'} · follows your desktop`)}{copy('Your background, colors, and artwork follow the look you choose in Sanctum on your computer.')}{session && syncWarning ? copy(syncWarning) : null}</>)}
    {panel('Reading on this phone', <>
      {copy('Books and light novels open in the EPUB reader. Manhwa and manga open in the scrolling panel reader, with a chapter list and saved place.')}
      {copy('Opened books and chapters are saved on this phone for offline reading. Keep desktop open while it uploads new files. Chapters still waiting for desktop cannot open yet.')}
    </>)}
    {panel('Listening on this phone', <>
      {copy(capabilities.backgroundPlayback ? 'Background listening and lock-screen playback controls are enabled in this installed app.' : 'This Expo Go preview supports listening while it is open. Install the Android app for background listening and lock-screen controls.')}
      {copy('Audio parts save on this phone as you listen. Only parts already saved can play without internet. Your position is saved locally and syncs when you reconnect.')}
    </>)}
    <Text style={[styles.footer, { color: palette.muted }]}>Sanctum for Android · {Constants.expoConfig?.version || '1.0.1'}</Text>
  </ScrollView></PhoneShell>;
}
const styles = StyleSheet.create({
  content: { padding: 22, paddingTop: 28, paddingBottom: 36, maxWidth: 720, width: '100%', alignSelf: 'center' }, eyebrow: { fontFamily: 'monospace', fontSize: 10, letterSpacing: 1.8, lineHeight: 17, fontWeight: '700' }, title: { fontFamily: 'serif', fontSize: 38, marginTop: 8, marginBottom: 24 }, panel: { padding: 20, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, marginBottom: 18, gap: 12 }, panelTitle: { fontFamily: 'serif', fontSize: 23 }, copy: { fontSize: 14, lineHeight: 22 }, email: { fontSize: 15, lineHeight: 22 }, status: { borderRadius: 10, padding: 14, gap: 8 }, button: { minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth, justifyContent: 'center', paddingVertical: 12 }, confirm: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 15, gap: 8 }, footer: { fontSize: 12, textAlign: 'center', marginTop: 14 },
});
