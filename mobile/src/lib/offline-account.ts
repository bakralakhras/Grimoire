export type LocalAccount = { user: { id: string; email?: string } };
type AccountStorage = Pick<Storage, 'getItem' | 'setItem'>;

// This is a pointer to an account's local cache, never a cloud credential.
export function createOfflineAccountStore(storage: AccountStorage, key: string, legacyAuthKey: string) {
  const parse = (value: string | null) => { try { return JSON.parse(value || 'null'); } catch { return null; } };
  const account = (value: unknown): LocalAccount | null => {
    const user = (value as LocalAccount | null)?.user;
    if (!user || typeof user.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(user.id)) return null;
    return { user: { id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : {}) } };
  };
  const blocked = () => parse(storage.getItem(key))?.signedOut === true;
  const remember = (value: LocalAccount) => {
    const safe = account(value);
    if (safe) storage.setItem(key, JSON.stringify({ version: 1, ...safe }));
    return safe;
  };
  const read = () => {
    const stored = parse(storage.getItem(key));
    if (stored?.signedOut) return null;
    const saved = account(stored);
    if (saved) return saved;
    // Preserve an existing installation's cache pointer before SDK startup can
    // refresh or remove an expired session. Tokens stay in the SDK's own store.
    const legacy = account(parse(storage.getItem(legacyAuthKey)));
    return legacy ? remember(legacy) : null;
  };
  return { read, remember, blocked, forget: () => storage.setItem(key, JSON.stringify({ version: 1, signedOut: true })) };
}
