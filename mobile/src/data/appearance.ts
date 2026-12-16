import { supabase } from '@/lib/supabase';
import { palettes, SanctumMode, SanctumPalette } from '@/theme/sanctum';

export type DesktopAppearance = {
  version: 1;
  mode: SanctumMode;
  themes: Partial<Record<SanctumMode, {
    background: { bucketId: string; objectPath: string } | null;
    tokens: Record<string, string> | null;
    position: { x: number; y: number };
  }>>;
};

export function appearancePalette(appearance: DesktopAppearance | null): SanctumPalette {
  const mode = appearance?.mode === 'ethereal' ? 'ethereal' : 'nocturne';
  const result = { ...palettes[mode] };
  const tokens = appearance?.themes?.[mode]?.tokens;
  const mapping = { background: 'bg', surface: 'surface', surfaceStrong: 'raised', text: 'ink', muted: 'muted', faint: 'muted', line: 'line', accent: 'accent' } as const;
  for (const [key, token] of Object.entries(mapping)) {
    const value = tokens?.[`--design-${token}`];
    if (value && /^#[0-9a-f]{6}$/i.test(value)) result[key as keyof typeof mapping] = value;
  }
  result.accentSoft = `${result.accent}22`;
  return result;
}

export async function fetchDesktopAppearance(userId: string) {
  const { data: auth, error: authError } = await supabase.auth.getSession();
  if (authError || auth.session?.user.id !== userId) throw new Error('Appearance is available from the local cache until cloud sign-in reconnects.');
  const { data, error } = await supabase.from('sanctum_preferences').select('value')
    .eq('user_id', userId).eq('namespace', 'desktop-appearance').maybeSingle();
  if (error) throw error;
  const appearance = data?.value as DesktopAppearance | undefined;
  if (!appearance || appearance.version !== 1 || !['nocturne', 'ethereal'].includes(appearance.mode)) return null;
  return appearance;
}

export async function appearanceBackground(appearance: DesktopAppearance | null) {
  const image = appearance?.themes?.[appearance.mode]?.background;
  if (!image) return null;
  if (image.bucketId.startsWith('s3:')) {
    const { data, error } = await supabase.functions.invoke('s3-media-url', { body: { objects: [image] } });
    if (error) throw error;
    const uri = data?.urls?.[0]?.url as string | undefined;
    if (!uri) throw new Error('The background has not been authorized by the sync service yet.');
    return uri;
  }
  const { data, error } = await supabase.storage.from(image.bucketId).createSignedUrl(image.objectPath, 21600);
  if (error) throw error;
  return data.signedUrl;
}
