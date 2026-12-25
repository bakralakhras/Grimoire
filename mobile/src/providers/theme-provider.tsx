import Storage from 'expo-sqlite/kv-store';
import { createContext, PropsWithChildren, useContext, useEffect, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { appearanceBackground, appearancePalette, DesktopAppearance, fetchDesktopAppearance } from '@/data/appearance';
import { subscribeManualRefresh } from '@/data/manual-refresh';
import { useSession } from '@/providers/session-provider';
import { SanctumMode, SanctumPalette } from '@/theme/sanctum';

type ThemeContextValue = {
  mode: SanctumMode; palette: SanctumPalette; ready: boolean;
  backgroundUri: string | null; backgroundCacheKey: string | undefined;
  backgroundPosition: { x: number; y: number }; syncWarning: string | null;
};
const ThemeContext = createContext<ThemeContextValue | null>(null);

export function SanctumThemeProvider({ children }: PropsWithChildren) {
  const { session } = useSession();
  const userId = session?.user.id;
  const [appearance, setAppearance] = useState<DesktopAppearance | null>(null);
  const [backgroundUri, setBackgroundUri] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true, refreshed = false;
    setAppearance(null); setBackgroundUri(null); setSyncWarning(null);
    if (!userId) { setReady(true); return; }
    const key = 'sanctum.desktop-appearance:' + userId;
    void Storage.getItem(key).then(raw => {
      const cached = JSON.parse(raw || 'null');
      if (active && !refreshed && cached?.appearance?.version === 1) {
        setAppearance(cached.appearance); setBackgroundUri(cached.backgroundUri || null);
      }
    }).catch(() => {}).finally(() => { if (active) setReady(true); });
    const unsubscribe = subscribeManualRefresh(userId, async () => {
      refreshed = true;
      try {
        const value = await fetchDesktopAppearance(userId);
        const uri = await appearanceBackground(value);
        if (!active) return;
        setAppearance(value); setBackgroundUri(uri);
        setSyncWarning(value ? null : 'Choose a look on desktop, then refresh here.');
        if (uri) void Image.prefetch(uri, 'disk').catch(() => {});
        await Storage.setItem(key, JSON.stringify({ appearance: value, backgroundUri: uri }));
      } catch { if (active) setSyncWarning('Appearance is offline. Refresh again when connected.'); }
    });
    return () => { active = false; unsubscribe(); };
  }, [userId]);
  const value = useMemo(() => ({ mode: appearance?.mode || 'nocturne', palette: appearancePalette(appearance), ready,
    backgroundCacheKey: appearance?.themes?.[appearance.mode]?.background?.objectPath,
    backgroundUri, backgroundPosition: appearance?.themes?.[appearance.mode]?.position || { x: 50, y: 50 }, syncWarning,
  }), [appearance, backgroundUri, ready, syncWarning]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
export function useSanctumTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useSanctumTheme must be used within SanctumThemeProvider');
  return value;
}
