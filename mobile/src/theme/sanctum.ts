export type SanctumMode = 'nocturne' | 'ethereal';

export type SanctumPalette = {
  mode: SanctumMode;
  background: string;
  surface: string;
  surfaceStrong: string;
  text: string;
  muted: string;
  faint: string;
  line: string;
  accent: string;
  accentSoft: string;
  danger: string;
  shadow: string;
};

export const palettes: Record<SanctumMode, SanctumPalette> = {
  nocturne: {
    mode: 'nocturne',
    background: '#121313',
    surface: '#1B1C1B',
    surfaceStrong: '#242522',
    text: '#F0EADE',
    muted: '#B5B0A5',
    faint: '#A49E94',
    line: '#41423B',
    accent: '#B8474F',
    accentSoft: 'rgba(212, 23, 37, 0.17)',
    danger: '#F05A62',
    shadow: '#000000',
  },
  ethereal: {
    mode: 'ethereal',
    background: '#F0F4F8',
    surface: '#FBFCFE',
    surfaceStrong: '#E3EBF3',
    text: '#102E51',
    muted: '#50647A',
    faint: '#63758B',
    line: '#B9C8D8',
    accent: '#286195',
    accentSoft: 'rgba(127, 173, 224, 0.24)',
    danger: '#9B3547',
    shadow: '#3E6D9B',
  },
};

export const typography = {
  display: 'serif',
  body: 'sans-serif',
  label: 'sans-serif',
} as const;

export const homeHeroHeight = (height: number) => Math.max(186, Math.min(280, height * .32));
