import { MobileBook } from '@/types/sanctum';
type Snapshot = { userId: string; books: MobileBook[] };
const listeners = new Set<(snapshot: Snapshot) => void>();
const progressListeners = new Set<(value:{userId:string;book:MobileBook})=>void>();
export function subscribeLibraryProgress(listener:(value:{userId:string;book:MobileBook})=>void) {
  progressListeners.add(listener);
  return ()=>{progressListeners.delete(listener);};
}
export function publishLibraryProgress(value:{userId:string;book:MobileBook}) {
  for(const listener of progressListeners)listener(value);
}
export function subscribeLibrary(listener: (snapshot: Snapshot) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function publishLibrary(snapshot: Snapshot) {
  for (const listener of listeners) listener(snapshot);
}
