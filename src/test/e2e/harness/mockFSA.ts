/**
 * Comprehensive W3C File System Access API Mock Simulator for E2E tests.
 * Simulates DirectoryHandle, FileHandle, and WritableFileStream with atomic .crswap swap mechanics.
 */

export class MockWritableStream implements FileSystemWritableFileStream {
  readonly locked = false;
  private buffer: Uint8Array = new Uint8Array(0);
  public aborted = false;
  public closed = false;

  constructor(
    public filename: string,
    private onCommit: (content: string) => void
  ) {}

  async write(data: FileSystemWriteChunkType): Promise<void> {
    if (this.closed || this.aborted) {
      throw new Error('Writable stream is closed or aborted');
    }
    let chunkBytes: Uint8Array;
    if (typeof data === 'string') {
      chunkBytes = new TextEncoder().encode(data);
    } else if (data instanceof ArrayBuffer) {
      chunkBytes = new Uint8Array(data);
    } else if (ArrayBuffer.isView(data)) {
      chunkBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    } else if (data && typeof data === 'object' && 'data' in data && (data as any).data) {
      const inner = (data as any).data;
      if (typeof inner === 'string') {
        chunkBytes = new TextEncoder().encode(inner);
      } else if (inner instanceof ArrayBuffer) {
        chunkBytes = new Uint8Array(inner);
      } else if (ArrayBuffer.isView(inner)) {
        chunkBytes = new Uint8Array(inner.buffer, inner.byteOffset, inner.byteLength);
      } else {
        chunkBytes = new Uint8Array(0);
      }
    } else {
      chunkBytes = new Uint8Array(0);
    }

    const merged = new Uint8Array(this.buffer.length + chunkBytes.length);
    merged.set(this.buffer);
    merged.set(chunkBytes, this.buffer.length);
    this.buffer = merged;
  }

  async seek(_position: number): Promise<void> {}
  async truncate(_size: number): Promise<void> {
    this.buffer = new Uint8Array(0);
  }

  async close(): Promise<void> {
    if (this.aborted) throw new Error('Cannot close aborted stream');
    this.closed = true;
    const text = new TextDecoder().decode(this.buffer);
    // Atomic swap: commit buffer to parent file handle
    this.onCommit(text);
  }

  async abort(_reason?: any): Promise<void> {
    this.aborted = true;
    this.buffer = new Uint8Array(0);
  }

  getWriter(): WritableStreamDefaultWriter<any> {
    throw new Error('Not implemented');
  }
}

export class MockFileHandle implements FileSystemFileHandle {
  readonly kind = 'file' as const;
  public content = '';

  constructor(public name: string) {}

  async createWritable(
    _options?: FileSystemCreateWritableOptions
  ): Promise<FileSystemWritableFileStream> {
    return new MockWritableStream(this.name, (committedContent) => {
      this.content = committedContent;
    });
  }

  async getFile(): Promise<File> {
    return new File([this.content], this.name, { type: 'application/json' });
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return other === this || other.name === this.name;
  }

  async queryPermission(_descriptor?: any): Promise<PermissionState> {
    return 'granted';
  }

  async requestPermission(_descriptor?: any): Promise<PermissionState> {
    return 'granted';
  }
}

export class MockDirectoryHandle implements FileSystemDirectoryHandle {
  readonly kind = 'directory' as const;
  public files = new Map<string, MockFileHandle>();
  public directories = new Map<string, MockDirectoryHandle>();
  public permissionState: PermissionState = 'granted';
  public userGestureActive = false;

  constructor(public name: string = 'PracticeExam_Backups') {}

  async getFileHandle(
    name: string,
    options?: FileSystemGetFileOptions
  ): Promise<FileSystemFileHandle> {
    if (this.permissionState === 'denied') {
      throw new DOMException('Permission denied', 'NotAllowedError');
    }
    let handle = this.files.get(name);
    if (!handle) {
      if (options?.create) {
        handle = new MockFileHandle(name);
        this.files.set(name, handle);
      } else {
        throw new DOMException(`File '${name}' not found`, 'NotFoundError');
      }
    }
    return handle;
  }

  async getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions
  ): Promise<FileSystemDirectoryHandle> {
    if (this.permissionState === 'denied') {
      throw new DOMException('Permission denied', 'NotAllowedError');
    }
    let handle = this.directories.get(name);
    if (!handle) {
      if (options?.create) {
        handle = new MockDirectoryHandle(name);
        this.directories.set(name, handle);
      } else {
        throw new DOMException(`Directory '${name}' not found`, 'NotFoundError');
      }
    }
    return handle;
  }

  async resolve(possibleDescendant: FileSystemHandle): Promise<string[] | null> {
    for (const [name, handle] of this.files.entries()) {
      if (handle === possibleDescendant || (await handle.isSameEntry(possibleDescendant))) {
        return [name];
      }
    }
    for (const [name, dir] of this.directories.entries()) {
      if (dir === possibleDescendant || (await dir.isSameEntry(possibleDescendant))) {
        return [name];
      }
      const sub = await dir.resolve(possibleDescendant);
      if (sub) return [name, ...sub];
    }
    return null;
  }

  async removeEntry(name: string, _options?: FileSystemRemoveOptions): Promise<void> {
    this.files.delete(name);
    this.directories.delete(name);
  }

  async *keys(): AsyncIterableIterator<string> {
    for (const key of this.files.keys()) {
      yield key;
    }
  }

  async *values(): AsyncIterableIterator<FileSystemHandle> {
    for (const val of this.files.values()) {
      yield val;
    }
  }

  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const entry of this.files.entries()) {
      yield entry;
    }
  }

  [Symbol.asyncIterator](): AsyncIterableIterator<[string, FileSystemHandle]> {
    return this.entries();
  }

  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return other === this;
  }

  async queryPermission(_descriptor?: any): Promise<PermissionState> {
    return this.permissionState;
  }

  async requestPermission(_descriptor?: any): Promise<PermissionState> {
    if (!this.userGestureActive) {
      throw new DOMException(
        'Must be handling a user gesture to show a permission request',
        'SecurityError'
      );
    }
    this.permissionState = 'granted';
    return this.permissionState;
  }
}

export function installMockFSA(supported: boolean = true): {
  defaultHandle: MockDirectoryHandle;
  uninstall: () => void;
} {
  const defaultHandle = new MockDirectoryHandle('TestBackups');
  const original = (globalThis as any).showDirectoryPicker;

  if (supported) {
    (globalThis as any).showDirectoryPicker = async () => defaultHandle;
    if (typeof window !== 'undefined') {
      (window as any).showDirectoryPicker = (globalThis as any).showDirectoryPicker;
    }
  } else {
    delete (globalThis as any).showDirectoryPicker;
    if (typeof window !== 'undefined') {
      delete (window as any).showDirectoryPicker;
    }
  }

  return {
    defaultHandle,
    uninstall: () => {
      if (original) {
        (globalThis as any).showDirectoryPicker = original;
        if (typeof window !== 'undefined') {
          (window as any).showDirectoryPicker = original;
        }
      } else {
        delete (globalThis as any).showDirectoryPicker;
        if (typeof window !== 'undefined') {
          delete (window as any).showDirectoryPicker;
        }
      }
    }
  };
}
