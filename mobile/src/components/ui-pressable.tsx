import { Pressable as NativePressable, PressableProps, StyleSheet } from 'react-native';

// Consistent feedback without changing layout or scroll cancellation.
export function Pressable({ style, accessibilityRole = 'button', ...props }: PressableProps) {
  return <NativePressable
    {...props}
    accessibilityRole={accessibilityRole}
    style={state => [
      typeof style === 'function' ? style(state) : style,
      state.pressed && !props.disabled && styles.pressed,
    ]}
  />;
}

const styles = StyleSheet.create({ pressed: { opacity: 0.7 } });
