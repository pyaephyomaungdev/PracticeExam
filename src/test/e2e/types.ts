import type {
  QuestionBankRecord,
  QuestionRecord,
  ExamSessionRecord,
  ReviewItemRecord,
  LearnerMemoryRecord,
  FlashcardRecord
} from '@/db/database';

export interface BackupMetadata {
  formatVersion: 1;
  appVersion: string;
  dexieSchemaVersion: number;
  exportedAt: number;
  exportedAtIso?: string;
  appName: 'PracticeExam';
  checksum?: string;
  stats: {
    questionBanksCount: number;
    questionsCount: number;
    examSessionsCount: number;
    reviewItemsCount: number;
    learnerMemoryCount: number;
    flashcardsCount: number;
    chatThreadsCount?: number;
    artifactsCount?: number;
    settingsIncluded?: boolean;
  };
}

export interface SanitizedAppSettings {
  id: 'default';
  preferredModel?: string;
  defaultOutputLanguage?: 'en' | 'my' | 'bilingual';
  defaultExamDurationMinutes?: number;
  hasConfiguredKey?: boolean;
}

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

export interface PracticeExamBackupPayload {
  meta: BackupMetadata;
  data: {
    questionBanks: QuestionBankRecord[];
    questions: QuestionRecord[];
    examSessions: ExamSessionRecord[];
    reviewItems: ReviewItemRecord[];
    learnerMemory: LearnerMemoryRecord[];
    flashcards: FlashcardRecord[];
    settings?: SanitizedAppSettings;
    chatThreads?: SerializedChatThread[];
    artifacts?: SerializedArtifact[];
  };
}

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

export interface StoredGoogleAuth {
  id: 'google_drive_auth';
  accessToken: string;
  expiresAt: number;
  userEmail?: string;
  connected: boolean;
}

export interface DriveBackupSnapshot {
  fileId: string;
  name: string;
  modifiedTime: string;
  size: number;
  formatVersion?: number;
}

export interface GoogleDriveSyncState {
  connected: boolean;
  email?: string;
  lastSyncTime?: number | null;
  lastStatus: 'idle' | 'syncing' | 'error' | 'reconnect_needed';
  lastError?: string;
}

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
