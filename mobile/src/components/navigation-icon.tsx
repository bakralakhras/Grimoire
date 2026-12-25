import { StyleSheet, View } from 'react-native';

export function NavigationIcon({ name, color }: { name: 'home' | 'library' | 'search' | 'settings'; color: string }) {
  const line = { backgroundColor: color };
  return <View accessible={false} importantForAccessibility="no-hide-descendants" style={styles.icon}>
    {name === 'home' ? <>
      <View style={[styles.roof, { borderColor: color }]} />
      <View style={[styles.house, { borderColor: color }]} />
      <View style={[styles.door, { borderColor: color }]} />
    </> : name === 'library' ? <>
      <View style={[styles.book, { left: 2, borderColor: color }]} />
      <View style={[styles.book, { left: 9, borderColor: color }]} />
      <View style={[styles.book, { left: 17, borderColor: color, transform: [{ rotate: '-12deg' }] }]} />
    </> : name === 'search' ? <>
      <View style={[styles.lens, { borderColor: color }]} />
      <View style={[styles.handle, line]} />
    </> : <>
      {[5, 12, 19].map((top, index) => <View key={top} style={[styles.slider, line, { top }]}><View style={[styles.knob, { left: index === 1 ? 13 : 4, borderColor: color }]} /></View>)}
    </>}
  </View>;
}
const styles = StyleSheet.create({
  icon: { width: 24, height: 24 }, roof: { position: 'absolute', top: 3, left: 5, width: 14, height: 14, borderLeftWidth: 1.6, borderTopWidth: 1.6, transform: [{ rotate: '45deg' }] },
  house: { position: 'absolute', top: 11, left: 5, width: 14, height: 11, borderLeftWidth: 1.6, borderRightWidth: 1.6, borderBottomWidth: 1.6, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  door: { position: 'absolute', bottom: 2, left: 10, width: 4, height: 6, borderLeftWidth: 1.4, borderRightWidth: 1.4, borderTopWidth: 1.4 }, book: { position: 'absolute', top: 4, width: 4, height: 17, borderWidth: 1.5, borderRadius: 1 },
  lens: { position: 'absolute', left: 2, top: 2, width: 15, height: 15, borderRadius: 9, borderWidth: 1.7 }, handle: { position: 'absolute', left: 14, top: 18, width: 9, height: 1.7, borderRadius: 1, transform: [{ rotate: '45deg' }] },
  slider: { position: 'absolute', left: 1, width: 22, height: 1.5 }, knob: { position: 'absolute', top: -2, width: 5, height: 5, borderWidth: 1.5, borderRadius: 3 },
});
