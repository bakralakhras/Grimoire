import 'react-native-url-polyfill/auto';
import 'expo-sqlite/localStorage/install';

import { createClient, processLock } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { createOfflineAccountStore } from './offline-account';
import { createBoundedFetch } from './network-fetch';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabasePublishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    'Sanctum is missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
  );
}

export const authStorageKey = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
export const offlineAccount = createOfflineAccountStore(localStorage, authStorageKey + ':offline-account', authStorageKey);
// Read before constructing the SDK: expired-session recovery can need a network.
offlineAccount.read();

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  global: { fetch: createBoundedFetch(fetch) },
  auth: {
    storage: localStorage,
    storageKey: authStorageKey,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    lock: processLock,
  },
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});
