/**
 * Authoritative Reference Backup Engine & Test Adapter for PracticeExam.
 * Implements the contract specified in PROJECT.md and BACKUP_AND_SYNC_PLAN.md.
 */

import type { PracticeExamBackupPayload, RestoreResult, DriveBackupSnapshot } from '../types';
import type { MockPracticeExamDB } from './mockDexie';
import type { MockGoogleDriveServer } from './mockGoogleDrive';

export async function computePayloadChecksum(data: unknown): Promise<string> {
  const jsonString = JSON.stringify(data);
  const msgUint8 = new TextEncoder().encode(jsonString);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createFullBackupPayload(
  db: MockPracticeExamDB
): Promise<PracticeExamBackupPayload> {
  const [
    questionBanks,
    questions,
    examSessions,
    reviewItems,
    learnerMemory,
    flashcards,
    settingsList,
    chatThreads,
    artifacts
  ] = await Promise.all([
    db.questionBanks.toArray(),
    db.questions.toArray(),
    db.examSessions.toArray(),
    db.reviewItems.toArray(),
    db.learnerMemory.toArray(),
    db.flashcards.toArray(),
    db.settings.toArray(),
    db.chatThreads.toArray(),
    db.artifacts.toArray()
  ]);

  const rawSettings = settingsList.find((s) => s.id === 'default');
  const sanitizedSettings = rawSettings
    ? {
        id: 'default' as const,
        preferredModel: rawSettings.preferredModel || 'google/gemini-2.5-flash',
        defaultOutputLanguage: rawSettings.defaultOutputLanguage || 'bilingual',
        defaultExamDurationMinutes: rawSettings.defaultExamDurationMinutes || 30,
        hasConfiguredKey: Boolean(rawSettings.encryptedOpenRouterKey)
      }
    : undefined;

  const data = {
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

  const meta = {
    formatVersion: 1 as const,
    appVersion: '1.0.0',
    dexieSchemaVersion: 5,
    exportedAt,
    exportedAtIso: new Date(exportedAt).toISOString(),
    appName: 'PracticeExam' as const,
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

export async function restoreDexieDatabase(
  db: MockPracticeExamDB,
  payload: PracticeExamBackupPayload,
  strategy: 'overwrite' | 'merge' = 'overwrite'
): Promise<RestoreResult> {
  if (!payload || !payload.meta || payload.meta.formatVersion !== 1 || !payload.data) {
    throw new Error('Invalid backup schema: Missing metadata or payload data.');
  }

  if (payload.meta.appName !== 'PracticeExam') {
    throw new Error(
      `Incompatible application backup: expected PracticeExam, got ${payload.meta.appName}`
    );
  }

  // Integrity Check
  if (payload.meta.checksum) {
    const computed = await computePayloadChecksum(payload.data);
    if (computed !== payload.meta.checksum) {
      throw new Error('Integrity check failed: Checksum mismatch. The backup file may be corrupt.');
    }
  }

  // Atomic transactional restore
  await db.transaction(
    'rw',
    [
      db.questionBanks,
      db.questions,
      db.examSessions,
      db.reviewItems,
      db.learnerMemory,
      db.flashcards,
      db.settings
    ],
    async () => {
      if (strategy === 'overwrite') {
        await Promise.all([
          db.questionBanks.clear(),
          db.questions.clear(),
          db.examSessions.clear(),
          db.reviewItems.clear(),
          db.learnerMemory.clear(),
          db.flashcards.clear()
        ]);
      }

      if (payload.data.questionBanks?.length) {
        await db.questionBanks.bulkPut(payload.data.questionBanks);
      }
      if (payload.data.questions?.length) {
        await db.questions.bulkPut(payload.data.questions);
      }
      if (payload.data.examSessions?.length) {
        await db.examSessions.bulkPut(payload.data.examSessions);
      }
      if (payload.data.reviewItems?.length) {
        await db.reviewItems.bulkPut(payload.data.reviewItems);
      }
      if (payload.data.learnerMemory?.length) {
        await db.learnerMemory.bulkPut(payload.data.learnerMemory);
      }
      if (payload.data.flashcards?.length) {
        await db.flashcards.bulkPut(payload.data.flashcards);
      }

      if (payload.data.settings) {
        const existing = await db.settings.get('default');
        await db.settings.put({
          id: 'default',
          preferredModel: payload.data.settings.preferredModel || 'google/gemini-2.5-flash',
          defaultOutputLanguage: payload.data.settings.defaultOutputLanguage || 'bilingual',
          defaultExamDurationMinutes: payload.data.settings.defaultExamDurationMinutes || 30,
          encryptedOpenRouterKey: existing?.encryptedOpenRouterKey || null
        });
      }
    }
  );

  // Secondary stores
  if (strategy === 'overwrite') {
    await db.chatThreads.clear();
    await db.artifacts.clear();
  }
  if (payload.data.chatThreads?.length) {
    await db.chatThreads.bulkPut(payload.data.chatThreads);
  }
  if (payload.data.artifacts?.length) {
    await db.artifacts.bulkPut(payload.data.artifacts);
  }

  // Broadcast custom event
  if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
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

export function isFileSystemAccessSupported(): boolean {
  return typeof (globalThis as any).showDirectoryPicker === 'function';
}

export async function exportBackupToDirectory(
  dirHandle: FileSystemDirectoryHandle,
  payload: PracticeExamBackupPayload
): Promise<{ filename: string; timestamp: number }> {
  const filename = 'practice-exam-backup-latest.json';
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  try {
    const json = JSON.stringify(payload, null, 2);
    await writable.write(json);
    await writable.close();
  } catch (err) {
    await writable.abort();
    throw err;
  }
  return { filename, timestamp: payload.meta.exportedAt };
}

export async function readBackupFromDirectory(
  dirHandle: FileSystemDirectoryHandle,
  filename: string = 'practice-exam-backup-latest.json'
): Promise<PracticeExamBackupPayload> {
  const fileHandle = await dirHandle.getFileHandle(filename);
  const file = await fileHandle.getFile();
  const text = await file.text();
  return JSON.parse(text);
}

export async function uploadBackupToDrive(
  server: MockGoogleDriveServer,
  token: string,
  payload: PracticeExamBackupPayload
): Promise<{ fileId: string; modifiedTime: string }> {
  const boundary = 'practice_exam_boundary_123';
  const metadata = {
    name: 'practice-exam-backup-latest.json',
    parents: ['appDataFolder'],
    description: 'PracticeExam Automated Cloud Backup',
    appProperties: {
      app: 'PracticeExam',
      formatVersion: '1',
      dexieSchemaVersion: '5'
    }
  };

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

  const res = server.handleFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body
    }
  );

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(`Drive upload failed (${res.status}): ${JSON.stringify(errBody)}`);
  }

  const json = await res.json();
  return { fileId: json.id, modifiedTime: json.modifiedTime };
}

export async function downloadBackupFromDrive(
  server: MockGoogleDriveServer,
  token: string,
  fileId: string
): Promise<PracticeExamBackupPayload> {
  const res = server.handleFetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  if (!res.ok) {
    throw new Error(`Drive download failed (${res.status})`);
  }

  return await res.json();
}

export async function listDriveBackups(
  server: MockGoogleDriveServer,
  token: string
): Promise<DriveBackupSnapshot[]> {
  const res = server.handleFetch(
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name='practice-exam-backup-latest.json' and trashed=false",
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );

  if (!res.ok) {
    throw new Error(`Failed to list Drive backups (${res.status})`);
  }

  const data = await res.json();
  return (data.files || []).map((f: any) => ({
    fileId: f.id,
    id: f.id,
    name: f.name,
    modifiedTime: f.modifiedTime,
    size: f.size
  }));
}

export class AutoBackupCoordinator {
  private isDirty = false;
  private debounceTimer: any = null;
  public exportCount = 0;

  constructor(
    private db: MockPracticeExamDB,
    private onExport: (payload: PracticeExamBackupPayload) => Promise<any>,
    private debounceMs: number = 10000
  ) {
    this.attachHooks();
  }

  private attachHooks() {
    const tables = [
      this.db.questionBanks,
      this.db.questions,
      this.db.examSessions,
      this.db.reviewItems,
      this.db.learnerMemory,
      this.db.flashcards
    ];

    for (const table of tables) {
      table.hook('creating', () => this.markDirty());
      table.hook('updating', () => this.markDirty());
      table.hook('deleting', () => this.markDirty());
    }
  }

  public markDirty() {
    this.isDirty = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.flush();
    }, this.debounceMs);
  }

  public async flush(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (!this.isDirty) return;
    this.isDirty = false;
    const payload = await createFullBackupPayload(this.db);
    await this.onExport(payload);
    this.exportCount++;
  }

  public onVisibilityHidden() {
    if (this.isDirty) {
      return this.flush();
    }
  }

  public destroy() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
  }
}
