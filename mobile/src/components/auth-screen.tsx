import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';
import { Pressable } from '@/components/ui-pressable';
import { SafeAreaView } from 'react-native-safe-area-context';

import { recoverPassword } from '@/lib/recovery';
import { BrandMark } from '@/components/brand-mark';
import { DesktopWallpaper } from '@/components/desktop-wallpaper';
import { ThemeToggle } from '@/components/theme-toggle';
import { useSession } from '@/providers/session-provider';
import { useSanctumTheme } from '@/providers/theme-provider';
import { typography } from '@/theme/sanctum';

export function AuthScreen({ onCancel, onSignedIn, cancelLabel = 'Back to saved library' }: { onCancel?: () => void; onSignedIn?: () => void; cancelLabel?: string } = {}) {
  const { mode, palette } = useSanctumTheme();
  const { signIn, signUp } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [resetLink, setResetLink] = useState('');
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const passwordInput = useRef<TextInputInstance>(null);

  const submit = async () => {
    if (busy) return;
    if (recovering) {
      if (!resetLink.trim()) { setMessage('Paste the reset link from your email.'); return; }
      setBusy(true);
      setMessage(null);
      try {
        const error = await recoverPassword(email.trim(), resetLink.trim(), password);
        setMessage(error || 'Password updated. You can now sign in.');
        if (!error) { setRecovering(false); setPassword(''); setResetLink(''); }
      } catch {
        setMessage('Could not connect. Check your connection and try again.');
      } finally { setBusy(false); }
      return;
    }
    if (!email.trim() || password.length < 6) {
      setMessage('Enter your email and a password of at least six characters.');
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
    const result = creating
      ? await signUp(email.trim(), password)
      : await signIn(email.trim(), password);

    if (result.error) {
      setMessage(result.error);
    } else if (!creating) {
      onSignedIn?.();
    } else if (creating) {
      setMessage('Check your email to confirm your account, then sign in.');
    }
    } catch {
      setMessage('Could not connect. Check your connection and try again.');
    } finally { setBusy(false); }
  };

  return (
    <View style={[styles.background, { backgroundColor: palette.background }]}>
      <DesktopWallpaper scene="auth" />
      <SafeAreaView style={styles.safe}>
        <View style={styles.topline}>
          <BrandMark />
          <ThemeToggle />
        </View>

        {onCancel ? <Pressable accessibilityRole="button" onPress={onCancel} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={{ color: palette.accent }}>{cancelLabel}</Text></Pressable> : null}
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.body}>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.content}>
          <Text style={[styles.eyebrow, { color: palette.accent }]}>
            CONNECT YOUR LIBRARY
          </Text>
          <Text style={[styles.title, { color: palette.text }]}>
            A good story,{'\n'}wherever you go.
          </Text>
          <Text style={[styles.subtitle, { color: palette.muted }]}>
            Use the same account as Sanctum on your desktop to sync audiobooks and your listening position.
          </Text>

          <View style={styles.form}>
            <Text style={{ color: palette.muted }}>Email</Text>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              autoComplete="email"
              keyboardType="email-address"
              returnKeyType="next"
              onSubmitEditing={() => passwordInput.current?.focus()}
              submitBehavior="submit"
              onChangeText={setEmail}
              accessibilityLabel="Email"
              placeholder="you@example.com"
              placeholderTextColor={palette.faint}
              style={[
                styles.input,
                {
                  borderColor: palette.line,
                  color: palette.text,
                  backgroundColor: palette.surface,
                },
              ]}
              value={email}
            />
            {recovering && <>
              <Pressable disabled={busy} onPress={async () => {
                if (!email.trim()) { setMessage('Enter your email first.'); return; }
                setBusy(true); setMessage(null);
                try {
                  const error = await recoverPassword(email.trim());
                  setMessage(error || 'If an account matches, a reset email is on its way. Copy the reset link without opening it and paste it below.');
                } catch {
                  setMessage('Could not connect. Check your connection and try again.');
                } finally { setBusy(false); }
              }} style={{ paddingVertical: 14 }}><Text style={{ color: palette.accent }}>Send reset email</Text></Pressable>
              <Text style={{ color: palette.muted }}>Password-reset link</Text>
              <TextInput accessibilityLabel="Password-reset link" autoCapitalize="none" value={resetLink} onChangeText={setResetLink} placeholder="Paste the link from your email" placeholderTextColor={palette.faint} style={[styles.input, { color: palette.text, borderColor: palette.line }]} />
            </>}
            <Text style={{ color: palette.muted }}>{recovering ? 'New password' : 'Password'}</Text>
            <TextInput
              ref={passwordInput}
              accessibilityLabel={recovering ? 'New password' : 'Password'}
              autoCapitalize="none"
              editable={!busy}
              autoCorrect={false}
              returnKeyType="go"
              autoComplete={creating || recovering ? "new-password" : "current-password"}
              onChangeText={setPassword}
              onSubmitEditing={submit}
              placeholder="PASSWORD"
              placeholderTextColor={palette.faint}
              secureTextEntry={!showPassword}
              style={[
                styles.input,
                {
                  borderColor: palette.line,
                  color: palette.text,
                  backgroundColor: palette.surface,
                },
              ]}
              value={password}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
              <Pressable onPress={() => setShowPassword(!showPassword)} style={{ paddingVertical: 12, minHeight: 48 }}><Text style={{ color: palette.muted }}>{showPassword ? 'Hide password' : 'Show password'}</Text></Pressable>
              <Pressable disabled={busy} onPress={() => { setRecovering(!recovering); setCreating(false); setMessage(null); }} style={{ paddingVertical: 12, minHeight: 48 }}><Text style={{ color: palette.accent }}>{recovering ? 'Back to sign in' : 'Forgot password?'}</Text></Pressable>
            </View>
            {message && (
              <Text accessibilityLiveRegion="polite" style={[styles.message, { color: palette.muted }]}>{message}</Text>
            )}
            <Pressable
              disabled={busy}
              onPress={submit}
              style={({ pressed }) => [
                styles.submit,
                { backgroundColor: palette.accent },
                (pressed || busy) && styles.dimmed,
              ]}
            >
              {busy ? (
                <ActivityIndicator color={mode === 'nocturne' ? '#FFFFFF' : '#EAF0F7'} />
              ) : (
                <>
                  <Text style={styles.submitText}>
                    {recovering ? 'SAVE NEW PASSWORD' : creating ? 'CREATE ACCOUNT' : 'SIGN IN'}
                  </Text>
                  <Text style={styles.arrow}>↗</Text>
                </>
              )}
            </Pressable>
            <Pressable disabled={busy} onPress={() => { setRecovering(false); setMessage(null); setCreating((value) => !value); }} style={styles.switch}>
              <Text style={[styles.switchText, { color: palette.muted }]}>
                {creating ? 'I already carry a key' : 'Create a private account'}
              </Text>
            </Pressable>
          </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  background: {
    flex: 1,
    overflow: 'hidden',
    width: '100%',
  },
  safe: {
    flex: 1,
    paddingHorizontal: 24,
  },
  content: { width: '100%', maxWidth: 480, alignSelf: 'center', paddingBottom: 24 },
  topline: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 64,
  },
  body: {
    flex: 1,
    justifyContent: 'center',
    paddingTop: 24,
    paddingBottom: 30,
  },
  eyebrow: {
    fontFamily: typography.label,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 3,
    marginBottom: 12,
  },
  title: {
    fontFamily: typography.display,
    fontSize: 36,
    lineHeight: 41,
    marginBottom: 14,
  },
  subtitle: {
    fontFamily: typography.body,
    fontSize: 15,
    fontStyle: 'italic',
    lineHeight: 22,
    maxWidth: 340,
  },
  form: {
    gap: 10,
    marginTop: 30,
  },
  input: {
    borderWidth: 1,
    fontFamily: typography.label,
    fontSize: 16,
    minHeight: 56,
    paddingVertical: 14,
    borderRadius: 8,
    letterSpacing: 0.2,
    paddingHorizontal: 16,
  },
  message: {
    fontFamily: typography.body,
    fontSize: 13,
    lineHeight: 18,
    paddingVertical: 4,
  },
  submit: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 58,
    borderRadius: 8,
    paddingVertical: 16,
    justifyContent: 'space-between',
    marginTop: 4,
    paddingHorizontal: 18,
  },
  dimmed: {
    opacity: 0.65,
  },
  submitText: {
    color: '#FFFFFF',
    fontFamily: typography.label,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
  },
  arrow: {
    color: '#FFFFFF',
    fontSize: 22,
  },
  switch: {
    alignSelf: 'center',
    minHeight: 48,
    justifyContent: 'center',
    padding: 10,
  },
  switchText: {
    fontFamily: typography.label,
    fontSize: 11,
    letterSpacing: 1,
    textDecorationLine: 'underline',
  },
});
