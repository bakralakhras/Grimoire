import { PropsWithChildren, useEffect } from 'react';
import { librarySync } from '@/data/library-sync';
import { useSession } from '@/providers/session-provider';
export function LibrarySyncProvider({children}:PropsWithChildren){
  const {session}=useSession();const userId=session?.user.id;
  useEffect(()=>{
    if(!userId)return;
    return librarySync(userId).start();
  },[userId]);
  return children;
}
