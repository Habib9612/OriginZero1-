import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { apiRequest } from '@/src/lib/apiClient';
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import type {
  ApiKeySummary,
  ProjectSummary,
  RequestListItem,
} from '@/src/components/dashboard/types';

export interface FirebaseUserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  plan: 'free' | 'starter' | 'pro' | 'scale' | 'enterprise';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseProjectDoc {
  projectId: string;
  userId: string;
  orgId: string;
  name: string;
  environment: 'development' | 'production';
  keyCount: number;
  requestCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseApiKeyDoc {
  keyId: string;
  userId: string;
  label: string;
  prefix: string;
  status: 'active' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseRetrievalDoc {
  retrievalId: string;
  userId: string;
  url: string;
  layer: 'ghost' | 'lite_http' | 'edge' | 'live_browser';
  status: 'ok' | 'error' | 'blocked';
  createdAt?: unknown;
}

export interface FirebaseSpaceDoc {
  spaceId: string;
  userId: string;
  name: string;
  visibility: 'private' | 'workspace' | 'org' | 'public';
  artifactCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseDatasetDoc {
  datasetId: string;
  userId: string;
  name: string;
  status: 'draft' | 'ready' | 'archived' | 'active';
  recordCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseConnectorDoc {
  connectorId: string;
  userId: string;
  provider: string;
  displayName: string;
  status: 'available' | 'configured' | 'connected' | 'synchronizing' | 'failed' | 'disconnected';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FirebaseWorkspaceSnapshot {
  profile: FirebaseUserProfileDoc | null;
  projects: FirebaseProjectDoc[];
  apiKeys: FirebaseApiKeyDoc[];
  retrievals: FirebaseRetrievalDoc[];
  spaces: FirebaseSpaceDoc[];
  datasets: FirebaseDatasetDoc[];
  connectors: FirebaseConnectorDoc[];
}

export interface FirebaseSyncSummary {
  syncedAt: string;
  updatedCount: number;
  totals: {
    projects: number;
    apiKeys: number;
    retrievals: number;
    spaces: number;
    datasets: number;
    connectors: number;
  };
  snapshot: FirebaseWorkspaceSnapshot;
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 1 && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(val: string, minLen: number, maxLen: number, fallback: string): string {
  const trimmed = String(val || '').trim();
  const base = trimmed.length >= minLen ? trimmed : fallback;
  return base.slice(0, maxLen);
}

function normalizeLayer(raw: string | undefined): FirebaseRetrievalDoc['layer'] {
  const val = String(raw || '').toLowerCase();
  if (val === 'ghost') return 'ghost';
  if (val === 'edge' || val === 'edge_browser' || val === 'shadow') return 'edge';
  if (val === 'live' || val === 'live_browser' || val === 'browser') return 'live_browser';
  return 'lite_http';
}

function normalizeRetrievalStatus(
  failed?: boolean,
  errorCode?: string | null,
  resultStatus?: string
): FirebaseRetrievalDoc['status'] {
  if (String(errorCode || '').toUpperCase().includes('BLOCK')) return 'blocked';
  if (failed || String(resultStatus || '').toLowerCase() === 'error') return 'error';
  return 'ok';
}

function normalizeValidHttpUrl(raw: string | undefined): string | null {
  const url = String(raw || '').trim();
  if (url.length >= 8 && url.length <= 2048 && /^https?:\/\/[^\s]+$/.test(url)) {
    return url;
  }
  return null;
}

function assertVerifiedUser(user: User): string {
  if (!user?.uid || !user.emailVerified) {
    throw new Error('Verified Google sign-in is required before syncing data to Firebase.');
  }
  return sanitizeFirestoreId(user.uid, 'usr');
}

export async function ensureUserProfileInFirestore(
  user: User,
  overrides?: { displayName?: string; email?: string }
): Promise<boolean> {
  const uid = assertVerifiedUser(user);
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const email = clampString(
    overrides?.email || user.email || '',
    3,
    254,
    `${uid}@originzero.local`
  );
  const displayName = clampString(
    overrides?.displayName || user.displayName || email.split('@')[0] || 'OriginZero User',
    1,
    120,
    'OriginZero User'
  );

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        email,
        displayName,
        plan: 'free',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    }

    const existing = snap.data() as Partial<FirebaseUserProfileDoc>;
    if (existing.displayName !== displayName || existing.email !== email) {
      await updateDoc(ref, {
        displayName,
        email,
        updatedAt: serverTimestamp(),
      });
      return true;
    }
    return false;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncProjectsToFirestore(
  user: User,
  projects: ProjectSummary[]
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const proj of projects.slice(0, 50)) {
    const projectId = sanitizeFirestoreId(proj.projectId, 'proj');
    const orgId = sanitizeFirestoreId(proj.orgId || 'org_default', 'org');
    const name = clampString(proj.name, 1, 120, projectId);
    const environment: 'development' | 'production' =
      proj.environment === 'production' ? 'production' : 'development';
    const keyCount = Math.max(0, Math.floor(Number(proj.keyCount || 0)));
    const requestCount = Math.max(0, Math.floor(Number(proj.requestCount || 0)));
    const path = `users/${uid}/projects/${projectId}`;
    const ref = doc(db, 'users', uid, 'projects', projectId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          projectId,
          userId: uid,
          orgId,
          name,
          environment,
          keyCount,
          requestCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        updates += 1;
      } else {
        const existing = snap.data() as Partial<FirebaseProjectDoc>;
        if (
          existing.name !== name ||
          existing.environment !== environment ||
          existing.keyCount !== keyCount ||
          existing.requestCount !== requestCount
        ) {
          await updateDoc(ref, {
            name,
            environment,
            keyCount,
            requestCount,
            updatedAt: serverTimestamp(),
          });
          updates += 1;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function syncApiKeysToFirestore(
  user: User,
  keys: ApiKeySummary[]
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const key of keys.slice(0, 50)) {
    const keyId = sanitizeFirestoreId(key.keyId, 'key');
    const label = clampString(key.label || keyId, 1, 100, keyId);
    const rawPrefix = (key.keyPrefix || 'oz_live').trim();
    const prefix = (rawPrefix.length >= 4 ? rawPrefix : rawPrefix.padEnd(4, '_')).slice(0, 32);
    const targetStatus: 'active' | 'revoked' = key.isRevoked ? 'revoked' : 'active';
    const path = `users/${uid}/api_keys/${keyId}`;
    const ref = doc(db, 'users', uid, 'api_keys', keyId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        // Security rules require initial creation status to be 'active'
        await setDoc(ref, {
          keyId,
          userId: uid,
          label,
          prefix,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (targetStatus === 'revoked') {
          await updateDoc(ref, {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          });
        }
        updates += 1;
      } else {
        const existing = snap.data() as Partial<FirebaseApiKeyDoc>;
        if (existing.status === 'active') {
          if (targetStatus === 'revoked') {
            await updateDoc(ref, {
              status: 'revoked',
              updatedAt: serverTimestamp(),
            });
            updates += 1;
          } else if (existing.label !== label) {
            await updateDoc(ref, {
              label,
              updatedAt: serverTimestamp(),
            });
            updates += 1;
          }
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function syncRetrievalsToFirestore(
  user: User,
  items: Array<{
    requestId: string;
    url: string;
    layer?: string;
    selectedLayer?: string;
    failed?: boolean;
    errorCode?: string | null;
    resultStatus?: string;
  }>
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const item of items.slice(0, 50)) {
    const validUrl = normalizeValidHttpUrl(item.url);
    if (!validUrl) continue;

    const retrievalId = sanitizeFirestoreId(item.requestId, 'req');
    const layer = normalizeLayer(item.selectedLayer || item.layer);
    const status = normalizeRetrievalStatus(item.failed, item.errorCode, item.resultStatus);
    const path = `users/${uid}/retrievals/${retrievalId}`;
    const ref = doc(db, 'users', uid, 'retrievals', retrievalId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          retrievalId,
          userId: uid,
          url: validUrl,
          layer,
          status,
          createdAt: serverTimestamp(),
        });
        updates += 1;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function syncSpacesToFirestore(
  user: User,
  spaces: Array<{ spaceId?: string; id?: string; name?: string; visibility?: string; artifactCount?: number }>
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const sp of spaces.slice(0, 50)) {
    const rawId = sp.spaceId || sp.id;
    if (!rawId) continue;
    const spaceId = sanitizeFirestoreId(rawId, 'spc');
    const name = clampString(sp.name || spaceId, 1, 120, spaceId);
    const visRaw = String(sp.visibility || 'workspace').toLowerCase();
    const visibility: FirebaseSpaceDoc['visibility'] =
      visRaw === 'private' || visRaw === 'org' || visRaw === 'public' ? visRaw : 'workspace';
    const artifactCount = Math.max(0, Math.floor(Number(sp.artifactCount || 0)));
    const path = `users/${uid}/spaces/${spaceId}`;
    const ref = doc(db, 'users', uid, 'spaces', spaceId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          spaceId,
          userId: uid,
          name,
          visibility,
          artifactCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        updates += 1;
      } else {
        const existing = snap.data() as Partial<FirebaseSpaceDoc>;
        if (
          existing.name !== name ||
          existing.visibility !== visibility ||
          existing.artifactCount !== artifactCount
        ) {
          await updateDoc(ref, {
            name,
            visibility,
            artifactCount,
            updatedAt: serverTimestamp(),
          });
          updates += 1;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function syncDatasetsToFirestore(
  user: User,
  datasets: Array<{ datasetId?: string; id?: string; name?: string; status?: string; recordCount?: number }>
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const ds of datasets.slice(0, 50)) {
    const rawId = ds.datasetId || ds.id;
    if (!rawId) continue;
    const datasetId = sanitizeFirestoreId(rawId, 'ds');
    const name = clampString(ds.name || datasetId, 1, 140, datasetId);
    const stRaw = String(ds.status || 'ready').toLowerCase();
    const status: FirebaseDatasetDoc['status'] =
      stRaw === 'draft' || stRaw === 'archived' || stRaw === 'active' ? stRaw : 'ready';
    const recordCount = Math.max(0, Math.floor(Number(ds.recordCount || 0)));
    const path = `users/${uid}/datasets/${datasetId}`;
    const ref = doc(db, 'users', uid, 'datasets', datasetId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          datasetId,
          userId: uid,
          name,
          status,
          recordCount,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        updates += 1;
      } else {
        const existing = snap.data() as Partial<FirebaseDatasetDoc>;
        if (
          existing.name !== name ||
          existing.status !== status ||
          existing.recordCount !== recordCount
        ) {
          await updateDoc(ref, {
            name,
            status,
            recordCount,
            updatedAt: serverTimestamp(),
          });
          updates += 1;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function syncConnectorsToFirestore(
  user: User,
  connectors: Array<{ connectorId?: string; id?: string; provider?: string; displayName?: string; status?: string }>
): Promise<number> {
  const uid = assertVerifiedUser(user);
  let updates = 0;

  for (const conn of connectors.slice(0, 50)) {
    const rawId = conn.connectorId || conn.id;
    if (!rawId) continue;
    const connectorId = sanitizeFirestoreId(rawId, 'conn');
    const provider = clampString(conn.provider || 'custom', 1, 64, 'custom');
    const displayName = clampString(conn.displayName || provider, 1, 120, provider);
    const stRaw = String(conn.status || 'configured').toLowerCase();
    const status: FirebaseConnectorDoc['status'] =
      stRaw === 'available' ||
      stRaw === 'connected' ||
      stRaw === 'synchronizing' ||
      stRaw === 'failed' ||
      stRaw === 'disconnected'
        ? stRaw
        : 'configured';
    const path = `users/${uid}/connectors/${connectorId}`;
    const ref = doc(db, 'users', uid, 'connectors', connectorId);

    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          connectorId,
          userId: uid,
          provider,
          displayName,
          status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        updates += 1;
      } else {
        const existing = snap.data() as Partial<FirebaseConnectorDoc>;
        if (existing.displayName !== displayName || existing.status !== status) {
          await updateDoc(ref, {
            displayName,
            status,
            updatedAt: serverTimestamp(),
          });
          updates += 1;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  return updates;
}

export async function submitWaitlistToFirestore(input: {
  email: string;
  workload: string;
  url?: string;
}): Promise<string> {
  const waitlistId = sanitizeFirestoreId(
    `wl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    'wl'
  );
  const path = `waitlist/${waitlistId}`;
  const validUrl = input.url ? normalizeValidHttpUrl(input.url) : null;

  try {
    await setDoc(doc(db, 'waitlist', waitlistId), {
      waitlistId,
      email: clampString(input.email, 3, 254, 'unknown@originzero.local'),
      workload: clampString(input.workload, 1, 500, 'Research & Autonomous RAG'),
      ...(validUrl ? { url: validUrl } : {}),
      createdAt: serverTimestamp(),
    });
    return waitlistId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function listUserSubcollection<T>(uid: string, subcollection: string): Promise<T[]> {
  const path = `users/${uid}/${subcollection}`;
  try {
    const q = query(
      collection(db, 'users', uid, subcollection),
      where('userId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadFirebaseWorkspaceSnapshot(
  user: User
): Promise<FirebaseWorkspaceSnapshot> {
  const uid = assertVerifiedUser(user);
  const userPath = `users/${uid}`;

  let profile: FirebaseUserProfileDoc | null = null;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    profile = snap.exists() ? (snap.data() as FirebaseUserProfileDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const [projects, apiKeys, retrievals, spaces, datasets, connectors] = await Promise.all([
    listUserSubcollection<FirebaseProjectDoc>(uid, 'projects'),
    listUserSubcollection<FirebaseApiKeyDoc>(uid, 'api_keys'),
    listUserSubcollection<FirebaseRetrievalDoc>(uid, 'retrievals'),
    listUserSubcollection<FirebaseSpaceDoc>(uid, 'spaces'),
    listUserSubcollection<FirebaseDatasetDoc>(uid, 'datasets'),
    listUserSubcollection<FirebaseConnectorDoc>(uid, 'connectors'),
  ]);

  return {
    profile,
    projects,
    apiKeys,
    retrievals,
    spaces,
    datasets,
    connectors,
  };
}

export async function syncAllWorkspaceToFirebase(user: User): Promise<FirebaseSyncSummary> {
  assertVerifiedUser(user);

  const [settingsRes, projectsRes, keysRes, reqRes, spacesRes, datasetsRes, connectorsRes] =
    await Promise.all([
      apiRequest<{ user?: { name?: string; email?: string } | null }>('/api/settings').catch(() => null),
      apiRequest<{ projects?: ProjectSummary[] }>('/api/projects').catch(() => null),
      apiRequest<{ keys?: ApiKeySummary[] }>('/api/keys').catch(() => null),
      apiRequest<{ items?: RequestListItem[] }>('/api/requests?limit=50').catch(() => null),
      apiRequest<{ spaces?: Array<any> }>('/api/model-intelligence/spaces').catch(() => null),
      apiRequest<{ datasets?: Array<any> }>('/api/model-intelligence/datasets').catch(() => null),
      apiRequest<{ connectors?: Array<any> }>('/api/model-intelligence/connectors').catch(() => null),
    ]);

  let updatedCount = 0;

  // Parent /users/{uid} must exist before any Master-Gated subcollection writes
  const profileUpdated = await ensureUserProfileInFirestore(user, {
    displayName: settingsRes?.user?.name || user.displayName || undefined,
    email: user.email || settingsRes?.user?.email || undefined,
  });
  if (profileUpdated) updatedCount += 1;

  const [projCount, keyCount, reqCount, spaceCount, dsCount, connCount] = await Promise.all([
    syncProjectsToFirestore(user, projectsRes?.projects || []),
    syncApiKeysToFirestore(user, keysRes?.keys || []),
    syncRetrievalsToFirestore(user, reqRes?.items || []),
    syncSpacesToFirestore(user, spacesRes?.spaces || []),
    syncDatasetsToFirestore(user, datasetsRes?.datasets || []),
    syncConnectorsToFirestore(user, connectorsRes?.connectors || []),
  ]);

  updatedCount += projCount + keyCount + reqCount + spaceCount + dsCount + connCount;

  const snapshot = await loadFirebaseWorkspaceSnapshot(user);

  return {
    syncedAt: new Date().toISOString(),
    updatedCount,
    totals: {
      projects: snapshot.projects.length,
      apiKeys: snapshot.apiKeys.length,
      retrievals: snapshot.retrievals.length,
      spaces: snapshot.spaces.length,
      datasets: snapshot.datasets.length,
      connectors: snapshot.connectors.length,
    },
    snapshot,
  };
}
