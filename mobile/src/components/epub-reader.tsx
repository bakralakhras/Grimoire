import Storage from 'expo-sqlite/kv-store';
import { cachePublication } from '@/data/media-cache';
import type { PublicationAsset } from '@/data/asset-urls';
import { readerDocument } from '@/reader/document';
import { useSession } from '@/providers/session-provider';
import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StatusBar, StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewProps } from 'react-native-webview';

import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

type EpubReaderProps = {
  mediaId: string;
  title: string;
  publicationUri: string | null;
  publicationAsset?: PublicationAsset;
  assetUpdatedAt?: string | null;
  contentRevision?: string | null;
  initialCfi: string | null;
  onClose: () => void;
  onProgress: (cfi: string | null, fraction: number) => void;
};

export function EpubReader({
  mediaId,
  title,
  publicationUri,
  publicationAsset,
  assetUpdatedAt,
  initialCfi,
  onClose,
  onProgress,
}: EpubReaderProps) {
  const { session } = useSession();
  const settingsKey = `reader:${session?.user.id}:${mediaId}`;
  const { palette } = useSanctumTheme();
  const [readerUri, setReaderUri] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [focused, setFocused] = useState(false);
  const webview = useRef<WebView<WebViewProps>>(null);
  const publicationUriRef = useRef(publicationUri);
  const publicationAssetRef = useRef(publicationAsset);
  useLayoutEffect(() => { publicationUriRef.current = publicationUri; publicationAssetRef.current = publicationAsset; }, [publicationUri, publicationAsset]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        setError(null);
        setReaderUri(null);
        setDownloadProgress(null);
        const userId = session?.user.id;
        if (!userId) throw new Error('Sign in again to open this volume.');
        const target = await cachePublication(userId, mediaId, publicationUriRef.current, assetUpdatedAt, {
          asset: publicationAssetRef.current,
          onProgress: (written, total) => { if (active && total > 0) setDownloadProgress(Math.round(written / total * 100)); },
        });
        const preferences = await Storage.getItem(settingsKey);
        if (!active) return;
        // Load the EPUB directly from private device storage. Large novels no
        // longer become a second, base64-expanded copy inside a WebView prop.
        const documentUri = `${target}.reader.html`;
        await FileSystem.writeAsStringAsync(documentUri, readerDocument({
          publicationUri: target, cfi: initialCfi, paper: palette.background, ink: palette.text, saved: preferences || '{}',
        }));
        if (active) setReaderUri(documentUri);
      } catch (cause) {
        if (active) setError(
          cause instanceof Error ? cause.message : 'The EPUB could not be kept on this device.',
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [assetUpdatedAt, initialCfi, mediaId, palette.background, palette.text, retry, session?.user.id, settingsKey]);

  const paper = palette.background;
  const ink = palette.text;

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (focused) {
        setFocused(false);
        webview.current?.injectJavaScript('window.sanctumSetFocus?.(false); true;');
      } else onClose();
      return true;
    });
    return () => listener.remove();
  });

  return (
    <SafeAreaView edges={['bottom']} style={[styles.screen, { backgroundColor: paper }]}>
      <StatusBar hidden={focused} />
      <SafeAreaView edges={['top', 'left', 'right']} style={[styles.header, { backgroundColor: palette.background }, focused && { display: 'none' }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close book reader" onPress={onClose} style={styles.close}>
          <Text style={[styles.arrow, { color: palette.text }]}>←</Text>
          <Text style={[styles.closeLabel, { color: palette.muted }]}>THE ARCHIVE</Text>
        </Pressable>
        <Text numberOfLines={1} style={[styles.title, { color: palette.text }]}>{title}</Text>
      </SafeAreaView>
      {!readerUri ? (
        <View style={styles.loading}>
          {!error && <ActivityIndicator color={palette.accent} />}
          <Text style={[styles.status, { color: error ? palette.danger : ink }]}>
            {error || (downloadProgress === null ? 'OPENING YOUR BOOK' : `DOWNLOADING EPUB · ${downloadProgress}%`)}
          </Text>
          {error ? (
            <Pressable
              accessibilityLabel="Retry opening this EPUB"
              accessibilityRole="button"
              onPress={() => setRetry((value) => value + 1)}
              style={[styles.retry, { borderColor: palette.line }]}
            >
              <Text style={[styles.retryText, { color: palette.accent }]}>TRY AGAIN</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <WebView
          ref={webview}
          javaScriptEnabled
          allowFileAccess
          allowFileAccessFromFileURLs
          originWhitelist={['*']}
          source={{ uri: readerUri }}
          onShouldStartLoadWithRequest={(request) => request.url.startsWith(`${FileSystem.documentDirectory}sanctum-books/`) || request.url.startsWith('about:') || request.url.startsWith('blob:')}
          style={styles.webview}
          onMessage={(event) => {
            try {
              const message = JSON.parse(event.nativeEvent.data);
              if (message.type === 'focus') {
                setFocused(message.focused === true);
              } else if (message.type === 'settings') {
                void Storage.setItem(settingsKey, message.value);
              } else if (message.type === 'error') {
                setReaderUri(null);
                setError(message.message || 'The EPUB renderer failed.');
              } else if (message.type === 'progress') {
                onProgress(
                  message.cfi || null,
                  Math.max(0, Math.min(1, Number(message.fraction) || 0)),
                );
              }
            } catch {
              setError('The EPUB reader sent an invalid response.');
            }
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 58,
    paddingHorizontal: 18,
  },
  close: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 9,
    minWidth: 118,
    minHeight: 44,
  },
  arrow: { fontSize: 20 },
  closeLabel: {
    fontFamily: typography.label,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  title: {
    flex: 1,
    fontFamily: typography.display,
    fontSize: 17,
    marginRight: 8,
    textAlign: 'center',
  },
  loading: {
    alignItems: 'center',
    flex: 1,
    gap: 15,
    justifyContent: 'center',
    padding: 28,
  },
  status: {
    fontFamily: typography.label,
    fontSize: 12,
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  retry: {
    borderWidth: 1,
    marginTop: 4,
    paddingHorizontal: 22,
    paddingVertical: 13,
  },
  retryText: {
    fontFamily: typography.label,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  webview: { flex: 1 },
});
