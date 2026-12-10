import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  collection,
  onSnapshot,
  query,
  limit,
  orderBy,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './config';

export interface FirebaseApiKeyDoc {
  keyId: string;
  userId: string;
  label: string;
  prefix: string;
  status: 'active' | 'revoked';
  createdAt: string;
  revokedAt?: string;
}

export interface FirebaseRetrievalDoc {
  id: string;
  userId: string;
  url: string;
  domain?: string;
  selectedLayer: string;
  policy: string;
  latencyMs: number;
  qualityScore: number;
  cacheStatus: string;
  markdownSummary?: string;
  createdAt: string;
}

interface FirebaseContextType {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  apiKeys: FirebaseApiKeyDoc[];
  retrievals: FirebaseRetrievalDoc[];
  addWaitlistEntry: (data: { email: string; workload: string; volume: string }) => Promise<void>;
  saveRetrievalToFirestore: (retrieval: Omit<FirebaseRetrievalDoc, 'id' | 'userId' | 'createdAt'>) => Promise<string | null>;
  createApiKeyInFirestore: (label: string, prefix: string) => Promise<string>;
  revokeApiKeyInFirestore: (keyId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextType | undefined>(undefined);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [apiKeys, setApiKeys] = useState<FirebaseApiKeyDoc[]>([]);
  const [retrievals, setRetrievals] = useState<FirebaseRetrievalDoc[]>([]);

  const isAdmin = useMemo(() => {
    return user?.email === 'lhbib.baiga@gmail.com' && !!user.emailVerified;
  }, [user]);

  // Auth state listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);

      if (currentUser) {
        // Sync user profile document without mutating immutable createdAt on existing accounts
        const userDocRef = doc(db, 'users', currentUser.uid);
        const now = new Date().toISOString();
        try {
          const existingSnap = await getDoc(userDocRef);
          if (existingSnap.exists()) {
            await updateDoc(userDocRef, {
              displayName: currentUser.displayName || 'Developer',
              photoURL: currentUser.photoURL || '',
              updatedAt: now,
            });
          } else {
            await setDoc(userDocRef, {
              uid: currentUser.uid,
              email: currentUser.email || '',
              displayName: currentUser.displayName || 'Developer',
              photoURL: currentUser.photoURL || '',
              updatedAt: now,
              createdAt: now,
            });
          }
        } catch (error) {
          console.warn('User profile sync skipped or failed:', error);
        }
      } else {
        setApiKeys([]);
        setRetrievals([]);
      }
    });

    return () => unsubscribe();
  }, []);

  // Listen to user's API Keys in Firestore
  useEffect(() => {
    if (!authReady || !user) {
      setApiKeys([]);
      return;
    }

    const path = `users/${user.uid}/api_keys`;
    const keysQuery = query(collection(db, 'users', user.uid, 'api_keys'), limit(25));

    const unsubscribe = onSnapshot(
      keysQuery,
      (snapshot) => {
        const loadedKeys: FirebaseApiKeyDoc[] = [];
        snapshot.forEach((docSnap) => {
          loadedKeys.push(docSnap.data() as FirebaseApiKeyDoc);
        });
        setApiKeys(loadedKeys);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return () => unsubscribe();
  }, [authReady, user]);

  // Listen to user's Retrieval History in Firestore
  useEffect(() => {
    if (!authReady || !user) {
      setRetrievals([]);
      return;
    }

    const path = `users/${user.uid}/retrievals`;
    const retQuery = query(collection(db, 'users', user.uid, 'retrievals'), limit(30));

    const unsubscribe = onSnapshot(
      retQuery,
      (snapshot) => {
        const loaded: FirebaseRetrievalDoc[] = [];
        snapshot.forEach((docSnap) => {
          loaded.push(docSnap.data() as FirebaseRetrievalDoc);
        });
        setRetrievals(loaded);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );

    return () => unsubscribe();
  }, [authReady, user]);

  const signInWithGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error('Sign-in error:', err);
      throw err;
    }
  };

  const signOut = async () => {
    try {
      await firebaseSignOut(auth);
    } catch (err) {
      console.error('Sign-out error:', err);
      throw err;
    }
  };

  const addWaitlistEntry = async (data: { email: string; workload: string; volume: string }) => {
    const waitlistId = 'wl_' + Math.random().toString(36).substring(2, 12);
    const path = `waitlist/${waitlistId}`;
    try {
      await setDoc(doc(db, 'waitlist', waitlistId), {
        id: waitlistId,
        email: data.email.trim(),
        workload: data.workload,
        volume: data.volume,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  };

  const createApiKeyInFirestore = async (label: string, prefix: string): Promise<string> => {
    if (!user) throw new Error('Authentication required to generate key in Firestore');
    const keyId = 'key_' + Math.random().toString(36).substring(2, 14);
    const path = `users/${user.uid}/api_keys/${keyId}`;
    try {
      const newKey: FirebaseApiKeyDoc = {
        keyId,
        userId: user.uid,
        label: label.trim() || 'Pilot Key',
        prefix,
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'users', user.uid, 'api_keys', keyId), newKey);
      return keyId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  };

  const revokeApiKeyInFirestore = async (keyId: string) => {
    if (!user) return;
    const path = `users/${user.uid}/api_keys/${keyId}`;
    try {
      await updateDoc(doc(db, 'users', user.uid, 'api_keys', keyId), {
        status: 'revoked',
        revokedAt: new Date().toISOString(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const saveRetrievalToFirestore = async (
    retrieval: Omit<FirebaseRetrievalDoc, 'id' | 'userId' | 'createdAt'>
  ): Promise<string | null> => {
    if (!user) return null;
    const id = 'oz_' + Math.random().toString(36).substring(2, 14);
    const path = `users/${user.uid}/retrievals/${id}`;
    try {
      const record: FirebaseRetrievalDoc = {
        ...retrieval,
        id,
        userId: user.uid,
        createdAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'users', user.uid, 'retrievals', id), record);
      return id;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  };

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        signInWithGoogle,
        signOut,
        apiKeys,
        retrievals,
        addWaitlistEntry,
        createApiKeyInFirestore,
        revokeApiKeyInFirestore,
        saveRetrievalToFirestore,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase() {
  const context = useContext(FirebaseContext);
  if (!context) {
    throw new Error('useFirebase must be used within a FirebaseProvider');
  }
  return context;
}
