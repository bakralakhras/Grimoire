import { ScrollView, StyleSheet, Text } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { LibraryKind, libraryKinds } from '@/lib/library-collection';
import { useSanctumTheme } from '@/providers/theme-provider';

export function LibraryKindPicker({ value, onChange }: { value: LibraryKind; onChange: (kind: LibraryKind) => void }) {
  const { palette } = useSanctumTheme();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options}>
    {libraryKinds.map(item => <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: value === item.value }}
      onPress={() => onChange(item.value)} style={[styles.option, { borderColor: value === item.value ? palette.accent : palette.line,
        backgroundColor: value === item.value ? palette.accentSoft : palette.background + 'E6' }]}>
      <Text style={{ color: value === item.value ? palette.accent : palette.muted, fontSize: 13, fontWeight: '600' }}>{item.label}</Text>
    </Pressable>)}
  </ScrollView>;
}
const styles = StyleSheet.create({ options: { gap: 8, paddingVertical: 12 }, option: { minHeight: 44, paddingHorizontal: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, justifyContent: 'center' } });
