import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { initializeDatabase } from '@/data/database';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { SessionProvider } from '@/providers/session-provider';
import { LibrarySyncProvider } from '@/providers/library-sync-provider';
import { AudioPlaybackProvider } from '@/providers/audio-playback-provider';
import { SanctumThemeProvider, useSanctumTheme } from '@/providers/theme-provider';

void SplashScreen.preventAutoHideAsync();

function SanctumNavigator() {
  const reducedMotion = useReducedMotion();
  const { mode, ready, palette } = useSanctumTheme();

  useEffect(() => {
    if (!ready) return;
    if (Platform.OS === 'web') {
      void SplashScreen.hideAsync();
      return;
    }
    void initializeDatabase().finally(() => SplashScreen.hideAsync());
  }, [ready]);

  if (!ready) return null;

  return (
    <>
      <StatusBar style={mode === 'nocturne' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: reducedMotion ? 'none' : 'fade',
          contentStyle: {
            backgroundColor: palette.background,
          },
        }}
      />
    </>
  );
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <LibrarySyncProvider>
      <SanctumThemeProvider>
        <AudioPlaybackProvider>
          <SanctumNavigator />
        </AudioPlaybackProvider>
      </SanctumThemeProvider>
      </LibrarySyncProvider>
    </SessionProvider>
  );
}
