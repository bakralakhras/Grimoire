const listeners = new Map<string, Set<() => Promise<void>>>();

export function subscribeManualRefresh(userId: string, refresh: () => Promise<void>) {
  const account = listeners.get(userId) || new Set();
  account.add(refresh); listeners.set(userId, account);
  return () => { account.delete(refresh); if (!account.size) listeners.delete(userId); };
}

export async function refreshCompanionData(userId: string) {
  await Promise.allSettled([...(listeners.get(userId) || [])].map(refresh => refresh()));
}
