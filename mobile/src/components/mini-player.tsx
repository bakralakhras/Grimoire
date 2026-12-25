import { useMemo, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { CoverArtwork } from '@/components/cover-artwork';
import { Pressable } from '@/components/ui-pressable';
import { useAudioPlayback } from '@/providers/audio-playback-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

export function MiniPlayer({ onOpen }: { onOpen: (mediaId: string) => void }) {
  const audio = useAudioPlayback();
  const { palette } = useSanctumTheme();
  const [offset]=useState(()=>new Animated.ValueXY());
  const dismiss=audio.dismiss;
  const {width}=useWindowDimensions();
  const gesture=useMemo(()=>PanResponder.create({
    onMoveShouldSetPanResponder:(_,move)=>Math.abs(move.dx)>12&&Math.abs(move.dx)>Math.abs(move.dy)*1.3||move.dy>12&&move.dy>Math.abs(move.dx)*1.3,
    onPanResponderMove:(_,move)=>offset.setValue({x:move.dx,y:Math.max(0,move.dy)}),
    onPanResponderRelease:(_,move)=>{
      if(Math.abs(move.dx)>80||move.dy>48)Animated.timing(offset,{toValue:move.dy>48?{x:0,y:120}:{x:move.dx>0?width:-width,y:0},duration:160,useNativeDriver:true}).start(()=>{dismiss();offset.setValue({x:0,y:0});});
      else Animated.spring(offset,{toValue:{x:0,y:0},useNativeDriver:true}).start();
    },
    onPanResponderTerminate:()=>Animated.spring(offset,{toValue:{x:0,y:0},useNativeDriver:true}).start(),
  }),[dismiss,offset,width]);
  if (!audio.book) return null;
  const chapter = audio.chapters.find(item => item.index === audio.chapterIndex);
  const progress = audio.duration > 0 ? audio.currentTime / audio.duration : 0;
  const preparing = !audio.error && (!audio.loaded || audio.buffering);

  return <Animated.View {...gesture.panHandlers} style={[styles.dock, { transform:offset.getTranslateTransform(),backgroundColor: palette.background + 'A6', borderColor: palette.line }]}>
    <View style={[styles.shell, { backgroundColor: palette.surfaceStrong + 'F2', borderColor: palette.line }]}>
      <Pressable accessibilityLabel={'Open player for ' + audio.book.title} onPress={() => onOpen(audio.book!.id)} style={styles.open}>
        <CoverArtwork uri={audio.book.coverUri} title={audio.book.title} style={styles.cover} />
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.title, { color: palette.text }]}>{audio.book.title}</Text>
          <Text numberOfLines={1} style={[styles.chapter, { color: audio.error ? palette.danger : palette.muted }]}>
            {audio.error ? 'Audio unavailable / Tap retry' : preparing ? 'Preparing audio...' : chapter?.title || 'Audiobook'}
          </Text>
        </View>
      </Pressable>
      <Pressable accessibilityLabel="Dismiss player" onPress={audio.dismiss} style={styles.close}><Text style={{color:palette.muted,fontSize:24}}>×</Text></Pressable>
      <Pressable
        accessibilityLabel={audio.error ? 'Retry audiobook' : audio.playing ? 'Pause audiobook' : 'Play audiobook'}
        accessibilityState={{ busy: preparing }}
        onPress={audio.error ? audio.retry : audio.toggle}
        style={[styles.play, { backgroundColor: palette.surface }]}
      >
        {preparing ? <ActivityIndicator color={palette.text} /> : <Text style={[styles.playGlyph, { color: palette.text }]}>{audio.error ? '\u21bb' : audio.playing ? '\u2161' : '\u25b6'}</Text>}
      </Pressable>
      <View pointerEvents="none" style={[styles.rail, { backgroundColor: palette.line }]}>
        <View style={[styles.fill, { backgroundColor: palette.accent, width: `${Math.max(0, Math.min(100, progress * 100))}%` }]} />
      </View>
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  dock: { paddingHorizontal: 14, paddingVertical: 6 },
  shell: { alignItems: 'center', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 60, overflow: 'hidden', padding: 5, paddingRight: 6, width: '100%', maxWidth: 720, alignSelf: 'center' },
  open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', minHeight: 48 },
  cover: { borderRadius: 6, height: 44, width: 44 },
  copy: { flex: 1, minWidth: 0, marginHorizontal: 10, paddingVertical: 5 },
  title: { fontFamily: typography.body, fontSize: 14, fontWeight: '700' },
  chapter: { fontFamily: typography.body, fontSize: 12, marginTop: 3 },
  play: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  playGlyph: { fontSize: 18 },
  close:{minWidth:40,minHeight:48,alignItems:'center',justifyContent:'center'},
  rail: { bottom: 0, height: 2, left: 59, position: 'absolute', right: 12 },
  fill: { height: '100%' },
});
