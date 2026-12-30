import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutFirebase, testConnection } from '@/src/lib/firebase';
import {
  ensureUserProfileInFirestore,
  loadFirebaseWorkspaceSnapshot,
  syncAllWorkspaceToFirebase,
  type FirebaseSyncSummary,
  type FirebaseWorkspaceSnapshot,
} from '@/src/lib/firestoreSync';

interface FirebaseContextValue {
  authReady: boolean;
  user: User | null;
  connected: boolean | null;
  signingIn: boolean;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastUpdatedCount: number | null;
  syncError: string | null;
  snapshot: FirebaseWorkspaceSnapshot | null;
  connectGoogleAccount: () => Promise<User | null>;
  disconnectGoogleAccount: () => Promise<void>;
  refreshFromFirebase: () => Promise<FirebaseWorkspaceSnapshot | null>;
  syncAllToFirebase: () => Promise<FirebaseSyncSummary | null>;
}

const EMPTY_SNAPSHOT: FirebaseWorkspaceSnapshot = {
  profile: null,
  projects: [],
  apiKeys: [],
  retrievals: [],
  spaces: [],
  datasets: [],
  connectors: [],
};

const FirebaseContext = createContext<FirebaseContextValue>({
  authReady: false,
  user: null,
  connected: null,
  signingIn: false,
  syncing: false,
  lastSyncedAt: null,
  lastUpdatedCount: null,
  syncError: null,
  snapshot: null,
  connectGoogleAccount: async () => null,
  disconnectGoogleAccount: async () => {},
  refreshFromFirebase: async () => null,
  syncAllToFirebase: async () => null,
});

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastUpdatedCount, setLastUpdatedCount] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<FirebaseWorkspaceSnapshot | null>(null);

  const refreshFromFirebase = useCallback(async (): Promise<FirebaseWorkspaceSnapshot | null> => {
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) {
      setSnapshot(null);
      return null;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      await ensureUserProfileInFirestore(activeUser);
      const data = await loadFirebaseWorkspaceSnapshot(activeUser);
      setSnapshot(data);
      return data;
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to load data from Firebase.');
      return null;
    } finally {
      setSyncing(false);
    }
  }, []);

  const syncAllToFirebase = useCallback(async (): Promise<FirebaseSyncSummary | null> => {
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) {
      setSyncError('Connect a verified Google account to update data in Firebase.');
      return null;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      const summary = await syncAllWorkspaceToFirebase(activeUser);
      setSnapshot(summary.snapshot);
      setLastSyncedAt(summary.syncedAt);
      setLastUpdatedCount(summary.updatedCount);
      return summary;
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync workspace to Firebase.');
      return null;
    } finally {
      setSyncing(false);
    }
  }, []);

  const connectGoogleAccount = useCallback(async (): Promise<User | null> => {
    setSigningIn(true);
    setSyncError(null);
    try {
      const signedInUser = await signInWithGoogle();
      setUser(signedInUser);
      if (signedInUser.emailVerified) {
        await ensureUserProfileInFirestore(signedInUser);
        const data = await loadFirebaseWorkspaceSnapshot(signedInUser);
        setSnapshot(data);
      }
      return signedInUser;
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Google sign-in failed.');
      return null;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const disconnectGoogleAccount = useCallback(async (): Promise<void> => {
    await signOutFirebase();
    setUser(null);
    setSnapshot(EMPTY_SNAPSHOT);
    setLastSyncedAt(null);
    setLastUpdatedCount(null);
    setSyncError(null);
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser?.emailVerified) {
        void refreshFromFirebase();
      } else {
        setSnapshot(null);
      }
    });

    void testConnection().then((ok) => {
      if (active) setConnected(ok);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [refreshFromFirebase]);

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        user,
        connected,
        signingIn,
        syncing,
        lastSyncedAt,
        lastUpdatedCount,
        syncError,
        snapshot,
        connectGoogleAccount,
        disconnectGoogleAccount,
        refreshFromFirebase,
        syncAllToFirebase,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useFirebase() {
  return useContext(FirebaseContext);
}
