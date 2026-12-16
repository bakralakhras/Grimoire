import { Session } from '@supabase/supabase-js';
import { createContext, PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { offlineAccount, supabase } from '@/lib/supabase';
import { LocalAccount } from '@/lib/offline-account';

type AuthResult = { error: string | null };
type SessionContextValue = {
  // Local identity only. Cloud requests still use the SDK's authenticated session.
  session: LocalAccount | null;
  loading: boolean;
  needsSignIn: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
};
const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<LocalAccount | null>(() => offlineAccount.read());
  const [needsSignIn, setNeedsSignIn] = useState(false);
  useEffect(() => {
    let active = true, generation = 0;
    const accept = (next: Session | null) => {
      if (!active || offlineAccount.blocked()) return;
      if (next) {
        setSession(offlineAccount.remember(next));
        setNeedsSignIn(false);
      } else {
        // Expired/revoked credentials stop cloud sync, but never strand local books.
        setNeedsSignIn(Boolean(offlineAccount.read()));
      }
    };
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => {
      generation++;
      accept(next); // No async auth calls inside the SDK's locked callback.
    });
    const restore = () => {
      const started = generation;
      void supabase.auth.getSession().then(({ data, error }) => {
        if (active && generation === started) {
          if (!error) accept(data.session);
          else setNeedsSignIn(Boolean(offlineAccount.read()));
        }
      }).catch(() => { /* Local cache remains available during a network failure. */ });
    };
    restore();
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') restore(); });
    return () => { active = false; subscription.unsubscribe(); foreground.remove(); };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return { error: error.message };
      if (data.session) {
        setSession(offlineAccount.remember(data.session));
        setNeedsSignIn(false);
      }
      return { error: null };
    } catch { return { error: 'Sign-in needs an internet connection. Your saved library is still available.' }; }
  }, []);
  const signUp = useCallback(async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) return { error: error.message };
      if (data.session) { setSession(offlineAccount.remember(data.session)); setNeedsSignIn(false); }
      return { error: null };
    } catch { return { error: 'Connect to the internet to create an account.' }; }
  }, []);
  const signOut = useCallback(async () => {
    // Persist the sign-out immediately. Even a late refresh or a failed logout
    // request cannot silently reopen this account on the next offline launch.
    offlineAccount.forget();
    setSession(null);
    setNeedsSignIn(false);
    void supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }, []);
  const value = useMemo(() => ({ session, loading: false, needsSignIn, signIn, signUp, signOut }), [session, needsSignIn, signIn, signUp, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used within SessionProvider');
  return value;
}
