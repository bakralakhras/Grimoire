import { useRef, useState } from 'react';
import { GestureResponderEvent, StyleSheet, Text, View } from 'react-native';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

const clock = (seconds: number) => {
  const value = Math.floor(Math.max(0, seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
};

export function AudioSeekBar({ currentTime, duration, disabled, onSeek }: {
  currentTime: number;
  duration: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}) {
  const { palette } = useSanctumTheme();
  const [preview, setPreview] = useState<number | null>(null);
  const width = useRef(1);
  const left = useRef(0);
  const pending = useRef(0);
  const total = Number.isFinite(duration) ? Math.max(0, duration) : 0;
  const elapsed = Number.isFinite(currentTime) ? Math.max(0, Math.min(total, currentTime)) : 0;
  const enabled = !disabled && total > 0;
  const fraction = preview ?? (total ? elapsed / total : 0);
  const shownTime = preview === null ? elapsed : preview * total;

  const updatePreview = (event: GestureResponderEvent) => {
    pending.current = Math.max(0, Math.min(1, (event.nativeEvent.pageX - left.current) / width.current));
    setPreview(pending.current);
  };

  return <View style={styles.container}>
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Audio position"
      accessibilityState={{ disabled: !enabled }}
      accessibilityValue={{ min: 0, max: Math.round(total), now: Math.round(shownTime), text: `${clock(shownTime)} of ${clock(total)}` }}
      accessibilityActions={[{ name: 'increment', label: 'Forward 30 seconds' }, { name: 'decrement', label: 'Back 15 seconds' }]}
      onAccessibilityAction={event => {
        if (!enabled) return;
        const action = event.nativeEvent.actionName;
        if (action === 'increment' || action === 'decrement') onSeek(Math.max(0, Math.min(total, elapsed + (action === 'increment' ? 30 : -15))));
      }}
      onLayout={event => { width.current = Math.max(1, event.nativeEvent.layout.width); }}
      onStartShouldSetResponder={() => enabled}
      onResponderGrant={event => {
        left.current = event.nativeEvent.pageX - event.nativeEvent.locationX;
        updatePreview(event);
      }}
      onResponderMove={updatePreview}
      onResponderRelease={() => { if (enabled) onSeek(pending.current * total); setPreview(null); }}
      onResponderTerminate={() => setPreview(null)}
      onResponderTerminationRequest={() => false}
      style={[styles.target, !enabled && styles.disabled]}
    >
      <View pointerEvents="none" style={[styles.rail, { backgroundColor: palette.line }]}>
        <View style={[styles.fill, { backgroundColor: palette.accent, width: `${fraction * 100}%` }]} />
      </View>
      <View pointerEvents="none" style={[styles.thumb, { backgroundColor: palette.text, left: `${fraction * 100}%` }, preview !== null && styles.activeThumb]} />
    </View>
    <View pointerEvents="none" style={styles.times}>
      <Text style={[styles.time, { color: palette.muted }]}>{clock(shownTime)}</Text>
      <Text style={[styles.time, { color: palette.muted }]}>-{clock(total - shownTime)}</Text>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  container: { width: '100%', marginTop: 12 },
  target: { height: 48, justifyContent: 'center' },
  disabled: { opacity: 0.45 },
  rail: { borderRadius: 4, height: 4, overflow: 'hidden' },
  fill: { height: '100%' },
  thumb: { borderRadius: 7, height: 12, width: 12, marginLeft: -6, position: 'absolute' },
  activeThumb: { transform: [{ scale: 1.35 }] },
  times: { flexDirection: 'row', justifyContent: 'space-between' },
  time: { fontFamily: typography.label, fontSize: 12 },
});
