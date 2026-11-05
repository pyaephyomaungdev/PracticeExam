/**
 * Google Drive REST API v3 and Google Identity Services (GIS) Mock Server for E2E tests.
 * Accurately models appDataFolder multipart uploads, search filters, and silent token renewal.
 */

export interface RemoteDriveFile {
  id: string;
  name: string;
  parents: string[];
  description?: string;
  appProperties?: Record<string, string>;
  modifiedTime: string;
  size: number;
  content: string;
}

export class MockGoogleDriveServer {
  public files = new Map<string, RemoteDriveFile>();
  public currentValidToken = 'mock_valid_access_token_123';
  public userEmail = 'student@university.edu';
  public shouldSimulateNetworkError = false;
  public tokenExpiresAt = Date.now() + 3600 * 1000;
  public uploadCallsCount = 0;
  public searchCallsCount = 0;
  public downloadCallsCount = 0;

  constructor() {
    this.reset();
  }

  reset() {
    this.files.clear();
    this.currentValidToken = 'mock_valid_access_token_123';
    this.userEmail = 'student@university.edu';
    this.shouldSimulateNetworkError = false;
    this.tokenExpiresAt = Date.now() + 3600 * 1000;
    this.uploadCallsCount = 0;
    this.searchCallsCount = 0;
    this.downloadCallsCount = 0;
  }

  handleFetch(url: string, init?: RequestInit): Response {
    if (this.shouldSimulateNetworkError) {
      throw new TypeError('Failed to fetch: Network unreachable');
    }

    const headers = new Headers(init?.headers);
    const auth = headers.get('Authorization');
    const bearer = auth?.replace(/^Bearer\s+/i, '');

    if (!bearer || bearer !== this.currentValidToken || Date.now() > this.tokenExpiresAt) {
      return new Response(
        JSON.stringify({
          error: {
            code: 401,
            message: 'Invalid Credentials',
            status: 'UNAUTHENTICATED'
          }
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 1. Search files: GET https://www.googleapis.com/drive/v3/files
    if (
      url.includes('/drive/v3/files') &&
      (!init || init.method === 'GET') &&
      !url.includes('alt=media')
    ) {
      this.searchCallsCount++;
      const urlObj = new URL(url, 'https://www.googleapis.com');
      const spaces = urlObj.searchParams.get('spaces');
      const q = urlObj.searchParams.get('q') || '';

      const matchedFiles: any[] = [];
      for (const file of this.files.values()) {
        if (spaces === 'appDataFolder' && !file.parents.includes('appDataFolder')) {
          continue;
        }
        if (
          q.includes("name = 'practice-exam-backup-latest.json'") ||
          q.includes("name='practice-exam-backup-latest.json'")
        ) {
          if (file.name !== 'practice-exam-backup-latest.json') continue;
        }
        matchedFiles.push({
          id: file.id,
          name: file.name,
          modifiedTime: file.modifiedTime,
          size: file.size,
          appProperties: file.appProperties
        });
      }

      matchedFiles.sort(
        (a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime()
      );

      return new Response(JSON.stringify({ files: matchedFiles }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 2. Download file media: GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media
    if (url.includes('/drive/v3/files/') && url.includes('alt=media')) {
      this.downloadCallsCount++;
      const match = url.match(/\/drive\/v3\/files\/([^?]+)/);
      const fileId = match ? match[1] : '';
      const file = this.files.get(fileId);
      if (!file) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'File not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(file.content, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 3. Multipart file upload: POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart
    if (url.includes('/upload/drive/v3/files') && (init?.method === 'POST' || !init?.method)) {
      this.uploadCallsCount++;
      const body = typeof init?.body === 'string' ? init.body : '';
      const contentType = headers.get('Content-Type') || '';
      const boundaryMatch = contentType.match(/boundary=([^;]+)/);
      const boundary = boundaryMatch ? boundaryMatch[1].trim() : '';

      let metadata: any = { name: 'practice-exam-backup-latest.json', parents: ['appDataFolder'] };
      let fileContent = '';

      if (boundary && body.includes(boundary)) {
        const parts = body.split(`--${boundary}`);
        for (const part of parts) {
          if (part.includes('Content-Type: application/json; charset=UTF-8')) {
            const jsonPart = part
              .substring(
                part.indexOf('\r\n\r\n') !== -1
                  ? part.indexOf('\r\n\r\n') + 4
                  : part.indexOf('\n\n') + 2
              )
              .trim();
            try {
              metadata = JSON.parse(jsonPart);
            } catch {}
          } else if (part.includes('Content-Type: application/json') || part.includes('{"meta":')) {
            const jsonPart = part
              .substring(
                part.indexOf('\r\n\r\n') !== -1
                  ? part.indexOf('\r\n\r\n') + 4
                  : part.indexOf('\n\n') + 2
              )
              .replace(/--$/, '')
              .trim();
            fileContent = jsonPart;
          }
        }
      } else {
        fileContent = body;
      }

      const fileId = `drive_file_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const now = Date.now() + this.uploadCallsCount * 1000;
      const fileRecord: RemoteDriveFile = {
        id: fileId,
        name: metadata.name || 'practice-exam-backup-latest.json',
        parents: metadata.parents || ['appDataFolder'],
        description: metadata.description,
        appProperties: metadata.appProperties,
        modifiedTime: new Date(now).toISOString(),
        size: new TextEncoder().encode(fileContent).length,
        content: fileContent
      };

      this.files.set(fileId, fileRecord);

      return new Response(
        JSON.stringify({
          id: fileRecord.id,
          name: fileRecord.name,
          modifiedTime: fileRecord.modifiedTime,
          size: fileRecord.size
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 4. Update file media: PATCH https://www.googleapis.com/upload/drive/v3/files/{fileId}?uploadType=media
    if (url.includes('/upload/drive/v3/files/') && init?.method === 'PATCH') {
      this.uploadCallsCount++;
      const match = url.match(/\/upload\/drive\/v3\/files\/([^?]+)/);
      const fileId = match ? match[1] : '';
      const existing = this.files.get(fileId);
      if (!existing) {
        return new Response(JSON.stringify({ error: { code: 404, message: 'File not found' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const body = typeof init?.body === 'string' ? init.body : '';
      existing.content = body;
      existing.modifiedTime = new Date(Date.now() + this.uploadCallsCount * 1000).toISOString();
      existing.size = new TextEncoder().encode(body).length;

      return new Response(
        JSON.stringify({
          id: existing.id,
          name: existing.name,
          modifiedTime: existing.modifiedTime,
          size: existing.size
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response('Not found in mock', { status: 404 });
  }

  installFetchInterceptor(): () => void {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('googleapis.com')) {
        return this.handleFetch(url, init);
      }
      return originalFetch(input, init);
    };

    return () => {
      globalThis.fetch = originalFetch;
    };
  }

  installGisMock(): () => void {
    const originalGoogle = (globalThis as any).google;
    (globalThis as any).google = {
      accounts: {
        oauth2: {
          initTokenClient: (config: any) => ({
            requestAccessToken: (options?: { prompt?: string }) => {
              if (options?.prompt === '' && this.currentValidToken.includes('revoked')) {
                config.callback({ error: 'consent_required' });
                return;
              }
              const newToken = `refreshed_token_${Date.now()}`;
              this.currentValidToken = newToken;
              this.tokenExpiresAt = Date.now() + 3600 * 1000;
              config.callback({
                access_token: newToken,
                expires_in: '3600',
                scope: config.scope
              });
            }
          })
        }
      }
    };

    return () => {
      if (originalGoogle) {
        (globalThis as any).google = originalGoogle;
      } else {
        delete (globalThis as any).google;
      }
    };
  }
}
