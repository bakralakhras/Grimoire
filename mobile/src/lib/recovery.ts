import { createClient } from '@supabase/supabase-js';

// A temporary session keeps password recovery separate from normal library sign-in.
export async function recoverPassword(email: string, link?: string, password?: string) {
  const client = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  try {
    if (!link) {
      const { error } = await client.auth.resetPasswordForEmail(email.trim());
      return error?.message || null;
    }
    if (!password || password.length < 8) return 'Use at least eight characters for your new password.';
    const url = new URL(link);
    const token = url.searchParams.get('token_hash') || url.searchParams.get('token');
    if (url.searchParams.get('type') !== 'recovery' || !token) return 'Paste the password-reset link copied from your email.';
    const verified = await client.auth.verifyOtp({ token_hash: token, type: 'recovery' });
    if (verified.error) return verified.error.message;
    const { error } = await client.auth.updateUser({ password });
    await client.auth.signOut({ scope: 'local' });
    return error?.message || null;
  } catch (error) { return error instanceof Error ? error.message : 'Password recovery could not be completed.'; }
}
