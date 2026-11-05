import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  initGoogleDriveClient,
  initGoogleDriveAuth,
  connectGoogleDrive,
  disconnectGoogleDrive,
  getGoogleDriveSyncStatus,
  checkAndRefreshToken,
  findBackupFileId,
  listDriveBackups,
  uploadBackupToDrive,
  downloadBackupFromDrive,
  triggerOneClickSync,
  buildMultipartBody,
  resetGoogleDriveState,
  getStoredAuth,
  saveStoredAuth,
  DRIVE_APPDATA_SCOPE,
  BACKUP_FILE_NAME
} from './googleDriveSync';
import { MockGoogleDriveServer } from '../../test/e2e/harness/mockGoogleDrive';
import { MockPracticeExamDB } from '../../test/e2e/harness/mockDexie';
import { createFullBackupPayload } from './backupEngine';
import type { StoredGoogleAuth } from './types';

describe('Google Drive Sync & Backup Unit Suite', () => {
  let server: MockGoogleDriveServer;
  let uninstallFetch: () => void;
  let uninstallGis: () => void;

  beforeEach(() => {
    resetGoogleDriveState();
    server = new MockGoogleDriveServer();
    uninstallFetch = server.installFetchInterceptor();
    uninstallGis = server.installGisMock();
  });

  afterEach(() => {
    uninstallFetch();
    uninstallGis();
    resetGoogleDriveState();
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // 1. Multipart Payload Formatting & Constants
  // ==========================================================================
  describe('Multipart Body Formatting & Scopes', () => {
    it('uses correct restricted appDataFolder scope and backup filename', () => {
      expect(DRIVE_APPDATA_SCOPE).toBe('https://www.googleapis.com/auth/drive.appdata');
      expect(BACKUP_FILE_NAME).toBe('practice-exam-backup-latest.json');
    });

    it('formats RFC 2387 multipart/related body with boundaries and CRLF delimiters', () => {
      const metadata = {
        name: 'practice-exam-backup-latest.json',
        parents: ['appDataFolder']
      };
      const payload = { testKey: 'testVal' };
      const boundary = 'test_boundary_abc123';

      const { boundary: resBoundary, body } = buildMultipartBody(metadata, payload, boundary);

      expect(resBoundary).toBe(boundary);
      expect(body).toContain(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`
      );
      expect(body).toContain(JSON.stringify(metadata));
      expect(body).toContain(`\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`);
      expect(body).toContain(JSON.stringify(payload));
      expect(body.endsWith(`\r\n--${boundary}--`)).toBe(true);
    });

    it('generates a unique timestamp boundary when boundary parameter is omitted', () => {
      const { boundary } = buildMultipartBody({ a: 1 }, { b: 2 });
      expect(boundary).toMatch(/^practice_exam_boundary_\d+/);
    });
  });

  // ==========================================================================
  // 2. Authentication Lifecycle (GIS Token Client, Connect, Disconnect, Status)
  // ==========================================================================
  describe('Authentication Lifecycle & Token Client', () => {
    it('initializes GIS client and responds to callback with access token', () => {
      let receivedToken = '';
      let receivedExpiresIn = 0;

      initGoogleDriveAuth(
        'test-client-id.apps.googleusercontent.com',
        (token, expiresIn) => {
          receivedToken = token;
          receivedExpiresIn = expiresIn;
        },
        (err) => {
          throw err;
        }
      );

      // Trigger the GIS mock
      const googleObj = (globalThis as any).google;
      const client = googleObj.accounts.oauth2.initTokenClient({
        client_id: 'test-client-id.apps.googleusercontent.com',
        scope: DRIVE_APPDATA_SCOPE,
        callback: (resp: any) => {
          receivedToken = resp.access_token;
          receivedExpiresIn = Number(resp.expires_in);
        }
      });
      client.requestAccessToken();

      expect(receivedToken).toMatch(/^refreshed_token_/);
      expect(receivedExpiresIn).toBe(3600);
    });

    it('throws error in initGoogleDriveAuth if GIS SDK is missing', () => {
      const originalGoogle = (globalThis as any).google;
      delete (globalThis as any).google;

      expect(() => {
        initGoogleDriveAuth(
          'id',
          () => {},
          () => {}
        );
      }).toThrow(/Google Identity Services SDK not loaded/);

      (globalThis as any).google = originalGoogle;
    });

    it('connectGoogleDrive prompts user consent, retrieves token and stores auth state', async () => {
      // Mock /oauth2/v3/userinfo endpoint
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : (input as any).url;
        if (url.includes('/oauth2/v3/userinfo')) {
          return new Response(JSON.stringify({ email: 'student.scholar@domain.edu' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return originalFetch(input, init);
      };

      try {
        const connection = await connectGoogleDrive('test-client-id.apps.googleusercontent.com');

        expect(connection.token).toBeDefined();
        expect(connection.token).toMatch(/^refreshed_token_/);
        expect(connection.email).toBe('student.scholar@domain.edu');

        const status = getGoogleDriveSyncStatus();
        expect(status.connected).toBe(true);
        expect(status.email).toBe('student.scholar@domain.edu');
        expect(status.accountEmail).toBe('student.scholar@domain.edu');
        expect(status.status).toBe('synced');
        expect(status.lastStatus).toBe('idle');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('connectGoogleDrive handles OAuth rejection error cleanly', async () => {
      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.initTokenClient = (config: any) => ({
        requestAccessToken: () => {
          config.callback({ error: 'access_denied', error_description: 'User denied consent' });
        }
      });

      await expect(connectGoogleDrive('test-id')).rejects.toThrow(
        /Google authorization failed: access_denied/
      );

      const status = getGoogleDriveSyncStatus();
      expect(status.connected).toBe(false);
      expect(status.status).toBe('error');
      expect(status.lastError).toContain('OAuth error: access_denied');
    });

    it('disconnectGoogleDrive revokes credentials and clears local and in-memory auth', async () => {
      const fakeAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'active_token_xyz',
        expiresAt: Date.now() + 3600 * 1000,
        userEmail: 'user@campus.edu',
        connected: true
      };
      await saveStoredAuth(fakeAuth);

      let revokeCalled = false;
      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.revoke = (token: string, done: () => void) => {
        expect(token).toBe('active_token_xyz');
        revokeCalled = true;
        done();
      };

      expect(getGoogleDriveSyncStatus().connected).toBe(true);

      await disconnectGoogleDrive();

      expect(revokeCalled).toBe(true);
      expect(getGoogleDriveSyncStatus().connected).toBe(false);
      expect(getGoogleDriveSyncStatus().status).toBe('disconnected');
      expect(await getStoredAuth()).toBeNull();
    });
  });

  // ==========================================================================
  // 3. Token Validity & Silent Renewal Logic
  // ==========================================================================
  describe('Silent Token Refresh & Expiration Thresholds', () => {
    it('throws error if checkAndRefreshToken called when not connected', async () => {
      await expect(checkAndRefreshToken()).rejects.toThrow(/Google Drive is not connected/);
    });

    it('returns existing token immediately when more than 5 minutes remain', async () => {
      const validAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'still_valid_token_abc',
        expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes remaining
        userEmail: 'student@school.edu',
        connected: true
      };
      await saveStoredAuth(validAuth);

      const token = await checkAndRefreshToken();
      expect(token).toBe('still_valid_token_abc');
    });

    it('triggers silent renewal with { prompt: "" } when token expires within 5 minutes', async () => {
      const expiringAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'expiring_soon_token_123',
        expiresAt: Date.now() + 3 * 60 * 1000, // Only 3 minutes remaining (< 5m threshold)
        userEmail: 'student@school.edu',
        connected: true
      };
      await saveStoredAuth(expiringAuth);

      let promptValue = 'unset';
      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.initTokenClient = (config: any) => ({
        requestAccessToken: (opts?: any) => {
          promptValue = opts?.prompt;
          config.callback({
            access_token: 'new_refreshed_token_456',
            expires_in: '3600'
          });
        }
      });

      initGoogleDriveClient('test_client_id');
      const newToken = await checkAndRefreshToken();

      expect(promptValue).toBe('');
      expect(newToken).toBe('new_refreshed_token_456');

      const updatedAuth = await getStoredAuth();
      expect(updatedAuth?.accessToken).toBe('new_refreshed_token_456');
      expect(updatedAuth?.expiresAt).toBeGreaterThan(Date.now() + 3500 * 1000);
    });

    it('handles silent renewal failure with reauth_needed status update', async () => {
      const expiredAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'expired_token_000',
        expiresAt: Date.now() - 1000, // already expired
        userEmail: 'student@school.edu',
        connected: true
      };
      await saveStoredAuth(expiredAuth);

      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.initTokenClient = (config: any) => ({
        requestAccessToken: () => {
          config.callback({ error: 'consent_required' });
        }
      });

      initGoogleDriveClient('test_client_id');

      await expect(checkAndRefreshToken()).rejects.toThrow(
        /Silent token renewal failed: consent_required/
      );

      const status = getGoogleDriveSyncStatus();
      expect(status.status).toBe('reauth_needed');
      expect(status.lastStatus).toBe('reconnect_needed');
      expect(status.lastError).toContain('consent_required');
    });
  });

  // ==========================================================================
  // 4. REST API: Search & Listing in appDataFolder
  // ==========================================================================
  describe('REST API: Search & Listing in appDataFolder', () => {
    it('findBackupFileId returns null when appDataFolder has no backup file', async () => {
      const fileId = await findBackupFileId(server.currentValidToken, server);
      expect(fileId).toBeNull();
    });

    it('findBackupFileId returns file ID when file is present in appDataFolder', async () => {
      server.files.set('existing_drive_id_1', {
        id: 'existing_drive_id_1',
        name: 'practice-exam-backup-latest.json',
        parents: ['appDataFolder'],
        modifiedTime: new Date().toISOString(),
        size: 1024,
        content: '{}'
      });

      const fileId = await findBackupFileId(server.currentValidToken, server);
      expect(fileId).toBe('existing_drive_id_1');
    });

    it('listDriveBackups maps Drive file metadata to DriveBackupSnapshot objects', async () => {
      const now = new Date().toISOString();
      server.files.set('snapshot_id_99', {
        id: 'snapshot_id_99',
        name: 'practice-exam-backup-latest.json',
        parents: ['appDataFolder'],
        modifiedTime: now,
        size: 4096,
        appProperties: { formatVersion: '1', app: 'PracticeExam' },
        content: '{}'
      });

      const list = await listDriveBackups(server, server.currentValidToken);
      expect(list).toHaveLength(1);
      expect(list[0]).toEqual({
        fileId: 'snapshot_id_99',
        id: 'snapshot_id_99',
        name: 'practice-exam-backup-latest.json',
        modifiedTime: now,
        size: 4096,
        appProperties: { formatVersion: '1', app: 'PracticeExam' },
        formatVersion: 1
      });
    });

    it('listDriveBackups throws descriptive error on non-200 HTTP response', async () => {
      const mockFetch = async () => new Response('Server Error', { status: 500 });
      const customServer = { handleFetch: mockFetch };

      await expect(listDriveBackups(customServer, 'token_123')).rejects.toThrow(
        /Failed to list Drive backups \(500\)/
      );
    });
  });

  // ==========================================================================
  // 5. REST API: Upload (POST Multipart vs PATCH Media) & Download
  // ==========================================================================
  describe('REST API: Upload & Download Media', () => {
    it('creates initial backup via multipart POST when no file exists', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);

      expect(server.files.size).toBe(0);

      const res = await uploadBackupToDrive(server, server.currentValidToken, payload);
      expect(res.fileId).toBeDefined();
      expect(server.files.size).toBe(1);

      const saved = server.files.get(res.fileId);
      expect(saved?.parents).toContain('appDataFolder');
      expect(saved?.name).toBe('practice-exam-backup-latest.json');
      expect(saved?.appProperties?.app).toBe('PracticeExam');
    });

    it('updates existing backup via PATCH media upload when file exists', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const initialPayload = await createFullBackupPayload(mockDb as any);

      // 1. Initial upload creates the file
      const initialRes = await uploadBackupToDrive(
        server,
        server.currentValidToken,
        initialPayload
      );
      const initialModified = server.files.get(initialRes.fileId)?.modifiedTime;

      // 2. Mutate dataset
      await mockDb.questionBanks.put({
        id: 'bank_new_math',
        code: 'MATH-102',
        title: 'Calculus II',
        subject: 'Math',
        description: 'Integrals and Series',
        outputLanguage: 'en',
        sourceSummary: 'Syllabus',
        questionCount: 0,
        parametricCount: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      const updatedPayload = await createFullBackupPayload(mockDb as any);

      // 3. Second upload detects existing file and sends PATCH
      const patchRes = await uploadBackupToDrive(server, server.currentValidToken, updatedPayload);

      // File ID should be preserved
      expect(patchRes.fileId).toBe(initialRes.fileId);
      expect(server.files.size).toBe(1);

      // Content should contain the updated bank
      const updatedFile = server.files.get(patchRes.fileId);
      expect(updatedFile?.content).toContain('MATH-102');
      expect(updatedFile?.content).toContain('Calculus II');

      // PATCH must re-stamp the file: modifiedTime never regresses below the initial upload
      expect(new Date(updatedFile?.modifiedTime ?? '').getTime()).toBeGreaterThanOrEqual(
        new Date(initialModified ?? '').getTime()
      );
    });

    it('falls back to multipart POST if existing file ID returns 404 during PATCH', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);

      // Pre-seed an existing file in search list that will disappear before patch
      let searchCalled = false;
      const customServer = {
        handleFetch: (url: string, init?: RequestInit) => {
          if (url.includes('/drive/v3/files') && (!init || init.method === 'GET')) {
            searchCalled = true;
            return new Response(JSON.stringify({ files: [{ id: 'stale_ghost_file' }] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            });
          }
          if (url.includes('stale_ghost_file') && init?.method === 'PATCH') {
            return new Response(
              JSON.stringify({ error: { code: 404, message: 'File not found' } }),
              {
                status: 404,
                headers: { 'Content-Type': 'application/json' }
              }
            );
          }
          if (url.includes('/upload/drive/v3/files') && init?.method === 'POST') {
            return new Response(
              JSON.stringify({
                id: 'recreated_file_789',
                name: 'practice-exam-backup-latest.json',
                modifiedTime: new Date().toISOString()
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response('Not found', { status: 404 });
        }
      };

      const result = await uploadBackupToDrive(customServer, 'mock_token', payload);
      expect(searchCalled).toBe(true);
      expect(result.fileId).toBe('recreated_file_789');
    });

    it('fails the sync loudly when the appDataFolder search itself fails (no duplicate file)', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);

      // The search GET returns 503 (transient Drive outage — not a TypeError, not an upload).
      const searchFailServer = {
        handleFetch: (url: string) => {
          if (url.includes('/drive/v3/files') && !url.includes('/upload/')) {
            return new Response('Backend Error', { status: 503 });
          }
          return new Response('Not found', { status: 404 });
        }
      };

      await expect(
        uploadBackupToDrive(searchFailServer, server.currentValidToken, payload)
      ).rejects.toThrow(/Drive search failed/);
    });

    it('rejects upload with invalid payload argument', async () => {
      await expect(
        uploadBackupToDrive(server, server.currentValidToken, null as any)
      ).rejects.toThrow(/A valid PracticeExamBackupPayload is required/);
    });

    it('downloadBackupFromDrive parses JSON and verifies PracticeExam backup schema', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);

      const upload = await uploadBackupToDrive(server, server.currentValidToken, payload);

      const downloaded = await downloadBackupFromDrive(
        server,
        server.currentValidToken,
        upload.fileId
      );
      expect(downloaded.meta.appName).toBe('PracticeExam');
      expect(downloaded.meta.formatVersion).toBe(1);
      expect(downloaded.data.questionBanks).toHaveLength(1);
      expect(downloaded.data.questions).toHaveLength(3);
    });

    it('downloadBackupFromDrive throws error if downloaded file is not valid PracticeExam payload', async () => {
      server.files.set('malformed_json_file', {
        id: 'malformed_json_file',
        name: 'practice-exam-backup-latest.json',
        parents: ['appDataFolder'],
        modifiedTime: new Date().toISOString(),
        size: 50,
        content: JSON.stringify({ randomKey: 'not a valid backup' })
      });

      await expect(
        downloadBackupFromDrive(server, server.currentValidToken, 'malformed_json_file')
      ).rejects.toThrow(/Downloaded file is not a valid PracticeExam backup payload/);
    });

    it('accepts the 3-arg (null, token, fileId) form used when no mock server is mounted', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);
      const upload = await uploadBackupToDrive(server, server.currentValidToken, payload);

      const downloaded = await downloadBackupFromDrive(
        null,
        server.currentValidToken,
        upload.fileId
      );
      expect(downloaded.meta.appName).toBe('PracticeExam');
    });

    it('accepts the 2-arg (token, fileId) form', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();
      const payload = await createFullBackupPayload(mockDb as any);
      const upload = await uploadBackupToDrive(server, server.currentValidToken, payload);

      const downloaded = await downloadBackupFromDrive(server.currentValidToken, upload.fileId);
      expect(downloaded.meta.appName).toBe('PracticeExam');
    });

    it('downloadBackupFromDrive throws error if fileId parameter is empty or non-string', async () => {
      await expect(
        downloadBackupFromDrive(server, server.currentValidToken, '' as any)
      ).rejects.toThrow(/A valid Drive fileId string is required/);
    });
  });

  // ==========================================================================
  // 6. End-to-End 1-Click Sync Orchestration
  // ==========================================================================
  describe('triggerOneClickSync Orchestration', () => {
    it('executes full 1-click cloud sync workflow and updates sync status', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();

      // Configure valid stored auth
      const validAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: server.currentValidToken,
        expiresAt: Date.now() + 3600 * 1000,
        userEmail: 'student@university.edu',
        connected: true
      };
      await saveStoredAuth(validAuth);

      const syncResult = await triggerOneClickSync({ db: mockDb as any, server });

      expect(syncResult.fileId).toBeDefined();
      expect(syncResult.modifiedTime).toBeDefined();
      expect(syncResult.stats.questionBanksCount).toBe(1);
      expect(syncResult.stats.questionsCount).toBe(3);

      const status = getGoogleDriveSyncStatus();
      expect(status.connected).toBe(true);
      expect(status.status).toBe('synced');
      expect(status.lastStatus).toBe('idle');
      expect(status.lastSyncTime).toBeGreaterThan(0);
      expect(status.latestFileId).toBe(syncResult.fileId);
    });

    it('records error state if 1-click sync encounters an error', async () => {
      const mockDb = new MockPracticeExamDB();
      await mockDb.seedRealisticDataset();

      // Expired token and revoke to fail silent renewal
      server.currentValidToken = 'revoked_token';
      const expiredAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'revoked_token',
        expiresAt: Date.now() - 1000,
        userEmail: 'student@university.edu',
        connected: true
      };
      await saveStoredAuth(expiredAuth);

      await expect(triggerOneClickSync({ db: mockDb as any, server })).rejects.toThrow();

      const status = getGoogleDriveSyncStatus();
      expect(status.status).toBe('reauth_needed');
      expect(status.lastStatus).toBe('reconnect_needed');
      expect(status.lastError).toBeDefined();
    });
  });
});
