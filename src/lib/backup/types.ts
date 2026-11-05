/**
 * PracticeExam Backup & Synchronization Schema Types
 *
 * Defines the canonical format for full application state serialization,
 * integrity verification, and transactional restoration across IndexedDB stores.
 */

import type {
  QuestionBankRecord,
  QuestionRecord,
  ExamSessionRecord,
  ReviewItemRecord,
  LearnerMemoryRecord,
  FlashcardRecord,
  QuestionStats,
  AppSettings,
  OutputLanguage
} from '../../db/database';

export type {
  QuestionBankRecord,
  QuestionRecord,
  ExamSessionRecord,
  ReviewItemRecord,
  LearnerMemoryRecord,
  FlashcardRecord,
  QuestionStats,
  AppSettings,
  OutputLanguage
};

/**
 * Metadata envelope stored at the top level of every exported backup JSON.
 */
export interface BackupMetadata {
  /** Format specification version (monotonically increasing) */
  formatVersion: 1;
  /** Application semver string from package.json */
  appVersion: string;
  /** Primary Dexie database schema version (currently 5) */
  dexieSchemaVersion: number;
  /** Unix epoch timestamp in milliseconds when backup was generated */
  exportedAt: number;
  /** ISO-8601 formatted timestamp string */
  exportedAtIso: string;
  /** Application identifier */
  appName: 'PracticeExam';
  /** Cryptographic SHA-256 hash of the JSON-stringified `data` node */
  checksum: string;
  /** Granular record counts per store for fast validation and telemetry */
  stats: {
    questionBanksCount: number;
    questionsCount: number;
    examSessionsCount: number;
    reviewItemsCount: number;
    learnerMemoryCount: number;
    flashcardsCount: number;
    chatThreadsCount: number;
    artifactsCount: number;
    settingsIncluded: boolean;
  };
}

/**
 * Sanitized AppSettings representation for backup export.
 * Note: Master encryption key and API key ciphertext are decoupled for security.
 */
export interface SanitizedAppSettings {
  id: 'default';
  preferredModel?: string;
  defaultOutputLanguage?: OutputLanguage;
  defaultExamDurationMinutes?: number;
  /** Boolean indicating whether an OpenRouter API key was configured on the exporting device */
  hasConfiguredKey?: boolean;
}

/**
 * Serialized representation of study chat conversations.
 */
export interface SerializedChatThread {
  id: string;
  bankId: string;
  title: string;
  messages: any[];
  createdAt: number;
  updatedAt: number;
  questionId?: string;
  questionLabel?: string;
  costUsd?: number;
  rollingSummary?: string;
  activeLeafId?: string;
}

/**
 * Serialized representation of generated study artifacts.
 */
export interface SerializedArtifact {
  id: string;
  bankId: string;
  kind?: string;
  title?: string;
  type?: string;
  content?: string;
  artifact?: any;
  modelUsed?: string;
  createdAt: number;
}

/**
 * Internal table payload records containing all Dexie stores and secondary stores.
 */
export interface BackupDataPayload {
  questionBanks: QuestionBankRecord[];
  questions: QuestionRecord[];
  examSessions: ExamSessionRecord[];
  reviewItems: ReviewItemRecord[];
  learnerMemory: LearnerMemoryRecord[];
  flashcards: FlashcardRecord[];
  settings?: SanitizedAppSettings;
  chatThreads?: SerializedChatThread[];
  artifacts?: SerializedArtifact[];
}

/**
 * Full Serialized Backup Payload Bundle (meta + data).
 */
export interface PracticeExamBackupPayload {
  meta: BackupMetadata;
  data: BackupDataPayload;
}

/**
 * Restore operation strategies:
 * - 'overwrite': Atomically clears existing database records and inserts backup records.
 * - 'merge': Retains existing records, inserts missing items by ID, and merges settings.
 */
export type RestoreStrategy = 'overwrite' | 'merge';

export interface RestoreOptions {
  strategy?: RestoreStrategy;
  /** Skip SHA-256 integrity checksum verification (default: false) */
  skipChecksumVerification?: boolean;
}

/**
 * Telemetry report returned upon successful restore completion.
 */
export interface RestoreResult {
  restoredCounts: {
    questionBanks: number;
    questions: number;
    examSessions: number;
    reviewItems: number;
    learnerMemory: number;
    flashcards: number;
    chatThreads?: number;
    artifacts?: number;
  };
}

/**
 * Validation report returned by validateBackupPayload.
 */
export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * File System Access API persistent directory configuration.
 */
export interface StoredDirectoryConfig {
  id: 'local_directory_handle';
  handle: FileSystemDirectoryHandle;
  folderName: string;
  configuredAt: number;
  lastExportTimestamp: number | null;
  lastExportStatus: 'success' | 'permission_required' | 'error';
  lastError?: string;
  autoExportOnExamComplete?: boolean;
  autoExportOnBankChange?: boolean;
}

/**
 * Google Drive OAuth token client persistence shape.
 */
export interface StoredGoogleAuth {
  id: 'google_drive_auth';
  accessToken: string;
  expiresAt: number;
  userEmail?: string;
  connected: boolean;
}

/**
 * Google Drive snapshot summary.
 */
export interface DriveBackupSnapshot {
  fileId: string;
  id?: string;
  name: string;
  modifiedTime: string;
  size: number;
  formatVersion?: number;
}

/**
 * Real-time Google Drive sync status.
 */
export interface GoogleDriveSyncState {
  connected: boolean;
  email?: string;
  lastSyncTime?: number | null;
  lastStatus: 'idle' | 'syncing' | 'error' | 'reconnect_needed';
  lastError?: string;
}
