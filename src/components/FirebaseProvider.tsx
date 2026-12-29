import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, testConnection } from '@/src/lib/firebase';

interface FirebaseContextValue {
  authReady: boolean;
  user: User | null;
  connected: boolean | null;
}

const FirebaseContext = createContext<FirebaseContextValue>({
  authReady: false,
  user: null,
  connected: null,
});

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
    });

    void testConnection().then((ok) => {
      if (active) setConnected(ok);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <FirebaseContext.Provider value={{ authReady, user, connected }}>
      {children}
    </FirebaseContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useFirebase() {
  return useContext(FirebaseContext);
}
