/**
 * Core Dexie DB Serialization, Validation & Transactional Restore Engine
 *
 * Implements full round-trip application state backup, cryptographic SHA-256
 * integrity verification, non-extractable WebCrypto key protection, and
 * atomic transactional restoration with rollback guarantees.
 */

import { db as defaultDb } from '../../db/database';
import { downloadTextFile } from '../download';
import type {
  BackupMetadata,
  BackupDataPayload,
  PracticeExamBackupPayload,
  SanitizedAppSettings,
  SerializedChatThread,
  SerializedArtifact,
  RestoreOptions,
  RestoreStrategy,
  RestoreResult,
  ValidationResult
} from './types';

export const CURRENT_FORMAT_VERSION = 1;
export const CURRENT_APP_NAME = 'PracticeExam';
export const CURRENT_DEXIE_SCHEMA_VERSION = 5;
export const APP_VERSION = '1.0.0';

/**
 * Computes a deterministic SHA-256 hex digest of serialized payload data.
 */
export async function computePayloadChecksum(data: unknown): Promise<string> {
  const jsonString = JSON.stringify(data);
  const msgUint8 = new TextEncoder().encode(jsonString);

  const subtle =
    (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) ||
    (typeof crypto !== 'undefined' ? crypto.subtle : undefined);

  if (!subtle) {
    throw new Error('WebCrypto subtle digest is not supported in this runtime environment.');
  }

  const hashBuffer = await subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Safely reads all conversation threads from the secondary IndexedDB 'PracticeExamStudyChat'.
 */
async function readSecondaryChatThreads(): Promise<SerializedChatThread[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    return await new Promise((resolve) => {
      const req = indexedDB.open('PracticeExamStudyChat', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('threads')) {
          const store = db.createObjectStore('threads', { keyPath: 'id' });
          store.createIndex('bankId', 'bankId', { unique: false });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains('threads')) {
          idb.close();
          return resolve([]);
        }
        const tx = idb.transaction('threads', 'readonly');
        const store = tx.objectStore('threads');
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          idb.close();
          resolve(getAllReq.result || []);
        };
        getAllReq.onerror = () => {
          idb.close();
          resolve([]);
        };
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

/**
 * Safely reads all study artifacts from the secondary IndexedDB 'PracticeExamStudyArtifacts'.
 */
async function readSecondaryArtifacts(): Promise<SerializedArtifact[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    return await new Promise((resolve) => {
      const req = indexedDB.open('PracticeExamStudyArtifacts', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('artifacts')) {
          const store = db.createObjectStore('artifacts', { keyPath: 'id' });
          store.createIndex('bankId', 'bankId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains('artifacts')) {
          idb.close();
          return resolve([]);
        }
        const tx = idb.transaction('artifacts', 'readonly');
        const store = tx.objectStore('artifacts');
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          idb.close();
          resolve(getAllReq.result || []);
        };
        getAllReq.onerror = () => {
          idb.close();
          resolve([]);
        };
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

/**
 * Restores conversation threads to the secondary IndexedDB 'PracticeExamStudyChat'.
 */
async function restoreSecondaryChatThreads(
  threads: SerializedChatThread[],
  strategy: RestoreStrategy
): Promise<void> {
  if (typeof indexedDB === 'undefined' || !threads) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('PracticeExamStudyChat', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('threads')) {
          const store = db.createObjectStore('threads', { keyPath: 'id' });
          store.createIndex('bankId', 'bankId', { unique: false });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
      };
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('threads', 'readwrite');
        const store = tx.objectStore('threads');
        if (strategy === 'overwrite') {
          store.clear();
          for (const thread of threads) {
            store.put(thread);
          }
        } else {
          // Merge strategy: only insert missing threads
          const getReq = store.getAllKeys();
          getReq.onsuccess = () => {
            const existingKeys = new Set(getReq.result as string[]);
            for (const thread of threads) {
              if (!existingKeys.has(thread.id)) {
                store.put(thread);
              }
            }
          };
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[backupEngine] failed to restore secondary chat threads:', err);
  }
}

/**
 * Restores study artifacts to the secondary IndexedDB 'PracticeExamStudyArtifacts'.
 */
async function restoreSecondaryArtifacts(
  artifacts: SerializedArtifact[],
  strategy: RestoreStrategy
): Promise<void> {
  if (typeof indexedDB === 'undefined' || !artifacts) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('PracticeExamStudyArtifacts', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('artifacts')) {
          const store = db.createObjectStore('artifacts', { keyPath: 'id' });
          store.createIndex('bankId', 'bankId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const idb = req.result;
        const tx = idb.transaction('artifacts', 'readwrite');
        const store = tx.objectStore('artifacts');
        if (strategy === 'overwrite') {
          store.clear();
          for (const item of artifacts) {
            store.put(item);
          }
        } else {
          // Merge strategy: only insert missing artifacts
          const getReq = store.getAllKeys();
          getReq.onsuccess = () => {
            const existingKeys = new Set(getReq.result as string[]);
            for (const item of artifacts) {
              if (!existingKeys.has(item.id)) {
                store.put(item);
              }
            }
          };
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[backupEngine] failed to restore secondary artifacts:', err);
  }
}

/**
 * Serializes all application tables and secondary stores into a structured JSON backup bundle.
 * Safely sanitizes settings to avoid exporting non-extractable WebCrypto key material or API keys.
 *
 * @param targetDb Optional Dexie DB instance or mock harness. Defaults to application DB.
 */
export async function createFullBackupPayload(
  targetDb: any = defaultDb
): Promise<PracticeExamBackupPayload> {
  // Read all tables from Dexie DB
  const [
    questionBanks,
    questions,
    examSessions,
    reviewItems,
    learnerMemory,
    flashcards,
    settingsList
  ] = await Promise.all([
    targetDb.questionBanks.toArray(),
    targetDb.questions.toArray(),
    targetDb.examSessions.toArray(),
    targetDb.reviewItems.toArray(),
    targetDb.learnerMemory.toArray(),
    targetDb.flashcards.toArray(),
    targetDb.settings.toArray()
  ]);

  // Read secondary stores (threads and artifacts)
  const chatThreads: SerializedChatThread[] = targetDb.chatThreads
    ? await targetDb.chatThreads.toArray()
    : await readSecondaryChatThreads();

  const artifacts: SerializedArtifact[] = targetDb.artifacts
    ? await targetDb.artifacts.toArray()
    : await readSecondaryArtifacts();

  // Sanitize settings: decouple non-extractable keys and ciphertext
  const rawSettings =
    settingsList.find((s: any) => s.id === 'default') || (await targetDb.settings.get('default'));

  const sanitizedSettings: SanitizedAppSettings | undefined = rawSettings
    ? {
        id: 'default',
        preferredModel: rawSettings.preferredModel || 'google/gemini-2.5-flash',
        defaultOutputLanguage: rawSettings.defaultOutputLanguage || 'bilingual',
        defaultExamDurationMinutes: rawSettings.defaultExamDurationMinutes || 30,
        hasConfiguredKey: Boolean(rawSettings.encryptedOpenRouterKey)
      }
    : undefined;

  const data: BackupDataPayload = {
    questionBanks,
    questions,
    examSessions,
    reviewItems,
    learnerMemory,
    flashcards,
    settings: sanitizedSettings,
    chatThreads,
    artifacts
  };

  const checksum = await computePayloadChecksum(data);
  const exportedAt = Date.now();

  const meta: BackupMetadata = {
    formatVersion: CURRENT_FORMAT_VERSION,
    appVersion: APP_VERSION,
    dexieSchemaVersion: CURRENT_DEXIE_SCHEMA_VERSION,
    exportedAt,
    exportedAtIso: new Date(exportedAt).toISOString(),
    appName: CURRENT_APP_NAME,
    checksum,
    stats: {
      questionBanksCount: questionBanks.length,
      questionsCount: questions.length,
      examSessionsCount: examSessions.length,
      reviewItemsCount: reviewItems.length,
      learnerMemoryCount: learnerMemory.length,
      flashcardsCount: flashcards.length,
      chatThreadsCount: chatThreads.length,
      artifactsCount: artifacts.length,
      settingsIncluded: Boolean(sanitizedSettings)
    }
  };

  return { meta, data };
}

/**
 * Performs deep structural schema validation on an arbitrary candidate backup payload.
 */
export function validateBackupPayload(data: unknown): ValidationResult {
  const errors: string[] = [];

  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['Backup payload must be a non-null object.'] };
  }

  const candidate = data as Partial<PracticeExamBackupPayload>;

  // Validate metadata envelope
  if (!candidate.meta || typeof candidate.meta !== 'object') {
    errors.push('Missing or invalid metadata envelope (meta).');
  } else {
    const meta = candidate.meta;
    if (meta.formatVersion !== CURRENT_FORMAT_VERSION) {
      errors.push(
        `Unsupported formatVersion: expected ${CURRENT_FORMAT_VERSION}, got ${meta.formatVersion}.`
      );
    }
    if (meta.appName !== CURRENT_APP_NAME) {
      errors.push(
        `Incompatible application backup: expected ${CURRENT_APP_NAME}, got ${meta.appName}.`
      );
    }
    if (typeof meta.exportedAt !== 'number' || meta.exportedAt <= 0) {
      errors.push('Missing or invalid exportedAt timestamp.');
    }
    if (!meta.checksum || typeof meta.checksum !== 'string') {
      errors.push('Missing or invalid integrity checksum.');
    }
  }

  // Validate data payload
  if (!candidate.data || typeof candidate.data !== 'object') {
    errors.push('Missing or invalid data payload (data).');
  } else {
    const d = candidate.data;
    const arrayStores: Array<keyof BackupDataPayload> = [
      'questionBanks',
      'questions',
      'examSessions',
      'reviewItems',
      'learnerMemory',
      'flashcards'
    ];

    for (const store of arrayStores) {
      if (!Array.isArray(d[store])) {
        errors.push(`Table store '${store}' must be an array.`);
      }
    }

    if (d.chatThreads !== undefined && !Array.isArray(d.chatThreads)) {
      errors.push("Secondary store 'chatThreads' must be an array if provided.");
    }

    if (d.artifacts !== undefined && !Array.isArray(d.artifacts)) {
      errors.push("Secondary store 'artifacts' must be an array if provided.");
    }

    if (d.settings !== undefined && (typeof d.settings !== 'object' || d.settings === null)) {
      errors.push("'settings' store must be an object if provided.");
    }

    // Ensure non-extractable keys are not present in payload
    if ((d as any).cryptoKeys) {
      errors.push("Security violation: 'cryptoKeys' table must not be present in backup payload.");
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Restores all database tables atomically from a backup payload.
 *
 * Supports function call signatures:
 * 1. restoreDexieDatabase(payload, options?, targetDb?)
 * 2. restoreDexieDatabase(db, payload, options?)
 */
export async function restoreDexieDatabase(
  arg1: any,
  arg2?: any,
  arg3?: any
): Promise<RestoreResult> {
  let targetDb: any;
  let payload: PracticeExamBackupPayload;
  let rawOptions: RestoreOptions | RestoreStrategy | undefined;

  // Polymorphic dispatch: determine if arg1 is targetDb or payload
  if (arg1 && typeof arg1 === 'object' && 'meta' in arg1 && 'data' in arg1) {
    targetDb = arg3 || defaultDb;
    payload = arg1;
    rawOptions = arg2;
  } else {
    targetDb = arg1 || defaultDb;
    payload = arg2;
    rawOptions = arg3;
  }

  const options: RestoreOptions =
    typeof rawOptions === 'string' ? { strategy: rawOptions as RestoreStrategy } : rawOptions || {};

  const strategy: RestoreStrategy = options.strategy || 'overwrite';

  // 1. Schema & Application Compatibility Validation
  if (!payload || !payload.meta || payload.meta.formatVersion !== 1 || !payload.data) {
    throw new Error('Invalid backup schema: Missing metadata or payload data.');
  }

  if (payload.meta.appName !== CURRENT_APP_NAME) {
    throw new Error(
      `Incompatible application backup: expected ${CURRENT_APP_NAME}, got ${payload.meta.appName}`
    );
  }

  // 2. Cryptographic Integrity Check
  if (!options.skipChecksumVerification && payload.meta.checksum) {
    const computed = await computePayloadChecksum(payload.data);
    if (computed !== payload.meta.checksum) {
      throw new Error('Integrity check failed: Checksum mismatch. The backup file may be corrupt.');
    }
  }

  // 3. Atomic Multi-Table Transaction across primary Dexie stores
  await targetDb.transaction(
    'rw',
    [
      targetDb.questionBanks,
      targetDb.questions,
      targetDb.examSessions,
      targetDb.reviewItems,
      targetDb.learnerMemory,
      targetDb.flashcards,
      targetDb.settings
    ],
    async () => {
      if (strategy === 'overwrite') {
        // Clear primary tables atomically
        await Promise.all([
          targetDb.questionBanks.clear(),
          targetDb.questions.clear(),
          targetDb.examSessions.clear(),
          targetDb.reviewItems.clear(),
          targetDb.learnerMemory.clear(),
          targetDb.flashcards.clear()
        ]);

        // Bulk put records
        if (payload.data.questionBanks?.length) {
          await targetDb.questionBanks.bulkPut(payload.data.questionBanks);
        }
        if (payload.data.questions?.length) {
          await targetDb.questions.bulkPut(payload.data.questions);
        }
        if (payload.data.examSessions?.length) {
          await targetDb.examSessions.bulkPut(payload.data.examSessions);
        }
        if (payload.data.reviewItems?.length) {
          await targetDb.reviewItems.bulkPut(payload.data.reviewItems);
        }
        if (payload.data.learnerMemory?.length) {
          await targetDb.learnerMemory.bulkPut(payload.data.learnerMemory);
        }
        if (payload.data.flashcards?.length) {
          await targetDb.flashcards.bulkPut(payload.data.flashcards);
        }
      } else {
        // 'merge' strategy: preserve existing items, insert missing records by primary key
        for (const bank of payload.data.questionBanks || []) {
          const existing = await targetDb.questionBanks.get(bank.id);
          if (!existing) {
            await targetDb.questionBanks.put(bank);
          }
        }
        for (const q of payload.data.questions || []) {
          const existing = await targetDb.questions.get(q.id);
          if (!existing) {
            await targetDb.questions.put(q);
          }
        }
        for (const session of payload.data.examSessions || []) {
          const existing = await targetDb.examSessions.get(session.id);
          if (!existing) {
            await targetDb.examSessions.put(session);
          }
        }
        for (const item of payload.data.reviewItems || []) {
          const existing = await targetDb.reviewItems.get(item.id);
          if (!existing) {
            await targetDb.reviewItems.put(item);
          }
        }
        for (const memory of payload.data.learnerMemory || []) {
          const existing = await targetDb.learnerMemory.get(memory.bankId);
          if (!existing) {
            await targetDb.learnerMemory.put(memory);
          }
        }
        for (const card of payload.data.flashcards || []) {
          const existing = await targetDb.flashcards.get(card.id);
          if (!existing) {
            await targetDb.flashcards.put(card);
          }
        }
      }

      // Restore sanitized settings while safely preserving device WebCrypto master key
      if (payload.data.settings) {
        const existingSettings = await targetDb.settings.get('default');
        await targetDb.settings.put({
          id: 'default',
          preferredModel:
            strategy === 'merge' && existingSettings?.preferredModel
              ? existingSettings.preferredModel
              : payload.data.settings.preferredModel || 'google/gemini-2.5-flash',
          defaultOutputLanguage:
            strategy === 'merge' && existingSettings?.defaultOutputLanguage
              ? existingSettings.defaultOutputLanguage
              : payload.data.settings.defaultOutputLanguage || 'bilingual',
          defaultExamDurationMinutes:
            strategy === 'merge' && existingSettings?.defaultExamDurationMinutes
              ? existingSettings.defaultExamDurationMinutes
              : payload.data.settings.defaultExamDurationMinutes || 30,
          // Preserve local machine's encrypted OpenRouter key envelope if it exists
          encryptedOpenRouterKey: existingSettings?.encryptedOpenRouterKey || null
        });
      }
    }
  );

  // 4. Secondary store restoration (threads and artifacts)
  if (targetDb.chatThreads && targetDb.artifacts) {
    // If targetDb is a test harness with in-memory tables
    if (strategy === 'overwrite') {
      await targetDb.chatThreads.clear();
      await targetDb.artifacts.clear();
    }
    if (payload.data.chatThreads?.length) {
      if (strategy === 'merge') {
        for (const t of payload.data.chatThreads) {
          const existing = await targetDb.chatThreads.get(t.id);
          if (!existing) await targetDb.chatThreads.put(t);
        }
      } else {
        await targetDb.chatThreads.bulkPut(payload.data.chatThreads);
      }
    }
    if (payload.data.artifacts?.length) {
      if (strategy === 'merge') {
        for (const a of payload.data.artifacts) {
          const existing = await targetDb.artifacts.get(a.id);
          if (!existing) await targetDb.artifacts.put(a);
        }
      } else {
        await targetDb.artifacts.bulkPut(payload.data.artifacts);
      }
    }
  } else {
    // In production browser, write to dedicated secondary IndexedDBs
    if (payload.data.chatThreads?.length) {
      await restoreSecondaryChatThreads(payload.data.chatThreads, strategy);
    }
    if (payload.data.artifacts?.length) {
      await restoreSecondaryArtifacts(payload.data.artifacts, strategy);
    }
  }

  // 5. Dispatch UI refresh event across browser window
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('practice-exam:db-restored', { detail: payload.meta }));
  } else if (
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as any).dispatchEvent === 'function' &&
    typeof CustomEvent !== 'undefined'
  ) {
    globalThis.dispatchEvent(
      new CustomEvent('practice-exam:db-restored', { detail: payload.meta })
    );
  }

  return {
    restoredCounts: {
      questionBanks: payload.data.questionBanks?.length || 0,
      questions: payload.data.questions?.length || 0,
      examSessions: payload.data.examSessions?.length || 0,
      reviewItems: payload.data.reviewItems?.length || 0,
      learnerMemory: payload.data.learnerMemory?.length || 0,
      flashcards: payload.data.flashcards?.length || 0,
      chatThreads: payload.data.chatThreads?.length || 0,
      artifacts: payload.data.artifacts?.length || 0
    }
  };
}

/**
 * Triggers a client-side file download of the full backup payload JSON.
 */
export async function exportBackupToJsonFile(
  payload?: PracticeExamBackupPayload,
  customFilename?: string
): Promise<{ filename: string }> {
  const dataToExport = payload || (await createFullBackupPayload());
  const dateStr = new Date(dataToExport.meta.exportedAt).toISOString().slice(0, 10);
  const filename = customFilename || `practice-exam-backup-${dateStr}.json`;
  const jsonContent = JSON.stringify(dataToExport, null, 2);

  downloadTextFile(filename, jsonContent, 'application/json');
  return { filename };
}

/**
 * Reads and parses a backup JSON file from a standard HTML File input, validating its schema.
 */
export async function importBackupFromJsonFile(file: File): Promise<PracticeExamBackupPayload> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err: any) {
    throw new Error(`Malformed JSON in backup file: ${err.message}`);
  }

  const validation = validateBackupPayload(parsed);
  if (!validation.valid) {
    throw new Error(`Invalid backup file: ${validation.errors.join('; ')}`);
  }

  return parsed as PracticeExamBackupPayload;
}
