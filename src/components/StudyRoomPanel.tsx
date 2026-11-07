import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  LogIn,
  Copy,
  Check,
  AlertCircle,
  X,
  ShieldCheck,
  KeyRound,
  Home,
  Link2,
  Power
} from 'lucide-react';
import {
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_LIMITS,
  type RoomSummary
} from '../../worker/tools/studyRoom';
import { safeFetchJson } from '../lib/utils';
import { Button, Spinner, waitMinLoadingDuration } from './ui';
import { ScrollArea } from './ui/scroll-area';

export interface JoinedRoom {
  code: string;
  hostName: string;
  memberName: string;
  memberId: string;
}

interface LocalRoomCacheEntry {
  summary: RoomSummary;
  payload: string;
  passwordPlain?: string;
  /** Per-room host secret returned once at creation — authorizes reuse and room close. */
  hostSecret?: string;
}

interface StudyRoomPanelProps {
  /** Called when the host creates a room or a student joins one. */
  onHost: (room: JoinedRoom, bankPayload: string) => void;
  onJoin: (room: JoinedRoom, bankPayload: string) => void;
  onClose: () => void;
  /** Called when the host explicitly closes an active room. */
  onRoomClosed?: () => void;
  /** Title of the bank to share, only needed when hosting. */
  shareableBank?: { title: string; questionCount: number; payload: string } | null;
  /** Optional pre-filled 6-character room code (e.g. from `?room=ABC234` invite link). */
  initialJoinCode?: string;
  /** Id for the panel heading, so a wrapping dialog can reference it with aria-labelledby. */
  titleId?: string;
}

type Tab = 'join' | 'host';

const ROOM_MEMORY_KEY = 'study-room-last-name';
const ACTIVE_HOST_ROOMS_KEY = 'study-room-active-hosts-v1';
const LOCAL_ROOM_CACHE_KEY = 'study-room-local-cache-v1';
const ROOM_BROADCAST_CHANNEL = 'practice-exam-study-rooms';

function readActiveHostRooms(): Record<string, RoomSummary> {
  try {
    const raw = localStorage.getItem(ACTIVE_HOST_ROOMS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, RoomSummary>;
    const now = Date.now();
    const cleaned: Record<string, RoomSummary> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.code === 'string' && v.expiresAt > now) {
        cleaned[k] = v;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeActiveHostRoom(bankTitle: string, summary: RoomSummary | null): void {
  try {
    const current = readActiveHostRooms();
    if (summary) {
      current[bankTitle] = summary;
    } else {
      delete current[bankTitle];
    }
    localStorage.setItem(ACTIVE_HOST_ROOMS_KEY, JSON.stringify(current));
  } catch {
    /* ignore storage quota errors */
  }
}

export function getActiveHostedRoomForBank(bankTitle: string): RoomSummary | null {
  const all = readActiveHostRooms();
  return all[bankTitle] ?? null;
}

function readLocalRoomCache(): Record<string, LocalRoomCacheEntry> {
  try {
    const raw = localStorage.getItem(LOCAL_ROOM_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalRoomCacheEntry>;
    const now = Date.now();
    const valid: Record<string, LocalRoomCacheEntry> = {};
    for (const [code, entry] of Object.entries(parsed)) {
      if (entry?.summary && entry.summary.expiresAt > now) {
        valid[code] = entry;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

function saveLocalRoomCacheEntry(entry: LocalRoomCacheEntry): void {
  try {
    const current = readLocalRoomCache();
    current[entry.summary.code] = entry;
    localStorage.setItem(LOCAL_ROOM_CACHE_KEY, JSON.stringify(current));
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(ROOM_BROADCAST_CHANNEL);
      bc.postMessage({ type: 'room-updated', entry });
      bc.close();
    }
  } catch {
    /* ignore */
  }
}

function removeLocalRoomCacheEntry(code: string): void {
  try {
    const current = readLocalRoomCache();
    delete current[code];
    localStorage.setItem(LOCAL_ROOM_CACHE_KEY, JSON.stringify(current));
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(ROOM_BROADCAST_CHANNEL);
      bc.postMessage({ type: 'room-closed', code });
      bc.close();
    }
  } catch {
    /* ignore */
  }
}

export const StudyRoomPanel: React.FC<StudyRoomPanelProps> = ({
  onHost,
  onJoin,
  onClose,
  onRoomClosed,
  shareableBank,
  initialJoinCode,
  titleId
}) => {
  const normalizedInitialCode = initialJoinCode
    ? normalizeRoomCode(initialJoinCode).slice(0, 6)
    : '';
  const [mode, setMode] = useState<Tab>(() => {
    if (normalizedInitialCode) return 'join';
    return shareableBank ? 'host' : 'join';
  });
  const [name, setName] = useState('');
  const [code, setCode] = useState(normalizedInitialCode);
  const [password, setPassword] = useState('');
  const [protectRoom, setProtectRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [closingRoom, setClosingRoom] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdRoom, setCreatedRoom] = useState<RoomSummary | null>(() =>
    shareableBank ? getActiveHostedRoomForBank(shareableBank.title) : null
  );
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Remember the student's name so joining a second room is one field.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(ROOM_MEMORY_KEY);
      if (stored) setName(stored);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (normalizedInitialCode) {
      setCode(normalizedInitialCode);
      setMode('join');
    }
  }, [normalizedInitialCode]);

  const persistName = (value: string) => {
    setName(value);
    try {
      localStorage.setItem(ROOM_MEMORY_KEY, value);
    } catch {
      /* ignore */
    }
  };

  // Sync createdRoom changes back to localStorage for this bank
  const updateHostedRoomState = useCallback(
    (room: RoomSummary | null) => {
      setCreatedRoom(room);
      if (shareableBank) {
        writeActiveHostRoom(shareableBank.title, room);
      }
    },
    [shareableBank]
  );

  // Poll live room status & member list while hosting; auto-rehydrate if isolate restarted
  useEffect(() => {
    if (!createdRoom) return;
    let cancelled = false;

    const syncRoom = async () => {
      if (Date.now() >= createdRoom.expiresAt) {
        if (!cancelled) updateHostedRoomState(null);
        return;
      }
      const { ok, status, data } = await safeFetchJson<{ room?: RoomSummary }>(
        `/api/rooms/${createdRoom.code}`
      );
      if (cancelled) return;
      if (ok && data?.room) {
        updateHostedRoomState(data.room);
        return;
      }
      // If server returned 404 before expiry and we have the bank payload, rehydrate with same code
      if (status === 404 && shareableBank) {
        const cached = readLocalRoomCache()[createdRoom.code];
        const rehydrate = await safeFetchJson<{ room?: RoomSummary; hostSecret?: string }>(
          '/api/rooms',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              hostName: createdRoom.hostName,
              preferredCode: createdRoom.code,
              password: cached?.passwordPlain || undefined,
              hostSecret: cached?.hostSecret,
              bank: {
                title: shareableBank.title,
                questionCount: shareableBank.questionCount,
                payload: shareableBank.payload
              }
            })
          }
        );
        if (!cancelled && rehydrate.ok && rehydrate.data?.room) {
          updateHostedRoomState(rehydrate.data.room);
          // Reuse rotates the host secret — persist the fresh one or the next close/rehydrate
          // would fail authorization.
          if (rehydrate.data.hostSecret && cached) {
            saveLocalRoomCacheEntry({ ...cached, hostSecret: rehydrate.data.hostSecret });
          }
        }
      }
    };

    void syncRoom();
    const interval = setInterval(() => {
      void syncRoom();
    }, 4000);

    // Also listen for same-browser BroadcastChannel joins
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(ROOM_BROADCAST_CHANNEL);
        bc.onmessage = (ev) => {
          if (
            ev.data?.type === 'room-updated' &&
            ev.data?.entry?.summary?.code === createdRoom.code
          ) {
            updateHostedRoomState(ev.data.entry.summary);
          }
        };
      } catch {
        /* ignore */
      }
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      bc?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the room fields read below are listed; the whole createdRoom object gets a new identity on every 4s poll, which would tear down and restart the polling interval each tick
  }, [
    createdRoom?.code,
    createdRoom?.expiresAt,
    createdRoom?.hostName,
    shareableBank,
    updateHostedRoomState
  ]);

  const handleHost = async () => {
    setError(null);
    if (!shareableBank) {
      setError('Open a question bank first, then share it.');
      return;
    }
    if (!name.trim()) {
      setError('Enter your name so classmates know who is hosting.');
      return;
    }
    const startedAt = Date.now();
    setBusy(true);
    try {
      const hostTrimmed = name.trim();
      persistName(hostTrimmed);
      const roomPassword = protectRoom && password ? password : undefined;
      const {
        ok,
        data,
        error: err
      } = await safeFetchJson<{
        room?: RoomSummary;
        error?: string;
      }>('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: hostTrimmed,
          password: roomPassword,
          bank: {
            title: shareableBank.title,
            questionCount: shareableBank.questionCount,
            payload: shareableBank.payload
          }
        })
      });
      if (!ok || !data?.room) throw new Error(err || 'Could not open the room.');
      await waitMinLoadingDuration(startedAt);
      updateHostedRoomState(data.room);
      saveLocalRoomCacheEntry({
        summary: data.room,
        payload: shareableBank.payload,
        passwordPlain: roomPassword,
        hostSecret: (data as { hostSecret?: string }).hostSecret
      });
      onHost(
        {
          code: data.room.code,
          hostName: hostTrimmed,
          memberName: hostTrimmed,
          memberId: 'host'
        },
        shareableBank.payload
      );
    } catch (err) {
      await waitMinLoadingDuration(startedAt);
      setError(err instanceof Error ? err.message : 'Could not open the room.');
    } finally {
      setBusy(false);
    }
  };

  const handleCloseHostedRoom = async () => {
    if (!createdRoom) return;
    setClosingRoom(true);
    setError(null);
    try {
      // The per-room host secret (stored at creation) proves ownership — the display name is
      // public information and proves nothing.
      const cached = readLocalRoomCache()[createdRoom.code];
      await safeFetchJson(`/api/rooms/${createdRoom.code}`, {
        method: 'DELETE',
        headers: {
          'X-Room-Host': cached?.hostSecret ?? ''
        }
      });
    } catch {
      /* Even if network fails, clear local state so host isn't stuck */
    } finally {
      removeLocalRoomCacheEntry(createdRoom.code);
      updateHostedRoomState(null);
      setClosingRoom(false);
      onRoomClosed?.();
    }
  };

  const handleJoin = async () => {
    setError(null);
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) {
      setError(
        'Room codes are 6 characters (letters A–Z and digits 2–9). Check the code and try again.'
      );
      return;
    }
    if (!name.trim()) {
      setError('Enter your name so the host knows who joined.');
      return;
    }
    const startedAt = Date.now();
    setBusy(true);
    try {
      const memberTrimmed = name.trim();
      const {
        ok,
        status,
        data,
        error: err
      } = await safeFetchJson<{
        room?: RoomSummary;
        memberId?: string;
        bank?: { payload: string } | null;
        error?: string;
      }>(`/api/rooms/${normalized}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: memberTrimmed, password: password || undefined })
      });

      if (ok && data?.room && data.bank?.payload) {
        await waitMinLoadingDuration(startedAt);
        persistName(memberTrimmed);
        saveLocalRoomCacheEntry({
          summary: data.room,
          payload: data.bank.payload
        });
        onJoin(
          {
            code: data.room.code,
            hostName: data.room.hostName,
            memberName: memberTrimmed,
            memberId: data.memberId || ''
          },
          data.bank.payload
        );
        return;
      }

      // Same-browser / offline local cache fallback if the worker isolate restarted
      if (status === 404) {
        const localEntry = readLocalRoomCache()[normalized];
        if (localEntry && localEntry.summary.expiresAt > Date.now()) {
          if (localEntry.summary.hasPassword) {
            if (!password) {
              throw new Error('This room needs a password.');
            }
            if (localEntry.passwordPlain && localEntry.passwordPlain !== password) {
              throw new Error('That password is not correct.');
            }
          }
          const existingMembers = localEntry.summary.members ?? [
            {
              id: 'host',
              name: localEntry.summary.hostName,
              joinedAt: localEntry.summary.createdAt
            }
          ];
          const alreadyIn = existingMembers.some(
            (m) => m.name.toLowerCase() === memberTrimmed.toLowerCase()
          );
          const nextMembers = alreadyIn
            ? existingMembers
            : [
                ...existingMembers,
                { id: `member-${Date.now()}`, name: memberTrimmed, joinedAt: Date.now() }
              ];
          const updatedSummary: RoomSummary = {
            ...localEntry.summary,
            memberCount: nextMembers.length,
            members: nextMembers
          };
          await waitMinLoadingDuration(startedAt);
          saveLocalRoomCacheEntry({
            ...localEntry,
            summary: updatedSummary
          });
          persistName(memberTrimmed);
          onJoin(
            {
              code: updatedSummary.code,
              hostName: updatedSummary.hostName,
              memberName: memberTrimmed,
              memberId: nextMembers[nextMembers.length - 1].id
            },
            localEntry.payload
          );
          return;
        }
      }

      throw new Error(err || 'Could not join the room.');
    } catch (err) {
      await waitMinLoadingDuration(startedAt);
      setError(err instanceof Error ? err.message : 'Could not join the room.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!createdRoom) return;
    try {
      await navigator.clipboard.writeText(createdRoom.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      /* clipboard may be blocked; the code is visible on screen anyway */
    }
  };

  const getInviteUrl = () => {
    if (!createdRoom || typeof window === 'undefined') return '';
    return `${window.location.origin}/app?room=${createdRoom.code}`;
  };

  const copyInviteLink = async () => {
    const url = getInviteUrl();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      /* ignore */
    }
  };

  const membersList = createdRoom?.members?.length
    ? createdRoom.members
    : createdRoom
      ? [{ id: 'host', name: createdRoom.hostName, joinedAt: createdRoom.createdAt }]
      : [];

  /* ---------------------------------------------------------------- */
  /* Host confirmation view                                            */
  /* ---------------------------------------------------------------- */
  if (createdRoom && mode === 'host') {
    return (
      <div className="bg-sheet text-ink">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-emerald text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
            </span>
            <h2 id={titleId} className="font-serif-exam text-base sm:text-lg font-bold">
              Study Room Open ({createdRoom.code})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-panel hover:text-sheet cursor-pointer"
            title="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {shareableBank && (
          <div className="grid grid-cols-2 border-b border-hairline bg-booklet font-mono-code text-xs font-bold">
            <button
              type="button"
              onClick={() => setMode('host')}
              className="py-2.5 px-3 bg-sheet text-magenta border-b-2 border-magenta cursor-pointer"
            >
              HOSTING ({createdRoom.code})
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode('join');
              }}
              className="py-2.5 px-3 text-muted hover:text-ink cursor-pointer"
            >
              JOIN ANOTHER ROOM
            </button>
          </div>
        )}

        <div className="p-5 space-y-4">
          <div className="p-4 bg-magenta-tint border-2 border-magenta shadow-tack-3 text-center space-y-2">
            <div className="font-mono-code text-xs font-bold text-magenta-deep uppercase tracking-wider inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald" />
              6-CHARACTER ROOM CODE
            </div>
            <button
              type="button"
              onClick={() => void copyCode()}
              className="font-mono-code text-3xl sm:text-4xl font-bold tracking-[0.3em] text-magenta hover:text-magenta-deep cursor-pointer block mx-auto"
              title="Copy room code"
            >
              {createdRoom.code}
            </button>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void copyCode()}
                className="px-3 py-1.5 bg-sheet border border-ink shadow-tack press-tack hover:bg-booklet font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald" /> Code copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" /> Copy code
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void copyInviteLink()}
                className="px-3 py-1.5 bg-ink hover:bg-pencil border border-ink shadow-tack-magenta active:translate-x-[1px] active:translate-y-[1px] active:shadow-press-magenta font-mono-code text-xs font-bold text-sheet inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-bright" /> Link copied
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" /> Copy invite link
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="p-3 bg-booklet border border-ink shadow-tack space-y-1.5 font-mono-code text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted">Bank</span>
              <span className="text-ink font-bold truncate text-right">
                {createdRoom.bankTitle}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Questions</span>
              <span className="text-ink font-bold">{createdRoom.questionCount}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Password</span>
              <span className="text-ink font-bold">
                {createdRoom.hasPassword ? 'Required' : 'None (open code)'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted">Closes at</span>
              <span className="text-ink font-bold">
                {new Date(createdRoom.expiresAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </span>
            </div>
          </div>

          {/* Live Classmates Joined Roster */}
          <div className="border-2 border-ink shadow-tack-3 bg-sheet">
            <div className="px-3 py-2 bg-booklet border-b border-ink flex items-center justify-between font-mono-code text-xs">
              <span className="font-bold text-ink inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-magenta" />
                PARTICIPANTS ({membersList.length}/{ROOM_LIMITS.maxMembers})
              </span>
              <span className="text-caption text-emerald inline-flex items-center gap-1">
                <Spinner className="w-3 h-3" /> Live sync
              </span>
            </div>
            <ScrollArea className="max-h-36">
              <ul className="divide-y divide-panel font-mono-code text-xs">
                {membersList.map((m, idx) => {
                  const isHostMember =
                    idx === 0 || m.name.toLowerCase() === createdRoom.hostName.toLowerCase();
                  return (
                    <li
                      key={m.id || idx}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="font-bold text-ink truncate">{m.name}</span>
                      {isHostMember ? (
                        <span className="text-caption px-1.5 py-0.5 bg-ink text-sheet font-bold">
                          HOST
                        </span>
                      ) : (
                        <span className="text-caption px-1.5 py-0.5 bg-emerald-tint border border-emerald text-emerald font-bold">
                          JOINED
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </ScrollArea>
          </div>

          <p className="text-xs text-muted leading-relaxed">
            Share the 6-character code or invite link with classmates. Closing this dialog keeps the
            room open in the background.
          </p>
        </div>

        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={closingRoom}
            onClick={() => void handleCloseHostedRoom()}
            className="px-4 py-2 bg-sheet border border-crimson shadow-tack press-tack hover:bg-crimson-tint disabled:opacity-50 font-mono-code text-xs font-bold text-crimson inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" />
            {closingRoom ? 'Closing…' : 'Close room'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-sheet cursor-pointer"
          >
            Keep open &amp; return
          </button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Create / join form                                                */
  /* ---------------------------------------------------------------- */
  return (
    <div className="bg-sheet text-ink">
      <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            {mode === 'host' ? (
              <Users className="w-3.5 h-3.5" />
            ) : (
              <LogIn className="w-3.5 h-3.5" />
            )}
          </span>
          <h2 id={titleId} className="font-serif-exam text-base sm:text-lg font-bold">
            {mode === 'host' ? 'Share with a Study Room?' : 'Join a Study Room'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-panel hover:text-sheet cursor-pointer"
          title="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {shareableBank && (
        <div className="grid grid-cols-2 border-b border-hairline bg-booklet font-mono-code text-xs font-bold">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('host');
            }}
            className={`py-2.5 px-3 cursor-pointer transition-colors ${
              mode === 'host'
                ? 'bg-sheet text-magenta border-b-2 border-magenta'
                : 'text-muted hover:text-ink'
            }`}
          >
            HOST THIS BANK
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('join');
            }}
            className={`py-2.5 px-3 cursor-pointer transition-colors ${
              mode === 'join'
                ? 'bg-sheet text-magenta border-b-2 border-magenta'
                : 'text-muted hover:text-ink'
            }`}
          >
            JOIN A ROOM
          </button>
        </div>
      )}

      <div className="p-5 space-y-3.5">
        {mode === 'host' && shareableBank && (
          <div className="p-3 bg-booklet border border-hairline font-mono-code text-xs">
            <span className="text-muted">Sharing: </span>
            <strong className="text-ink">{shareableBank.title}</strong>
            <span className="text-muted"> · {shareableBank.questionCount} questions</span>
          </div>
        )}

        <div>
          <label htmlFor="room-your-name" className="block text-xs font-bold text-ink mb-1">
            Your name
          </label>
          <input
            id="room-your-name"
            type="text"
            value={name}
            onChange={(e) => persistName(e.target.value.slice(0, ROOM_LIMITS.maxNameChars))}
            placeholder="e.g. Aung"
            className="w-full px-3 py-2 bg-sheet border border-ink text-sm text-ink"
          />
        </div>

        {mode === 'join' && (
          <div>
            <label htmlFor="room-code" className="block text-xs font-bold text-ink mb-1">
              Room code
            </label>
            <input
              id="room-code"
              type="text"
              value={code}
              onChange={(e) => setCode(normalizeRoomCode(e.target.value).slice(0, 6))}
              placeholder="ABC234"
              maxLength={6}
              autoCapitalize="characters"
              className="w-full px-3 py-2 bg-sheet border border-ink font-mono-code text-lg font-bold tracking-[0.25em] text-ink uppercase"
            />
          </div>
        )}

        {mode === 'host' ? (
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={protectRoom}
                onChange={(e) => setProtectRoom(e.target.checked)}
                className="w-3.5 h-3.5 accent-magenta"
              />
              <span className="text-xs text-ink flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-muted" />
                Require a password to join
              </span>
            </label>
            {protectRoom && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value.slice(0, ROOM_LIMITS.maxPasswordChars))}
                placeholder="Room password"
                aria-label="Room password"
                className="w-full px-3 py-2 bg-sheet border border-ink text-sm text-ink"
              />
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="room-password" className="block text-xs font-bold text-ink mb-1">
              Password <span className="font-normal text-muted">(only if the host set one)</span>
            </label>
            <input
              id="room-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value.slice(0, ROOM_LIMITS.maxPasswordChars))}
              className="w-full px-3 py-2 bg-sheet border border-ink text-sm text-ink"
            />
          </div>
        )}

        {error && (
          <div className="p-2.5 bg-crimson-tint border border-crimson text-xs text-ink flex items-start gap-1.5 leading-relaxed">
            <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <p className="text-xs text-muted leading-relaxed">
          Rooms last up to 6 hours and hold a copy of the bank (with your practice counts) and the
          names in the room — never your API key or exam answers. A room closes automatically after
          six hours, or when the host closes it.
        </p>
      </div>

      <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
        <Button variant="secondary" onClick={onClose} className="hover:bg-booklet">
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={busy}
          loadingText="Connecting…"
          leftIcon={
            mode === 'host' ? <Home className="w-3.5 h-3.5" /> : <LogIn className="w-3.5 h-3.5" />
          }
          onClick={() => void (mode === 'host' ? handleHost() : handleJoin())}
        >
          {mode === 'host' ? 'Open room' : 'Join room'}
        </Button>
      </div>
    </div>
  );
};
