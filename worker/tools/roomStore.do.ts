/**
 * Production Study Room store: one Durable Object instance per room code.
 *
 * Replaces the per-isolate MemoryRoomStore + edge-cache replication (SECURITY-04): a room's
 * record now lives in exactly one place — the DO whose name is the room code — so create/join
 * read-modify-write cycles serialize on the DO's built-in input gates and credential digests
 * never leave the origin (the previous edge-cache replication copied password/host-secret
 * digests onto shared cache infrastructure).
 *
 * Deliberately typed with minimal structural interfaces instead of the global workers-types
 * DO shapes: the runtime only needs the `(state, env)` constructor shape, and the structural
 * types keep this class unit-testable in plain Node with a fake storage (see
 * roomStore.do.test.ts). The class is exported from the worker entry (`worker/index.ts`) so
 * wrangler can bind it; its RPC methods are callable from the client via the stub.
 *
 * Expiry is enforced twice: reads fail closed on expired records (same semantics as
 * MemoryRoomStore), and a DO alarm set at `expiresAt` self-deletes the storage so abandoned
 * rooms do not linger on the free tier.
 */
import {
  claimRoomVia,
  isRoomExpired,
  joinRoomVia,
  type RoomClaimInput,
  type RoomClaimResult,
  type RoomJoinResult,
  type StudyRoomRecord
} from './studyRoom';

const ROOM_RECORD_KEY = 'room';

/** Structural subset of DurableObjectStorage that the room record actually uses. */
export interface RoomDoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  deleteAll(): Promise<void>;
  deleteAlarm(): Promise<void>;
  setAlarm(timestamp: number): Promise<void>;
}

/** Structural subset of DurableObjectState. */
export interface RoomDoState {
  storage: RoomDoStorage;
}

/** Structural subset of DurableObjectStub for the RPC methods this store calls. */
export interface RoomDoStub {
  get(code: string): Promise<StudyRoomRecord | null>;
  put(code: string, room: StudyRoomRecord): Promise<void>;
  delete(code: string): Promise<unknown>;
  join(code: string, name: string, password: string | null): Promise<RoomJoinResult>;
  claim(code: string, claim: RoomClaimInput): Promise<RoomClaimResult>;
}

/** Structural subset of DurableObjectNamespace (satisfied by the real runtime binding). */
export interface RoomDoNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): RoomDoStub;
}

export class RoomStoreDO {
  constructor(
    private state: RoomDoState,
    // The runtime passes env positionally; reserved for future access, hence the underscore.
    private _env: Record<string, unknown> = {}
  ) {}

  async get(code: string): Promise<StudyRoomRecord | null> {
    // Gated like join/claim: an ungated read could decide "expired -> destroy" while a gated
    // claim is writing a fresh record between the read and the wipe, deleting a just-opened
    // room (quality-round-7 P2). Raw internals exist because join/claim's adapters re-enter
    // them from INSIDE the gate — gating here would deadlock the chain.
    return this.gated(() => this.#readRaw(code));
  }

  async put(code: string, room: StudyRoomRecord): Promise<void> {
    return this.gated(() => this.#putRaw(code, room));
  }

  async delete(_code: string): Promise<void> {
    return this.gated(() => this.#destroy());
  }

  /**
   * LOAD-BEARING GATE: this promise chain is what makes join/claim atomic. Runtime input
   * gates only block event delivery while a *storage* op is in flight — the PBKDF2 awaits
   * inside password/secret verification are NOT storage ops, so concurrent RPCs could
   * interleave there and reopen the concurrent-join split-brain. The chain below serializes
   * the whole read-modify-write cycle per DO instance (including in unit tests, where the
   * runtime gate does not exist). Do not remove it.
   */
  #gate: Promise<unknown> = Promise.resolve();

  private gated<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#gate.then(fn, fn);
    this.#gate = run.catch(() => {});
    return run;
  }

  join(code: string, name: string, password: string | null): Promise<RoomJoinResult> {
    return this.gated(() =>
      joinRoomVia(
        {
          get: (c) => this.#readRaw(c),
          put: (r) => this.#putRaw(r.code, r),
          delete: () => this.#destroy()
        },
        code,
        name,
        password
      )
    );
  }

  claim(code: string, claim: RoomClaimInput): Promise<RoomClaimResult> {
    return this.gated(() =>
      claimRoomVia(
        {
          get: (c) => this.#readRaw(c),
          put: (r) => this.#putRaw(r.code, r),
          delete: () => this.#destroy()
        },
        code,
        claim
      )
    );
  }

  /** Runtime callback: the platform invokes this when the alarm set in `put` fires. */
  async alarm(): Promise<void> {
    // Also gated: an alarm firing mid-claim must not wipe the record the claim is writing.
    return this.gated(() => this.#destroy());
  }

  async #readRaw(code: string): Promise<StudyRoomRecord | null> {
    const room = (await this.state.storage.get<StudyRoomRecord>(ROOM_RECORD_KEY)) ?? null;
    // Defense-in-depth: this DO only ever holds the room it was named after. A mismatched
    // request would mean a routing bug — answer null instead of leaking another room.
    if (!room || room.code !== code) return null;
    if (isRoomExpired(room)) {
      await this.#destroy();
      return null;
    }
    return room;
  }

  async #putRaw(code: string, room: StudyRoomRecord): Promise<void> {
    if (room.code !== code) {
      throw new Error(`Room DO "${code}" cannot store record for room "${room.code}"`);
    }
    await this.state.storage.put(ROOM_RECORD_KEY, room);
    // Self-expire: alarm slightly after expiry so a read at exactly the TTL still sees the
    // room, then the alarm wipes it.
    await this.state.storage.setAlarm(room.expiresAt + 1_000);
  }

  async #destroy(): Promise<void> {
    await this.state.storage.deleteAll();
    await this.state.storage.deleteAlarm();
  }
}

/**
 * RoomStore adapter over the per-room DO namespace. Each get/put/delete resolves the DO
 * instance named after the room code (per-room serialization comes for free) and makes one
 * RPC call — no client-side caching, the DO is authoritative.
 */
export class DoRoomStoreClient {
  constructor(private namespace: RoomDoNamespace) {}

  private stubFor(code: string): RoomDoStub {
    return this.namespace.get(this.namespace.idFromName(code));
  }

  async get(code: string): Promise<StudyRoomRecord | null> {
    return await this.stubFor(code).get(code);
  }

  async put(room: StudyRoomRecord): Promise<void> {
    await this.stubFor(room.code).put(room.code, room);
  }

  async delete(code: string): Promise<void> {
    await this.stubFor(code).delete(code);
  }

  join(code: string, name: string, password: string | null): Promise<RoomJoinResult> {
    return this.stubFor(code).join(code, name, password);
  }

  claim(code: string, claim: RoomClaimInput): Promise<RoomClaimResult> {
    return this.stubFor(code).claim(code, claim);
  }
}
