/**
 * Persistence for generated Study artefacts.
 *
 * Generated material used to live only in React state inside the tool pane, so switching tools
 * (or reloading) lost it — and the student paid for that generation. Artefacts are now cached in
 * IndexedDB per bank + tool, which also means reopening the tab shows the previous result without
 * spending another request.
 */

import type { ForgeArtifact } from '../../worker/tools/studyForge';

export interface StoredArtifact {
  /** Composite key: `${bankId}::${kind}` */
  id: string;
  bankId: string;
  kind: string;
  artifact: ForgeArtifact;
  modelUsed?: string;
  createdAt: number;
}

/**
 * Minimal IndexedDB contract, so this module has no dependency on the app's Dexie schema.
 *
 * This is a SEPARATE database on purpose. Dexie owns `PracticeExamBookletDB` and manages its
 * version number; opening the same database here with our own version fought Dexie and threw
 * `VersionError: The requested version (3) is less than the existing version (20)`, which silently
 * lost every artefact. A dedicated store cannot collide with the schema migrations.
 */
const DB_NAME = 'PracticeExamStudyArtifacts';
const STORE = 'artifacts';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('bankId', 'bankId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const keyFor = (bankId: string, kind: string) => `${bankId}::${kind}`;

/** Composite key for one artefact slot. Exported so callers and tests agree on the format. */
export function buildArtifactKey(bankId: string, kind: string): string {
  return keyFor(bankId, kind);
}

/**
 * Whether a stored artefact still describes the current bank.
 *
 * A study guide generated from 100 questions is misleading once the bank has 140, so the count is
 * compared before restoring. An unknown count is treated as unchanged rather than discarding a
 * usable result.
 */
export function shouldRestoreArtifact(
  stored: { createdAt: number; questionCount?: number } | null,
  current: { questionCount?: number }
): boolean {
  if (!stored) return false;
  if (stored.questionCount === undefined || current.questionCount === undefined) return true;
  return stored.questionCount === current.questionCount;
}

/**
 * Saves (or replaces) the artefact for one bank + kind. Resolves `true` once it is stored and
 * `false` when storage is unavailable, so the UI only says "saved" when it really is. Never
 * throws: callers that ignore the result keep working as before.
 */
export async function saveArtifact(params: {
  bankId: string;
  kind: string;
  artifact: ForgeArtifact;
  modelUsed?: string;
}): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put({
        id: keyFor(params.bankId, params.kind),
        bankId: params.bankId,
        kind: params.kind,
        artifact: params.artifact,
        modelUsed: params.modelUsed,
        createdAt: Date.now()
      } satisfies StoredArtifact);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (err) {
    // Persistence is a convenience: never break generation because storage is unavailable
    // (private mode, quota exceeded). Log loudly so a real failure is not invisible.
    console.warn('[artifactStore] save failed:', err);
    return false;
  }
}

export async function loadArtifact(bankId: string, kind: string): Promise<StoredArtifact | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredArtifact | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(keyFor(bankId, kind));
      req.onsuccess = () => resolve(req.result as StoredArtifact | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record ?? null;
  } catch (err) {
    console.warn('[artifactStore] load failed:', err);
    return null;
  }
}

export async function deleteArtifact(bankId: string, kind: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(keyFor(bankId, kind));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}

/** Removes every stored artefact for a bank (called when the bank is deleted). */
export async function deleteArtifactsForBank(bankId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const index = tx.objectStore(STORE).index('bankId');
      const req = index.openKeyCursor(IDBKeyRange.only(bankId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        tx.objectStore(STORE).delete(cursor.primaryKey);
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}
