import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { deleteLibraryItem } from '@/data/library-deletions';
import { refreshAudioTracks } from '@/data/library';
import { downloadBook, purgeCachedMedia } from '@/data/media-cache';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { MobileBook } from '@/types/sanctum';

export function LibraryActions({ book }: { book: MobileBook }) {
  const { session } = useSession();
  const { palette } = useSanctumTheme();
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null);
  const userId = session?.user.id;
  const run = async (work: () => Promise<void>) => {
    if (!userId || busy) return;
    setBusy(true); setNotice(null);
    try { await work(); } catch (error) { setNotice(error instanceof Error ? error.message : 'Please retry when connected.'); }
    finally { setBusy(false); }
  };
  const button = { minHeight: 48, justifyContent: 'center' as const, alignItems: 'center' as const, paddingHorizontal: 12, opacity: busy ? .5 : 1 };
  return <View style={{ marginTop: 16 }}>
    <Pressable accessibilityRole="button" disabled={busy || !userId} onPress={() => void run(async () => {
      const refreshed = await refreshAudioTracks(book);
      setNotice(book.kind === 'book' ? 'Downloading EPUB…' : 'Preparing download…');
      await downloadBook(userId!, refreshed, (done, total) => setNotice(book.kind === 'book'
        ? `Downloading EPUB · ${Math.round(done / total * 100)}%` : `Downloading ${done} of ${total}…`));
      setNotice('Downloaded for offline use.');
    })} style={button}><Text style={{ color: palette.accent }}>Download for offline</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={busy || !userId} onPress={() => void run(async () => {
      await purgeCachedMedia(userId!, book.id, false); setNotice('Download removed from this phone.');
    })} style={button}><Text style={{ color: palette.muted }}>Remove download</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={busy || !userId} onPress={() => Alert.alert('Delete everywhere?', `Delete “${book.title}” from your library, cloud storage, and downloaded copies on every device?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete everywhere', style: 'destructive', onPress: () => void run(async () => {
        const warning = await deleteLibraryItem(userId!, book.id); setNotice(warning);
      }) },
    ])} style={button}><Text style={{ color: palette.muted }}>Delete everywhere</Text></Pressable>
    {notice ? <Text accessibilityLiveRegion="polite" style={{ color: palette.muted, textAlign: 'center', lineHeight: 20 }}>{notice}</Text> : null}
  </View>;
}
