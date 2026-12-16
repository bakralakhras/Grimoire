import { Text } from 'react-native';
import { useSanctumTheme } from '@/providers/theme-provider';

// Desktop owns appearance. This is an indicator, never a mobile editing control.
export function ThemeToggle() {
  const { mode, palette } = useSanctumTheme();
  return <Text accessibilityLabel={`Desktop appearance: ${mode}`} style={{ color: palette.muted, fontSize: 11, fontFamily: 'monospace' }}>
    {mode === 'nocturne' ? 'Nocturne' : 'Ethereal'}
  </Text>;
}
