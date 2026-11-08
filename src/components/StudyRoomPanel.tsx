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
import { scriptAttrs } from '../lib/lang';
import { Button, waitMinLoadingDuration } from './ui';
import { ScrollArea } from './ui/scroll-area';

/**
 * How the server keeps rooms. 'memory' means one isolate only, so classmates routed to another
 * isolate cannot find the room. Older servers omit the field.
 */
type RoomStorage = 'durable' | 'memory';

function readStorage(data: unknown): RoomStorage | null {
  const value = (data as { storage?: unknown } | null)?.storage;
  return value === 'durable' || value === 'memory' ? value : null;
}

/** Plain, actionable copy for a failed join. `serverError` is the worker's own message. */
function joinErrorMessage(status: number, serverError: string | undefined, code: string): string {
  const text = serverError ?? '';
  if (status === 0) {
    return "Can't reach the room server. Check your internet connection, then try again.";
  }
  if (status === 404) {
    return `No open room has the code ${code}. Check the code with the host — rooms close after 6 hours, or when the host closes them.`;
  }
  if (status === 401) {
    return /needs a password/i.test(text)
      ? 'This room needs a password. Ask the host for it, type it in the Password box, then try again.'
      : 'That password is not right. Check it with the host, then try again.';
  }
  if (status === 429) {
    return /full/i.test(text)
      ? `This room is full (${ROOM_LIMITS.maxMembers} people). Ask the host to share the bank as a file instead.`
      : 'Too many tries from this network. Wait a few minutes, then try again.';
  }
  if (status >= 500) return 'The room server had a problem. Try again in a minute.';
  return text || 'Could not join the room. Try again.';
}

/** Plain, actionable copy for a failed "Open room". */
function hostErrorMessage(status: number, serverError: string | undefined): string {
  if (status === 0) {
    return "Can't reach the room server. Check your internet connection, then try again.";
  }
  if (status === 429 && !/full/i.test(serverError ?? '')) {
    return 'Too many rooms opened from this network in the last hour. Wait a while, or share the bank as a file instead.';
  }
  // 413 (bank too large) and 503 (no free code) already say what to do.
  if (status === 413 || status === 503) return serverError || 'Could not open the room.';
  if (status >= 500) return 'The room server had a problem. Try again in a minute.';
  return serverError || 'Could not open the room. Try again.';
}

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
  /** From the room responses; 'memory' gets one plain warning line for the host. */
  const [storage, setStorage] = useState<RoomStorage | null>(null);
  /** Why the hosted room is gone (expired, or no longer on the server). */
  const [roomEndedNotice, setRoomEndedNotice] = useState<string | null>(null);
  /** The last status check could not reach the server; the room may still be open. */
  const [syncTrouble, setSyncTrouble] = useState(false);
  /** Inline "close for everyone?" step: closing stops the code working for classmates. */
  const [confirmClose, setConfirmClose] = useState(false);
  /** The invite link, shown as text when the clipboard refused it. */
  const [inviteLinkFallback, setInviteLinkFallback] = useState<string | null>(null);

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
        if (!cancelled) {
          // The host used to be dropped back to the share form with no explanation.
          setRoomEndedNotice(
            `Room ${createdRoom.code} closed after its 6 hours. Classmates who joined keep their copy of the bank. Open a new room to share again.`
          );
          updateHostedRoomState(null);
        }
        return;
      }
      const { ok, status, data } = await safeFetchJson<{ room?: RoomSummary }>(
        `/api/rooms/${createdRoom.code}`
      );
      if (cancelled) return;
      if (ok && data?.room) {
        setSyncTrouble(false);
        const mode = readStorage(data);
        if (mode) setStorage(mode);
        updateHostedRoomState(data.room);
        return;
      }
      if (status === 0 || status >= 500) {
        // A dropped connection says nothing about the room; keep showing it and say so.
        setSyncTrouble(true);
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
        if (cancelled) return;
        if (rehydrate.ok && rehydrate.data?.room) {
          setSyncTrouble(false);
          const mode = readStorage(rehydrate.data);
          if (mode) setStorage(mode);
          updateHostedRoomState(rehydrate.data.room);
          // Reuse rotates the host secret — persist the fresh one or the next close/rehydrate
          // would fail authorization.
          if (rehydrate.data.hostSecret && cached) {
            saveLocalRoomCacheEntry({ ...cached, hostSecret: rehydrate.data.hostSecret });
          }
          return;
        }
        if (rehydrate.status === 0 || rehydrate.status >= 500) {
          setSyncTrouble(true);
          return;
        }
        // The room is gone and its code could not be re-opened: stop showing it as open
        // (the panel used to keep claiming the room was live).
        removeLocalRoomCacheEntry(createdRoom.code);
        setRoomEndedNotice(
          `Room ${createdRoom.code} is no longer open. Classmates who joined keep their copy of the bank. Open a new room to share again.`
        );
        updateHostedRoomState(null);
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
        status,
        data,
        error: err
      } = await safeFetchJson<{
        room?: RoomSummary;
        error?: string;
        storage?: RoomStorage;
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
      if (!ok || !data?.room) throw new Error(hostErrorMessage(status, err));
      await waitMinLoadingDuration(startedAt);
      setStorage(readStorage(data));
      setRoomEndedNotice(null);
      setSyncTrouble(false);
      setConfirmClose(false);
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
    if (!createdRoom || closingRoom) return;
    setConfirmClose(false);
    setClosingRoom(true);
    setError(null);
    const closingCode = createdRoom.code;
    const closesAt = new Date(createdRoom.expiresAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
    try {
      // The per-room host secret (stored at creation) proves ownership — the display name is
      // public information and proves nothing.
      const cached = readLocalRoomCache()[closingCode];
      const result = await safeFetchJson(`/api/rooms/${closingCode}`, {
        method: 'DELETE',
        headers: {
          'X-Room-Host': cached?.hostSecret ?? ''
        }
      });
      // 404 means it was already gone. Anything else: say the code may keep working, instead
      // of claiming the room is closed when the server never heard the request.
      setRoomEndedNotice(
        result.ok || result.status === 404
          ? `Room ${closingCode} is closed. Classmates who joined keep their copy of the bank.`
          : result.status === 403
            ? `Only the browser that opened room ${closingCode} can close it early. The code stops working at ${closesAt}, when the room closes by itself.`
            : `Couldn't reach the room server, so code ${closingCode} may keep working until ${closesAt}, when the room closes by itself.`
      );
    } catch {
      /* Even if network fails, clear local state so host isn't stuck */
    } finally {
      removeLocalRoomCacheEntry(closingCode);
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
        normalized.length !== 6
          ? `Room codes have 6 characters; this one has ${normalized.length}. Check the code with the host.`
          : 'That is not a room code: codes use letters A–Z (no I, L or O) and digits 2–9. Check it with the host.'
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
              throw new Error(joinErrorMessage(401, 'This room needs a password.', normalized));
            }
            if (localEntry.passwordPlain && localEntry.passwordPlain !== password) {
              throw new Error(joinErrorMessage(401, 'That password is not correct.', normalized));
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

      throw new Error(joinErrorMessage(status, err, normalized));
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
      setInviteLinkFallback(null);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked (permissions, insecure context): show the link so it can be copied
      // by hand — unlike the code, the link is not on screen otherwise.
      setInviteLinkFallback(url);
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
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Users className="w-3.5 h-3.5" />
            </span>
            <h2 id={titleId} className="font-serif-exam text-base sm:text-lg font-bold">
              Study room open: {createdRoom.code}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-panel hover:text-sheet cursor-pointer"
            title="Close (the room stays open)"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>

        {shareableBank && (
          <div
            role="group"
            aria-label="Study room mode"
            className="grid grid-cols-2 border-b border-hairline bg-booklet font-mono-code text-xs font-bold"
          >
            <button
              type="button"
              aria-pressed
              onClick={() => setMode('host')}
              className="min-h-11 sm:min-h-0 py-2.5 px-3 bg-sheet text-magenta border-b-2 border-magenta cursor-pointer"
            >
              Hosting {createdRoom.code}
            </button>
            <button
              type="button"
              aria-pressed={false}
              onClick={() => {
                setError(null);
                setMode('join');
              }}
              className="min-h-11 sm:min-h-0 py-2.5 px-3 text-muted hover:text-ink cursor-pointer"
            >
              Join another room
            </button>
          </div>
        )}

        <div className="p-5 space-y-4">
          {/* The lead's worker reports `storage: 'memory'` when this server keeps rooms in one
              isolate only; older servers omit the field, which shows nothing. */}
          {storage === 'memory' && (
            <p role="status" className="text-xs text-ink leading-relaxed">
              On this server, some classmates may not be able to join. If someone can&apos;t, share
              the bank as a file instead.
            </p>
          )}
          {syncTrouble && (
            <p role="status" className="text-xs text-pencil leading-relaxed">
              Can&apos;t reach the room server right now, so the list below may be out of date.
              Still trying…
            </p>
          )}
          <div className="p-4 bg-magenta-tint border-2 border-magenta shadow-tack-3 text-center space-y-2">
            <div className="font-mono-code text-xs font-bold text-magenta-deep inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-magenta" aria-hidden />
              Room code
            </div>
            <button
              type="button"
              onClick={() => void copyCode()}
              aria-label={`Copy room code ${createdRoom.code}`}
              className="font-mono-code text-3xl sm:text-4xl font-bold tracking-[0.3em] text-magenta hover:text-magenta-deep cursor-pointer block mx-auto"
              title="Copy room code"
            >
              {createdRoom.code}
            </button>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void copyCode()}
                className="min-h-9 px-3 py-1.5 bg-sheet border border-ink shadow-tack press-tack hover:bg-booklet font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden /> Code copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden /> Copy code
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void copyInviteLink()}
                className="min-h-9 px-3 py-1.5 bg-ink hover:bg-pencil border border-ink shadow-tack-magenta active:translate-x-[1px] active:translate-y-[1px] active:shadow-press-magenta font-mono-code text-xs font-bold text-sheet inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden /> Link copied
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" aria-hidden /> Copy invite link
                  </>
                )}
              </button>
              {/* A changed button label is not announced; this is. */}
              <span className="sr-only" role="status">
                {copiedCode ? 'Room code copied' : copiedLink ? 'Invite link copied' : ''}
              </span>
            </div>
            {inviteLinkFallback && (
              <p className="text-xs text-ink">
                Copying is blocked here. Select and copy the link:{' '}
                <span className="font-mono-code font-bold select-all [overflow-wrap:anywhere]">
                  {inviteLinkFallback}
                </span>
              </p>
            )}
          </div>

          <div className="p-3 bg-booklet border border-ink shadow-tack space-y-1.5 font-mono-code text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-muted shrink-0">Bank</span>
              {/* Bank titles are often Myanmar: wrap instead of truncating. */}
              <span
                {...scriptAttrs(createdRoom.bankTitle)}
                className="min-w-0 break-words text-ink font-bold text-right"
              >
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
            <div className="px-3 py-2 bg-booklet border-b border-ink flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono-code text-xs">
              <h3 className="font-bold text-ink inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-magenta" aria-hidden />
                In the room ({membersList.length} of {ROOM_LIMITS.maxMembers})
              </h3>
              {/* A still label instead of a spinner that never stopped. */}
              <span className="text-xs text-muted">Updates every few seconds</span>
            </div>
            <ScrollArea className="max-h-36">
              <ul className="divide-y divide-panel font-mono-code text-xs">
                {membersList.map((m, idx) => {
                  const isHostMember =
                    idx === 0 || m.name.toLowerCase() === createdRoom.hostName.toLowerCase();
                  return (
                    <li
                      key={m.id || idx}
                      className="px-3 py-2 flex items-start justify-between gap-2"
                    >
                      {/* Names are often Myanmar: wrap them instead of truncating. */}
                      <span
                        {...scriptAttrs(m.name)}
                        className="min-w-0 break-words font-bold text-ink"
                      >
                        {m.name}
                      </span>
                      {isHostMember ? (
                        <span className="shrink-0 text-xs px-1.5 py-0.5 bg-ink text-sheet font-bold">
                          Host
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs px-1.5 py-0.5 bg-white border border-hairline text-pencil font-bold">
                          Joined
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
            room open in the background. Everyone who joins keeps their own copy of the bank.
          </p>

          {error && (
            <div
              role="alert"
              className="p-2.5 bg-crimson-tint border border-crimson text-xs text-ink flex items-start gap-1.5 leading-relaxed"
            >
              <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" aria-hidden />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Closing stops the code working for everyone, so it asks once (inline, so no second
            dialog stacks over this one). */}
        {confirmClose ? (
          <div className="px-5 py-3.5 bg-crimson-tint border-t border-crimson space-y-2.5">
            <p className="text-sm font-bold text-ink">
              Close room {createdRoom.code} for everyone?
            </p>
            <p className="text-xs text-ink leading-relaxed">
              The code stops working right away. Classmates who already joined keep their copy of
              the bank.
            </p>
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
              <Button
                variant="secondary"
                onClick={() => setConfirmClose(false)}
                className="min-h-11 sm:min-h-0"
              >
                Keep it open
              </Button>
              <Button
                variant="danger"
                loading={closingRoom}
                loadingText="Closing…"
                leftIcon={<Power className="w-3.5 h-3.5" aria-hidden />}
                onClick={() => void handleCloseHostedRoom()}
                className="min-h-11 sm:min-h-0"
              >
                Close room
              </Button>
            </div>
          </div>
        ) : (
          <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={closingRoom}
              onClick={() => setConfirmClose(true)}
              className="min-h-11 sm:min-h-0 px-4 py-2 bg-sheet border border-crimson shadow-tack press-tack hover:bg-crimson-tint disabled:opacity-50 font-mono-code text-xs font-bold text-crimson inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" aria-hidden />
              {closingRoom ? 'Closing…' : 'Close room…'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 sm:min-h-0 px-4 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-sheet cursor-pointer"
            >
              Keep open and return
            </button>
          </div>
        )}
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
            {mode === 'host' ? 'Share this bank in a study room' : 'Join a study room'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-panel hover:text-sheet cursor-pointer"
          title="Close"
        >
          <X className="w-4 h-4" aria-hidden />
        </button>
      </div>

      {shareableBank && (
        <div
          role="group"
          aria-label="Study room mode"
          className="grid grid-cols-2 border-b border-hairline bg-booklet font-mono-code text-xs font-bold"
        >
          <button
            type="button"
            aria-pressed={mode === 'host'}
            onClick={() => {
              setError(null);
              setMode('host');
            }}
            className={`min-h-11 sm:min-h-0 py-2.5 px-3 cursor-pointer transition-colors ${
              mode === 'host'
                ? 'bg-sheet text-magenta border-b-2 border-magenta'
                : 'text-muted hover:text-ink'
            }`}
          >
            Host this bank
          </button>
          <button
            type="button"
            aria-pressed={mode === 'join'}
            onClick={() => {
              setError(null);
              setMode('join');
            }}
            className={`min-h-11 sm:min-h-0 py-2.5 px-3 cursor-pointer transition-colors ${
              mode === 'join'
                ? 'bg-sheet text-magenta border-b-2 border-magenta'
                : 'text-muted hover:text-ink'
            }`}
          >
            Join a room
          </button>
        </div>
      )}

      <div className="p-5 space-y-3.5">
        {/* Why the hosted room ended (expired, closed, or gone from the server). */}
        {roomEndedNotice && mode === 'host' && (
          <div
            role="status"
            className="p-2.5 bg-booklet border border-hairline text-xs text-ink leading-relaxed flex items-start justify-between gap-2"
          >
            <span>{roomEndedNotice}</span>
            <button
              type="button"
              onClick={() => setRoomEndedNotice(null)}
              className="min-h-6 shrink-0 px-1 font-mono-code text-xs font-bold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {mode === 'host' && shareableBank && (
          <div className="p-3 bg-booklet border border-hairline font-mono-code text-xs break-words">
            <span className="text-muted">Sharing: </span>
            <strong {...scriptAttrs(shareableBank.title)} className="text-ink">
              {shareableBank.title}
            </strong>
            <span className="text-muted"> · {shareableBank.questionCount} questions</span>
          </div>
        )}

        <div>
          <label htmlFor="room-your-name" className="block text-sm font-bold text-ink mb-1.5">
            Your name
          </label>
          <input
            id="room-your-name"
            type="text"
            value={name}
            onChange={(e) => persistName(e.target.value.slice(0, ROOM_LIMITS.maxNameChars))}
            placeholder="e.g. Aung"
            autoComplete="nickname"
            {...scriptAttrs(name)}
            className="w-full px-3 py-2 bg-sheet border border-ink text-base sm:text-sm text-ink"
          />
        </div>

        {mode === 'join' && (
          <div>
            <label htmlFor="room-code" className="block text-sm font-bold text-ink mb-1.5">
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
            <label className="min-h-6 flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={protectRoom}
                onChange={(e) => setProtectRoom(e.target.checked)}
                className="w-4 h-4 accent-magenta"
              />
              <span className="text-sm text-ink flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5 text-muted" aria-hidden />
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
                autoComplete="new-password"
                className="w-full px-3 py-2 bg-sheet border border-ink text-base sm:text-sm text-ink"
              />
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="room-password" className="block text-sm font-bold text-ink mb-1.5">
              Password <span className="font-normal text-muted">(only if the host set one)</span>
            </label>
            <input
              id="room-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value.slice(0, ROOM_LIMITS.maxPasswordChars))}
              autoComplete="off"
              className="w-full px-3 py-2 bg-sheet border border-ink text-base sm:text-sm text-ink"
            />
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-2.5 bg-crimson-tint border border-crimson text-xs text-ink flex items-start gap-1.5 leading-relaxed"
          >
            <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        <p className="text-xs text-muted leading-relaxed">
          Rooms last up to 6 hours and hold a copy of the bank (with your practice counts) and the
          names in the room — never your API key or exam answers. A room closes automatically after
          six hours, or when the host closes it.{' '}
          {mode === 'host'
            ? 'Each classmate who joins gets their own copy of the bank, which stays after the room closes.'
            : 'When you join, the bank is saved in your browser and stays there after the room closes.'}
        </p>
      </div>

      <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
        <Button
          variant="secondary"
          onClick={onClose}
          className="hover:bg-booklet min-h-11 sm:min-h-0"
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={busy}
          loadingText="Connecting…"
          leftIcon={
            mode === 'host' ? (
              <Home className="w-3.5 h-3.5" aria-hidden />
            ) : (
              <LogIn className="w-3.5 h-3.5" aria-hidden />
            )
          }
          onClick={() => void (mode === 'host' ? handleHost() : handleJoin())}
          className="min-h-11 sm:min-h-0"
        >
          {mode === 'host' ? 'Open room' : 'Join room'}
        </Button>
      </div>
    </div>
  );
};
