import { CoverArtwork } from '@/components/cover-artwork';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';
import { hasContent, progressLabel, progressPercent } from '@/lib/library-presentation';
import { mediaKindLabel } from '@/lib/library-collection';
import { MobileBook } from '@/types/sanctum';

export function LibraryRow({ book, onPress }: { book: MobileBook; onPress: () => void }) {
  const { palette } = useSanctumTheme();
  const progress = progressPercent(book);
  const available = hasContent(book);
  return <Pressable accessibilityRole="button" accessibilityLabel={`Open ${book.title}`} onPress={onPress} style={({ pressed }) => [styles.row, { backgroundColor: palette.background + 'F5', borderBottomColor: palette.line + '80' }, pressed && styles.pressed]}>
    <View style={{ width: 72, alignItems: 'center' }}><View style={[styles.coverFrame, { width: book.kind === 'audiobook' ? 72 : 52, backgroundColor: palette.surfaceStrong, borderColor: palette.line }]}>
      <CoverArtwork uri={book.listCoverUri || book.coverUri} title={book.title} style={styles.cover} fit={book.kind === 'audiobook' ? 'cover' : 'contain'} />
    </View></View>
    <View style={styles.copy}>
      <Text numberOfLines={2} style={[styles.title, { color: palette.text }]}>{book.title}</Text>
      <Text numberOfLines={1} style={[styles.creator, { color: palette.muted }]}>{book.creator || 'Unknown creator'}</Text>
      <View style={styles.meta}>
        <Text style={[styles.progress, { color: available ? palette.muted : palette.accent }]}>{mediaKindLabel(book.kind)} · {available ? progressLabel(book) : 'Waiting for desktop'}</Text>
      </View>
      {progress > 0 && progress < 100 ? <View style={[styles.rail, { backgroundColor: palette.line }]}><View style={[styles.fill, { backgroundColor: palette.accent, width: `${progress}%` }]} /></View> : null}
    </View>
    <Text style={[styles.chevron, { color: palette.muted }]}>›</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  row:{alignItems:'center',flexDirection:'row',paddingVertical:15,paddingHorizontal:4,minHeight:104,borderBottomWidth:StyleSheet.hairlineWidth},pressed:{opacity:.72},coverFrame:{borderRadius:7,borderWidth:StyleSheet.hairlineWidth,height:72,width:72,overflow:'hidden'},cover:{height:'100%',width:'100%'},copy:{flex:1,minWidth:0,marginLeft:14},title:{fontFamily:typography.body,fontSize:16,fontWeight:'600',lineHeight:22},creator:{fontFamily:typography.body,fontSize:13,marginTop:4},meta:{alignItems:'center',flexDirection:'row',flexWrap:'wrap',marginTop:7},progress:{fontFamily:typography.label,fontSize:12},rail:{borderRadius:2,height:2,marginTop:9,overflow:'hidden',width:'90%'},fill:{height:'100%'},chevron:{fontSize:20,marginLeft:8,marginRight:4}
});
