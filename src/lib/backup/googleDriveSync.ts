/**
 * Google Drive 1-Click Sync & Cloud Backup Integration
 *
 * Implements client-side OAuth 2.0 with Google Identity Services (GIS),
 * private isolated `appDataFolder` storage, REST API v3 fetch-based
 * multipart upload/download, silent token renewal, and 1-click cloud sync.
 */

import type {
  PracticeExamBackupPayload,
  StoredGoogleAuth,
  DriveBackupSnapshot,
  GoogleDriveSyncState
} from './types';
import { createFullBackupPayload } from './backupEngine';

export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const BACKUP_FILE_NAME = 'practice-exam-backup-latest.json';
export const DEFAULT_CLIENT_ID =
  (typeof import.meta !== 'undefined' && (import.meta as any)?.env?.VITE_GOOGLE_CLIENT_ID) ||
  '1088725807183-practiceexam.apps.googleusercontent.com';

const SYNC_DB_NAME = 'PracticeExamSyncMeta';
const SYNC_DB_VERSION = 1;
const STORE_NAME = 'sync_meta';
const LOCAL_STORAGE_KEY = 'practice_exam_google_auth';
const BOUNDARY_PREFIX = 'practice_exam_boundary_';

export type DriveSyncStatusType = 'synced' | 'syncing' | 'error' | 'reauth_needed' | 'disconnected';

export interface GoogleDriveSyncStatus extends GoogleDriveSyncState {
  accountEmail?: string;
  lastSyncTimestamp?: number;
  status: DriveSyncStatusType;
  latestFileId?: string;
}

// Module-level state
let configuredClientId: string = DEFAULT_CLIENT_ID;
let gisTokenClient: any = null;
let activeTokenCallback: ((resp: any) => void) | null = null;
let inMemoryAuth: StoredGoogleAuth | null = null;
let currentSyncStatus: GoogleDriveSyncStatus = {
  connected: false,
  status: 'disconnected',
  lastStatus: 'idle',
  lastSyncTime: null
};

// ============================================================================
// Storage & Persistence Helpers
// ============================================================================

function readLocalStorageAuth(): StoredGoogleAuth | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeLocalStorageAuth(auth: StoredGoogleAuth | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (auth) {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(auth));
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }
  } catch {
    // Ignore localStorage write failure in restricted environments
  }
}

async function readIdbAuth(): Promise<StoredGoogleAuth | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(SYNC_DB_NAME, SYNC_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const getReq = store.get('google_drive_auth');
          getReq.onsuccess = () => {
            db.close();
            resolve(getReq.result || null);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbAuth(auth: StoredGoogleAuth | null): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(SYNC_DB_NAME, SYNC_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          if (auth) {
            store.put(auth);
          } else {
            store.delete('google_drive_auth');
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getStoredAuth(): Promise<StoredGoogleAuth | null> {
  if (inMemoryAuth) return inMemoryAuth;
  const local = readLocalStorageAuth();
  if (local) {
    inMemoryAuth = local;
    return inMemoryAuth;
  }
  const idb = await readIdbAuth();
  if (idb) {
    inMemoryAuth = idb;
    writeLocalStorageAuth(idb);
    return inMemoryAuth;
  }
  return null;
}

export async function saveStoredAuth(auth: StoredGoogleAuth | null): Promise<void> {
  inMemoryAuth = auth;
  writeLocalStorageAuth(auth);
  await writeIdbAuth(auth);

  if (auth && auth.connected) {
    currentSyncStatus = {
      ...currentSyncStatus,
      connected: true,
      email: auth.userEmail,
      accountEmail: auth.userEmail,
      status: 'synced',
      lastStatus: 'idle',
      lastError: undefined
    };
  } else {
    currentSyncStatus = {
      ...currentSyncStatus,
      connected: false,
      email: undefined,
      accountEmail: undefined,
      status: 'disconnected',
      lastStatus: 'idle',
      lastError: undefined
    };
  }
}

// ============================================================================
// Google Identity Services (GIS) Token Client
// ============================================================================

/**
 * Loads the official Google Identity Services client script dynamically if not present.
 */
export async function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return;
  if ((window as any).google?.accounts?.oauth2) return;

  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve());
      existingScript.addEventListener('error', (e) => reject(e));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = (e) => reject(new Error(`Failed to load Google Identity Services: ${e}`));
    document.head.appendChild(script);
  });
}

/**
 * Initializes or updates the GIS token client configuration.
 */
export function initGoogleDriveClient(clientId?: string): void {
  if (clientId) {
    configuredClientId = clientId;
  }

  const googleObj =
    (typeof window !== 'undefined' && (window as any).google) ||
    (typeof globalThis !== 'undefined' && (globalThis as any).google);

  if (!googleObj?.accounts?.oauth2) {
    return;
  }

  gisTokenClient = googleObj.accounts.oauth2.initTokenClient({
    client_id: configuredClientId,
    scope: DRIVE_APPDATA_SCOPE,
    callback: (resp: any) => {
      if (activeTokenCallback) {
        activeTokenCallback(resp);
      }
    }
  });
}

/**
 * Technical plan § 3.1 callback-based auth initialization.
 */
export function initGoogleDriveAuth(
  clientId: string,
  onSuccess: (token: string, expiresIn: number) => void,
  onError: (err: unknown) => void
): void {
  configuredClientId = clientId;
  const googleObj =
    (typeof window !== 'undefined' && (window as any).google) ||
    (typeof globalThis !== 'undefined' && (globalThis as any).google);

  if (!googleObj?.accounts?.oauth2) {
    throw new Error('Google Identity Services SDK not loaded.');
  }

  gisTokenClient = googleObj.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: DRIVE_APPDATA_SCOPE,
    callback: (resp: any) => {
      if (resp.error) {
        onError(resp);
        return;
      }
      onSuccess(resp.access_token, Number(resp.expires_in) || 3600);
    }
  });
}

/**
 * Connects Google Drive via user consent prompt.
 */
export async function connectGoogleDrive(
  clientId?: string
): Promise<{ email: string; token: string }> {
  if (clientId) {
    configuredClientId = clientId;
  }

  if (typeof window !== 'undefined' && !(window as any).google?.accounts?.oauth2) {
    await loadGsiScript().catch(() => {});
  }

  initGoogleDriveClient(configuredClientId);

  if (!gisTokenClient) {
    throw new Error('Google Identity Services SDK not loaded or failed to initialize.');
  }

  currentSyncStatus.status = 'syncing';
  currentSyncStatus.lastStatus = 'syncing';

  return new Promise<{ email: string; token: string }>((resolve, reject) => {
    activeTokenCallback = async (resp: any) => {
      if (resp.error) {
        currentSyncStatus.status = 'error';
        currentSyncStatus.lastStatus = 'error';
        currentSyncStatus.lastError = `OAuth error: ${resp.error}`;
        reject(new Error(`Google authorization failed: ${resp.error}`));
        return;
      }

      const accessToken = resp.access_token;
      const expiresIn = Number(resp.expires_in) || 3600;
      const expiresAt = Date.now() + expiresIn * 1000;

      let userEmail = 'student@practiceexam.local';
      try {
        const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (userInfoRes.ok) {
          const info = await userInfoRes.json();
          if (info.email) userEmail = info.email;
        }
      } catch {
        // Fallback email if userinfo endpoint is inaccessible
      }

      const auth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken,
        expiresAt,
        userEmail,
        connected: true
      };

      await saveStoredAuth(auth);

      currentSyncStatus = {
        connected: true,
        email: userEmail,
        accountEmail: userEmail,
        status: 'synced',
        lastStatus: 'idle',
        lastSyncTime: currentSyncStatus.lastSyncTime || null,
        lastSyncTimestamp: currentSyncStatus.lastSyncTimestamp || undefined,
        lastError: undefined
      };

      resolve({ email: userEmail, token: accessToken });
    };

    try {
      gisTokenClient.requestAccessToken({ prompt: 'consent' });
    } catch (err: any) {
      currentSyncStatus.status = 'error';
      currentSyncStatus.lastStatus = 'error';
      currentSyncStatus.lastError = err.message || 'Consent request failed';
      reject(err);
    }
  });
}

/**
 * Clears stored credentials and revokes Google Drive session.
 */
export async function disconnectGoogleDrive(): Promise<void> {
  const auth = await getStoredAuth();
  const googleObj =
    (typeof window !== 'undefined' && (window as any).google) ||
    (typeof globalThis !== 'undefined' && (globalThis as any).google);

  if (auth?.accessToken && googleObj?.accounts?.oauth2?.revoke) {
    try {
      await new Promise<void>((resolve) => {
        googleObj.accounts.oauth2.revoke(auth.accessToken, () => resolve());
      });
    } catch {
      // Ignore revocation failure
    }
  }

  await saveStoredAuth(null);

  currentSyncStatus = {
    connected: false,
    email: undefined,
    accountEmail: undefined,
    status: 'disconnected',
    lastStatus: 'idle',
    lastSyncTime: null,
    lastSyncTimestamp: undefined,
    lastError: undefined
  };
}

/**
 * Returns real-time sync state.
 */
export function getGoogleDriveSyncStatus(): GoogleDriveSyncStatus {
  if (!inMemoryAuth && typeof localStorage !== 'undefined') {
    inMemoryAuth = readLocalStorageAuth();
  }

  if (inMemoryAuth && inMemoryAuth.connected) {
    return {
      connected: true,
      email: inMemoryAuth.userEmail,
      accountEmail: inMemoryAuth.userEmail,
      lastSyncTime: currentSyncStatus.lastSyncTime,
      lastSyncTimestamp: currentSyncStatus.lastSyncTime || undefined,
      lastStatus: currentSyncStatus.lastStatus,
      status: currentSyncStatus.status === 'disconnected' ? 'synced' : currentSyncStatus.status,
      lastError: currentSyncStatus.lastError,
      latestFileId: currentSyncStatus.latestFileId
    };
  }

  return {
    ...currentSyncStatus,
    connected: false,
    email: undefined,
    accountEmail: undefined,
    status: currentSyncStatus.status
  };
}

/**
 * Checks token validity and performs silent renewal if token is expired or within 5 minutes of expiration.
 */
export async function checkAndRefreshToken(options?: { force?: boolean }): Promise<string> {
  const auth = await getStoredAuth();
  if (!auth || !auth.connected) {
    throw new Error('Google Drive is not connected');
  }

  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  if (!options?.force && auth.accessToken && Date.now() < auth.expiresAt - FIVE_MINUTES_MS) {
    return auth.accessToken;
  }

  if (!gisTokenClient) {
    initGoogleDriveClient(configuredClientId);
  }

  if (!gisTokenClient) {
    currentSyncStatus.status = 'reauth_needed';
    currentSyncStatus.lastStatus = 'reconnect_needed';
    currentSyncStatus.lastError = 'Google Identity Services client not initialized';
    throw new Error('GIS client not initialized');
  }

  return new Promise<string>((resolve, reject) => {
    activeTokenCallback = async (resp: any) => {
      if (resp.error) {
        currentSyncStatus.status = 'reauth_needed';
        currentSyncStatus.lastStatus = 'reconnect_needed';
        currentSyncStatus.lastError = `Silent renewal error: ${resp.error}`;
        reject(new Error(`Silent token renewal failed: ${resp.error}`));
        return;
      }

      const expiresIn = Number(resp.expires_in) || 3600;
      const updatedAuth: StoredGoogleAuth = {
        ...auth,
        accessToken: resp.access_token,
        expiresAt: Date.now() + expiresIn * 1000,
        connected: true
      };

      await saveStoredAuth(updatedAuth);
      currentSyncStatus.status = 'synced';
      currentSyncStatus.lastStatus = 'idle';
      currentSyncStatus.lastError = undefined;
      resolve(resp.access_token);
    };

    try {
      gisTokenClient.requestAccessToken({ prompt: '' });
    } catch (err: any) {
      currentSyncStatus.status = 'reauth_needed';
      currentSyncStatus.lastStatus = 'reconnect_needed';
      currentSyncStatus.lastError = err.message || 'requestAccessToken failed';
      reject(err);
    }
  });
}

// ============================================================================
// Google Drive REST API v3 Client
// ============================================================================

function parseDriveArgs(arg1: any, arg2?: any, arg3?: any) {
  let server: any = undefined;
  let token: string | undefined = undefined;
  let payloadOrId: any = undefined;

  if (arg1 && typeof arg1 === 'object' && typeof arg2 === 'string') {
    server = arg1;
    token = arg2;
    payloadOrId = arg3;
  } else if (arg3 !== undefined) {
    // Three args without a server object: (null, token?, fileId). Before this branch the
    // modal's downloadBackupFromDrive(server, token, targetId) call with no server collapsed
    // into the single-arg form and threw "valid Drive fileId required" — cloud restore was
    // dead from the UI (quality-round-7 P1).
    token = typeof arg2 === 'string' ? arg2 : undefined;
    payloadOrId = arg3;
  } else if (typeof arg1 === 'string' && arg2 !== undefined) {
    token = arg1;
    payloadOrId = arg2;
  } else {
    payloadOrId = arg1;
  }

  return { server, token, payloadOrId };
}

function getFetchFunction(server?: any) {
  if (server && typeof server.handleFetch === 'function') {
    return (url: string, init?: RequestInit) => server.handleFetch(url, init);
  }
  return (url: string, init?: RequestInit) => globalThis.fetch(url, init);
}

/**
 * Builds standard RFC 2387 multipart/related body for Google Drive upload API.
 */
export function buildMultipartBody(
  metadata: object,
  payload: object,
  boundary: string = `${BOUNDARY_PREFIX}${Date.now()}`
): { boundary: string; body: string } {
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    JSON.stringify(payload),
    `--${boundary}--`
  ].join('\r\n');

  return { boundary, body };
}

/**
 * Searches appDataFolder for existing 'practice-exam-backup-latest.json' file ID.
 */
export async function findBackupFileId(accessToken?: string, server?: any): Promise<string | null> {
  const token = accessToken || (await checkAndRefreshToken());
  const fetchFn = getFetchFunction(server);

  const searchUrl =
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name='practice-exam-backup-latest.json' and trashed=false&fields=files(id, name, modifiedTime, size, appProperties)&pageSize=1";

  const res = await fetchFn(searchUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    // This is a SEARCH failure — labelling it 'Drive upload failed' made callers misroute
    // the error (quality-round-7 #9).
    throw new Error(`Drive search failed (${res.status}): ${JSON.stringify(errBody)}`);
  }

  const data = await res.json();
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }
  return null;
}

/**
 * Lists all backup snapshots stored in the private appDataFolder.
 */
export async function listDriveBackups(arg1?: any, arg2?: any): Promise<DriveBackupSnapshot[]> {
  const { server, token: explicitToken } = parseDriveArgs(arg1, arg2);
  const token = explicitToken || (await checkAndRefreshToken());
  const fetchFn = getFetchFunction(server);

  const url =
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name='practice-exam-backup-latest.json' and trashed=false&fields=files(id, name, modifiedTime, size, appProperties)";

  const res = await fetchFn(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    throw new Error(`Failed to list Drive backups (${res.status})`);
  }

  const data = await res.json();
  return (data.files || []).map((f: any) => ({
    fileId: f.id,
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
    size: typeof f.size === 'string' ? parseInt(f.size, 10) : Number(f.size) || 0,
    appProperties: f.appProperties,
    formatVersion: f.appProperties?.formatVersion ? parseInt(f.appProperties.formatVersion, 10) : 1
  }));
}

/**
 * Uploads a PracticeExam backup payload to Google Drive appDataFolder.
 * Automatically checks for an existing file:
 * - Updates via PATCH if already present.
 * - Creates via multipart/related POST if not present.
 */
export async function uploadBackupToDrive(
  arg1: any,
  arg2?: any,
  arg3?: any
): Promise<{ fileId: string; modifiedTime: string }> {
  const { server, token: explicitToken, payloadOrId } = parseDriveArgs(arg1, arg2, arg3);
  const payload = payloadOrId as PracticeExamBackupPayload;

  if (!payload || !payload.meta || !payload.data) {
    throw new Error('A valid PracticeExamBackupPayload is required for Drive upload.');
  }

  const token = explicitToken || (await checkAndRefreshToken());
  const fetchFn = getFetchFunction(server);

  // 1. Check if backup file already exists in appDataFolder
  let existingFileId: string | null = null;
  // A search failure must fail the sync loudly: swallowing it (the old behaviour, minus a
  // TypeError/prefix whitelist) silently fell through to CREATE a duplicate backup file.
  existingFileId = await findBackupFileId(token, server);

  // 2. If file exists, update it via PATCH media upload
  if (existingFileId) {
    const patchUrl = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=media`;
    const patchRes = await fetchFn(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (patchRes.ok) {
      const json = await patchRes.json();
      const result = {
        fileId: json.id || existingFileId,
        modifiedTime: json.modifiedTime || new Date().toISOString()
      };
      currentSyncStatus.latestFileId = result.fileId;
      return result;
    }

    // If 404, file might have been removed remotely -> fall through to multipart POST
    if (patchRes.status !== 404) {
      const errBody = await patchRes.json().catch(() => ({}));
      throw new Error(`Drive upload failed (${patchRes.status}): ${JSON.stringify(errBody)}`);
    }
  }

  // 3. Create initial file via multipart/related POST
  const metadata = {
    name: BACKUP_FILE_NAME,
    parents: ['appDataFolder'],
    description: 'PracticeExam Automated Cloud Backup Snapshot',
    appProperties: {
      app: 'PracticeExam',
      formatVersion: '1',
      dexieSchemaVersion: '5'
    }
  };

  const { boundary, body: multipartBody } = buildMultipartBody(metadata, payload);
  const postUrl = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const postRes = await fetchFn(postUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body: multipartBody
  });

  if (!postRes.ok) {
    const errBody = await postRes.json().catch(() => ({}));
    throw new Error(`Drive upload failed (${postRes.status}): ${JSON.stringify(errBody)}`);
  }

  const json = await postRes.json();
  const result = {
    fileId: json.id,
    modifiedTime: json.modifiedTime || new Date().toISOString()
  };
  currentSyncStatus.latestFileId = result.fileId;
  return result;
}

/**
 * Downloads a backup snapshot from the appDataFolder media endpoint and validates it.
 */
export async function downloadBackupFromDrive(
  arg1: any,
  arg2?: any,
  arg3?: any
): Promise<PracticeExamBackupPayload> {
  const { server, token: explicitToken, payloadOrId } = parseDriveArgs(arg1, arg2, arg3);
  const fileId = payloadOrId;

  if (!fileId || typeof fileId !== 'string') {
    throw new Error('A valid Drive fileId string is required to download a backup.');
  }

  const token = explicitToken || (await checkAndRefreshToken());
  const fetchFn = getFetchFunction(server);

  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await fetchFn(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(`Drive download failed (${res.status}): ${JSON.stringify(errBody)}`);
  }

  const payload = (await res.json()) as PracticeExamBackupPayload;
  if (!payload || !payload.meta || payload.meta.appName !== 'PracticeExam' || !payload.data) {
    throw new Error('Downloaded file is not a valid PracticeExam backup payload');
  }

  return payload;
}

/**
 * End-to-end 1-click cloud sync action:
 * - Refreshes token if needed
 * - Generates full Dexie backup payload
 * - Uploads to Google Drive appDataFolder
 * - Updates sync telemetry
 */
export async function triggerOneClickSync(options?: {
  db?: any;
  server?: any;
}): Promise<{ fileId: string; modifiedTime: string; stats: any }> {
  currentSyncStatus.status = 'syncing';
  currentSyncStatus.lastStatus = 'syncing';
  currentSyncStatus.lastError = undefined;

  try {
    const token = await checkAndRefreshToken();
    const payload = await createFullBackupPayload(options?.db);
    const uploadRes = await uploadBackupToDrive(options?.server, token, payload);

    const now = Date.now();
    currentSyncStatus.lastSyncTime = now;
    currentSyncStatus.lastSyncTimestamp = now;
    currentSyncStatus.latestFileId = uploadRes.fileId;
    currentSyncStatus.status = 'synced';
    currentSyncStatus.lastStatus = 'idle';

    return {
      fileId: uploadRes.fileId,
      modifiedTime: uploadRes.modifiedTime,
      stats: payload.meta.stats
    };
  } catch (err: any) {
    const statusObj = currentSyncStatus as GoogleDriveSyncStatus;
    if (statusObj.status !== 'reauth_needed') {
      currentSyncStatus.status = 'error';
      currentSyncStatus.lastStatus = 'error';
    }
    currentSyncStatus.lastError = err.message || 'One-click sync failed';
    throw err;
  }
}

/** localStorage flag behind Settings' "Sync to Google Drive automatically" switch (default on). */
export const CLOUD_AUTOSYNC_STORAGE_KEY = 'practice-exam-cloud-autosync';
/** Background uploads are spaced at least this far apart. */
export const CLOUD_AUTOSYNC_MIN_INTERVAL_MS = 10 * 60 * 1000;

let lastBackgroundSyncAt = 0;

export function isCloudAutoSyncEnabled(): boolean {
  try {
    return window.localStorage.getItem(CLOUD_AUTOSYNC_STORAGE_KEY) !== 'false';
  } catch {
    return false;
  }
}

export type BackgroundDriveSyncResult =
  'synced' | 'disabled' | 'not_connected' | 'offline' | 'throttled' | 'needs_reconnect';

/**
 * The automatic Drive upload the coordinator runs after changes (the switch used to be stored
 * but never read). It never opens a sign-in popup: browsers block popups without a click, so
 * once the Google token is near expiry it flags "reconnect needed" for Settings instead, and
 * "Sync now" refreshes it with the student's click.
 */
export async function backgroundSyncToDrive(
  payload: PracticeExamBackupPayload,
  options?: { force?: boolean }
): Promise<BackgroundDriveSyncResult> {
  if (!isCloudAutoSyncEnabled()) return 'disabled';
  const auth = await getStoredAuth();
  if (!auth?.connected) return 'not_connected';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  const now = Date.now();
  if (!options?.force && now - lastBackgroundSyncAt < CLOUD_AUTOSYNC_MIN_INTERVAL_MS) {
    return 'throttled';
  }
  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  if (!auth.accessToken || now >= auth.expiresAt - FIVE_MINUTES_MS) {
    currentSyncStatus.status = 'reauth_needed';
    currentSyncStatus.lastStatus = 'reconnect_needed';
    currentSyncStatus.lastError =
      'Automatic Drive backup paused: sign in again with "Sync now" in Settings.';
    return 'needs_reconnect';
  }

  lastBackgroundSyncAt = now;
  currentSyncStatus.status = 'syncing';
  currentSyncStatus.lastStatus = 'syncing';
  try {
    const uploadRes = await uploadBackupToDrive(undefined, auth.accessToken, payload);
    const done = Date.now();
    currentSyncStatus.lastSyncTime = done;
    currentSyncStatus.lastSyncTimestamp = done;
    currentSyncStatus.latestFileId = uploadRes.fileId;
    currentSyncStatus.status = 'synced';
    currentSyncStatus.lastStatus = 'idle';
    currentSyncStatus.lastError = undefined;
    return 'synced';
  } catch (err: any) {
    currentSyncStatus.status = 'error';
    currentSyncStatus.lastStatus = 'error';
    currentSyncStatus.lastError = err?.message || 'Automatic Drive backup failed';
    throw err;
  }
}

/**
 * Test utility to reset internal memory state.
 */
export function resetGoogleDriveState(): void {
  lastBackgroundSyncAt = 0;
  inMemoryAuth = null;
  gisTokenClient = null;
  activeTokenCallback = null;
  currentSyncStatus = {
    connected: false,
    status: 'disconnected',
    lastStatus: 'idle',
    lastSyncTime: null
  };
  writeLocalStorageAuth(null);
}
