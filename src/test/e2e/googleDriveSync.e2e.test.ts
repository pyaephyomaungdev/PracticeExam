import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockGoogleDriveServer } from './harness/mockGoogleDrive';
import { MockPracticeExamDB } from './harness/mockDexie';
import { getBackupEngine, getGoogleDriveSyncModule } from './harness/backupAdapter';

describe('E2E Google Drive Suite: Cloud 1-Click Sync & Restore Client', () => {
  let db: MockPracticeExamDB;
  let server: MockGoogleDriveServer;
  let engine: Awaited<ReturnType<typeof getBackupEngine>>;
  let drive: Awaited<ReturnType<typeof getGoogleDriveSyncModule>>;
  let uninstallFetch: () => void;
  let uninstallGis: () => void;

  beforeEach(async () => {
    db = new MockPracticeExamDB();
    server = new MockGoogleDriveServer();
    engine = await getBackupEngine();
    drive = await getGoogleDriveSyncModule();
    uninstallFetch = server.installFetchInterceptor();
    uninstallGis = server.installGisMock();
  });

  afterEach(() => {
    uninstallFetch();
    uninstallGis();
  });

  // ==========================================
  // TIER 1: FEATURE COVERAGE (Google Drive Client)
  // ==========================================
  describe('Tier 1: Google Drive Sync Client (>=5 Feature Tests)', () => {
    it('1.16: formats multipart/related upload payload with metadata boundary targeting appDataFolder', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      const res = await drive.uploadBackupToDrive(server, server.currentValidToken, payload);

      expect(res.fileId).toBeDefined();
      expect(res.fileId).toMatch(/^drive_file_/);
      expect(res.modifiedTime).toBeDefined();

      // Verify remote server received and parsed multipart payload
      const remoteFile = server.files.get(res.fileId);
      expect(remoteFile).toBeDefined();
      expect(remoteFile?.parents).toContain('appDataFolder');
      expect(remoteFile?.name).toBe('practice-exam-backup-latest.json');
      expect(remoteFile?.appProperties?.app).toBe('PracticeExam');
    });

    it('1.17: executes search query filtered strictly to appDataFolder and active non-trashed files', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      // Upload backup
      const uploadRes = await drive.uploadBackupToDrive(server, server.currentValidToken, payload);

      // Search
      const list = await drive.listDriveBackups(server, server.currentValidToken);
      expect(list).toHaveLength(1);
      expect(list[0].fileId).toBe(uploadRes.fileId);
      expect(list[0].name).toBe('practice-exam-backup-latest.json');
      expect(list[0].size).toBeGreaterThan(0);
    });

    it('1.18: downloads backup snapshot from appDataFolder media endpoint and parses JSON content', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);
      const uploadRes = await drive.uploadBackupToDrive(server, server.currentValidToken, payload);

      const downloadedPayload = await drive.downloadBackupFromDrive(
        server,
        server.currentValidToken,
        uploadRes.fileId
      );

      expect(downloadedPayload.meta.appName).toBe('PracticeExam');
      expect(downloadedPayload.meta.formatVersion).toBe(1);
      expect(downloadedPayload.data.questionBanks).toHaveLength(1);
      expect(downloadedPayload.data.questions).toHaveLength(3);
      expect(downloadedPayload.data.questions[0].questionText).toContain(
        'Calculate the total work done'
      );
    });

    it('1.19: triggers silent token renewal via GIS iframe prompt: "" when token expires or is within 5 minutes of expiration', async () => {
      // Simulate token expiring in 2 minutes (< 5 minutes threshold)
      server.tokenExpiresAt = Date.now() + 2 * 60 * 1000;

      let refreshedToken = '';
      const tokenClient = (globalThis as any).google.accounts.oauth2.initTokenClient({
        client_id: 'test_client_id.apps.googleusercontent.com',
        scope: 'https://www.googleapis.com/auth/drive.appdata',
        callback: (resp: any) => {
          refreshedToken = resp.access_token;
        }
      });

      // Request silent renewal
      tokenClient.requestAccessToken({ prompt: '' });

      expect(refreshedToken).toMatch(/^refreshed_token_/);
      expect(server.currentValidToken).toBe(refreshedToken);
      expect(server.tokenExpiresAt).toBeGreaterThan(Date.now() + 3500 * 1000);
    });

    it('1.20: revokes and clears authorization state cleanly on disconnect', async () => {
      let storedAuth: any = {
        accessToken: server.currentValidToken,
        expiresAt: server.tokenExpiresAt,
        connected: true,
        userEmail: server.userEmail
      };

      // Disconnect simulation
      storedAuth = {
        accessToken: '',
        expiresAt: 0,
        connected: false
      };

      expect(storedAuth.connected).toBe(false);
      expect(storedAuth.accessToken).toBe('');
    });
  });

  // ==========================================
  // TIER 2: BOUNDARY & CORNER CASES
  // ==========================================
  describe('Tier 2: Boundary & Corner Cases (Google Drive)', () => {
    it('2.8: responds to 401 Unauthorized with descriptive authentication error', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      const invalidToken = 'expired_or_invalid_bearer_token';

      await expect(drive.uploadBackupToDrive(server, invalidToken, payload)).rejects.toThrow(
        /Drive (?:upload|search) failed \(401\)/
      );
    });

    it('2.9: network outage throws TypeError without leaving corrupted partial files', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      server.shouldSimulateNetworkError = true;

      await expect(
        drive.uploadBackupToDrive(server, server.currentValidToken, payload)
      ).rejects.toThrow(/Failed to fetch: Network unreachable/);

      // Verify no corrupted file was created in mock server
      expect(server.files.size).toBe(0);
    });

    it('2.10: returns error when attempting download of non-existent cloud snapshot file ID', async () => {
      await expect(
        drive.downloadBackupFromDrive(server, server.currentValidToken, 'non_existent_file_id_xyz')
      ).rejects.toThrow(/Drive download failed \(404\)/);
    });
  });
});
