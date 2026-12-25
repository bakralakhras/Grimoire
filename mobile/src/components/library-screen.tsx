import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { LibraryCoverCard } from '@/components/library-cover-card';
import { LibraryRow } from '@/components/library-row';
import { LibraryKindPicker } from '@/components/library-kind-picker';
import { PhoneEmptyState } from '@/components/phone-empty-state';
import { PhoneShell } from '@/components/phone-shell';
import { Pressable } from '@/components/ui-pressable';
import { useLiveLibrary } from '@/hooks/use-live-library';
import { AudioFilter, AudioSort, audioFilters, audioSorts } from '@/lib/audiobook-library';
import { LibraryKind, libraryKinds, selectLibrary } from '@/lib/library-collection';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { MobileBook } from '@/types/sanctum';

export function LibraryScreenContent({ searching = false }: { searching?: boolean }) {
  const { session } = useSession();
  const { palette } = useSanctumTheme();
  const { width } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(Math.min(width, 900));
  const params = useLocalSearchParams<{ filter?: string; kind?: string }>();
  const [filter, setFilter] = useState<AudioFilter>(audioFilters.find(item => item.value === params.filter)?.value || 'all');
  const [kind, setKind] = useState<LibraryKind>(libraryKinds.find(item => item.value === params.kind)?.value || 'all');
  useEffect(() => {
    setFilter(audioFilters.find(item => item.value === params.filter)?.value || 'all');
    setKind(libraryKinds.find(item => item.value === params.kind)?.value || 'all');
  }, [params.filter, params.kind]);
  const [sort, setSort] = useState<AudioSort>('recent');
  const [view, setView] = useState<'list' | 'covers'>('list');
  const [query, setQuery] = useState('');
  const library = useLiveLibrary(session?.user.id);
  const all = selectLibrary(library.books);
  const books = selectLibrary(all, { kind, query, filter, sort });
  const grid = view === 'covers' && !searching;
  const columns = grid ? Math.max(2, Math.min(4, Math.floor(measuredWidth / 175))) : 1;
  const cardWidth = Math.max(96, (measuredWidth - 44 - (columns - 1) * 16) / columns);
  const reset = () => { setQuery(''); setFilter('all'); setKind('all'); };

  return <PhoneShell tab={searching ? 'search' : 'library'}>
    <FlatList<MobileBook> key={columns} data={books} numColumns={columns} keyExtractor={book => book.id} initialNumToRender={12}
      onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      style={styles.viewport} contentContainerStyle={styles.content} columnWrapperStyle={grid ? styles.columns : undefined}
      refreshControl={<RefreshControl refreshing={Boolean(session) && library.refreshing} onRefresh={library.refresh} tintColor={palette.accent} colors={[palette.accent]} />}
      renderItem={({ item }) => grid ? <View style={styles.card}><LibraryCoverCard book={item} width={cardWidth} onPress={() => router.push({ pathname: '/book/[id]', params: { id: item.id } })} /></View> :
        <LibraryRow book={item} onPress={() => router.push({ pathname: '/book/[id]', params: { id: item.id } })} />}
      ListHeaderComponent={<>
        <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: palette.muted }]}>{searching ? 'FIND YOUR NEXT STORY' : 'YOUR PRIVATE COLLECTION'}</Text>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>{searching ? 'Search' : 'Library'}</Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>{searching ? 'Books, light novels, manhwa and audiobooks.' : `${all.length} title${all.length === 1 ? '' : 's'} from your desktop library.`}</Text>
        </View>
        <View style={[styles.search, { borderColor: palette.line, backgroundColor: palette.surface + 'F2' }]}>
          <Text aria-hidden style={{ color: palette.muted, fontSize: 25 }}>{'\u2315'}</Text>
          <TextInput accessibilityLabel="Search library by title or author" autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => Keyboard.dismiss()}
            placeholder="Title or author" placeholderTextColor={palette.faint} value={query} onChangeText={setQuery} style={[styles.input, { color: palette.text }]} />
          {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.clear}><Text style={{ color: palette.text, fontSize: 23 }}>{'\u00d7'}</Text></Pressable> : null}
        </View>
        <LibraryKindPicker value={kind} onChange={setKind} />
        {!searching ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {audioFilters.map(item => <Pressable key={item.value} accessibilityRole="button" accessibilityState={{ selected: filter === item.value }} onPress={() => setFilter(item.value)}
            style={[styles.chip, { backgroundColor: filter === item.value ? palette.text : palette.background + 'CC', borderColor: filter === item.value ? palette.text : palette.line + '80' }]}>
            <Text style={{ color: filter === item.value ? palette.background : palette.muted, fontSize: 12, fontWeight: '600' }}>{item.label}</Text>
          </Pressable>)}
        </ScrollView> : null}
        <View style={styles.toolbar}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Sort: ${audioSorts.find(item => item.value === sort)?.label}. Change sort order`} onPress={() => setSort(audioSorts[(audioSorts.findIndex(item => item.value === sort) + 1) % audioSorts.length].value)} style={styles.sort}>
            <Text style={{ color: palette.muted, fontSize: 12 }}>{audioSorts.find(item => item.value === sort)?.label} {'\u2193'}</Text>
          </Pressable>
          {!searching ? <Pressable accessibilityRole="button" accessibilityLabel={grid ? 'Show list view' : 'Show cover view'} onPress={() => setView(grid ? 'list' : 'covers')} style={styles.sort}><Text style={{ color: palette.accent, fontSize: 12 }}>{grid ? 'List view' : 'Cover view'}</Text></Pressable> : <Text style={{ color: palette.muted, fontSize: 12 }}>{books.length} result{books.length === 1 ? '' : 's'}</Text>}
        </View>
        {library.warning && session ? <Text accessibilityLiveRegion="polite" style={[styles.warning, { color: palette.muted }]}>{library.warning}</Text> : null}
      </>}
      ListEmptyComponent={session && library.refreshing && !all.length ? <View style={styles.loading}><ActivityIndicator color={palette.accent} /><Text style={{ color: palette.muted }}>Opening your library…</Text></View> :
        <PhoneEmptyState connected={Boolean(session)} searching={Boolean(query.trim())} filtered={filter !== 'all' || kind !== 'all'} onReset={query.trim() || filter !== 'all' || kind !== 'all' ? reset : undefined} />}
    />
  </PhoneShell>;
}
const styles = StyleSheet.create({
  viewport: { flex: 1, maxWidth: 900, width: '100%', alignSelf: 'center' }, content: { paddingHorizontal: 22, paddingTop: 24, paddingBottom: 20 }, heading: { minHeight: 144, paddingBottom: 28 }, eyebrow: { fontSize: 10, fontWeight: '600', letterSpacing: 1.6, lineHeight: 17 }, title: { fontFamily: 'serif', fontSize: 38, marginTop: 8 }, subtitle: { fontSize: 14, lineHeight: 21, marginTop: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingLeft: 14, minHeight: 54 }, input: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 14, paddingRight: 8 }, clear: { minWidth: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' }, filters: { paddingTop: 16, gap: 8, paddingBottom: 2 }, chip: { paddingHorizontal: 15, minHeight: 44, borderWidth: StyleSheet.hairlineWidth, borderRadius: 23, justifyContent: 'center' }, toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }, sort: { minHeight: 44, justifyContent: 'center' },
  columns: { gap: 16 }, card: { marginBottom: 26 }, warning: { fontSize: 13, lineHeight: 20, marginBottom: 18 }, loading: { padding: 30, alignItems: 'center', gap: 12 },
});
