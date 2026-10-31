import React, { useEffect, useState } from 'react';
import {
  Users,
  LogIn,
  Plus,
  Loader2,
  Copy,
  Check,
  AlertCircle,
  X,
  ShieldCheck,
  KeyRound,
  Home
} from 'lucide-react';
import {
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_LIMITS,
  type RoomSummary
} from '../../worker/tools/studyRoom';
import { safeFetchJson } from '../lib/utils';

export interface JoinedRoom {
  code: string;
  hostName: string;
  memberName: string;
  memberId: string;
}

interface StudyRoomPanelProps {
  /** Called when the host creates a room or a student joins one. */
  onHost: (room: JoinedRoom, bankPayload: string) => void;
  onJoin: (room: JoinedRoom, bankPayload: string) => void;
  onClose: () => void;
  /** Title of the bank to share, only needed when hosting. */
  shareableBank?: { title: string; questionCount: number; payload: string } | null;
}

type Tab = 'join' | 'host';

const ROOM_MEMORY_KEY = 'study-room-last-name';

export const StudyRoomPanel: React.FC<StudyRoomPanelProps> = ({
  onHost,
  onJoin,
  onClose,
  shareableBank
}) => {
  const [tab, setTab] = useState<Tab>(shareableBank ? 'host' : 'join');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [protectRoom, setProtectRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdRoom, setCreatedRoom] = useState<RoomSummary | null>(null);
  const [copied, setCopied] = useState(false);

  // Remember the student's name so joining a second room is one field.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(ROOM_MEMORY_KEY);
      if (stored) setName(stored);
    } catch {
      /* ignore */
    }
  }, []);

  const persistName = (value: string) => {
    setName(value);
    try {
      localStorage.setItem(ROOM_MEMORY_KEY, value);
    } catch {
      /* ignore */
    }
  };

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
    setBusy(true);
    try {
      const { ok, data, error: err } = await safeFetchJson<{
        room?: RoomSummary;
        error?: string;
      }>('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostName: name.trim(),
          password: protectRoom && password ? password : undefined,
          bank: {
            title: shareableBank.title,
            questionCount: shareableBank.questionCount,
            payload: shareableBank.payload
          }
        })
      });
      if (!ok || !data?.room) throw new Error(err || 'Could not open the room.');
      setCreatedRoom(data.room);
      onHost(
        {
          code: data.room.code,
          hostName: name.trim(),
          memberName: name.trim(),
          memberId: 'host'
        },
        shareableBank.payload
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the room.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    setError(null);
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) {
      setError('Room codes are 6 characters. Check the code and try again.');
      return;
    }
    if (!name.trim()) {
      setError('Enter your name so the host knows who joined.');
      return;
    }
    setBusy(true);
    try {
      const { ok, data, error: err } = await safeFetchJson<{
        room?: RoomSummary;
        memberId?: string;
        bank?: { payload: string } | null;
        error?: string;
      }>(`/api/rooms/${normalized}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), password: password || undefined })
      });
      if (!ok || !data?.room || !data.bank?.payload) {
        throw new Error(err || 'Could not join the room.');
      }
      persistName(name.trim());
      onJoin(
        {
          code: data.room.code,
          hostName: data.room.hostName,
          memberName: name.trim(),
          memberId: data.memberId || ''
        },
        data.bank.payload
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join the room.');
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!createdRoom) return;
    try {
      await navigator.clipboard.writeText(createdRoom.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard may be blocked; the code is visible on screen anyway */
    }
  };

  /* ---------------------------------------------------------------- */
  /* Host confirmation view                                            */
  /* ---------------------------------------------------------------- */
  if (createdRoom) {
    return (
      <div className="border border-[#18181B] bg-white">
        <div className="px-4 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#4ADE80]" />
            <span className="font-mono-code text-xs font-bold">ROOM OPEN</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 hover:bg-[#3F3F46] cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="text-center space-y-1">
            <div className="font-mono-code text-[11px] text-[#52525B]">ROOM CODE</div>
            <button
              type="button"
              onClick={() => void copyCode()}
              className="font-mono-code text-3xl sm:text-4xl font-bold tracking-[0.3em] text-[#BE185D] hover:text-[#9D174D] cursor-pointer"
              title="Copy room code"
            >
              {createdRoom.code}
            </button>
            <div className="font-mono-code text-[10px] text-[#71717A] flex items-center justify-center gap-1">
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-[#15803D]" /> Copied
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" /> Tap the code to copy
                </>
              )}
            </div>
          </div>

          <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8] space-y-1.5 font-mono-code text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-[#52525B]">Bank</span>
              <span className="text-[#18181B] font-bold truncate text-right">
                {createdRoom.bankTitle}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#52525B]">Questions</span>
              <span className="text-[#18181B] font-bold">{createdRoom.questionCount}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#52525B]">Password</span>
              <span className="text-[#18181B] font-bold">
                {createdRoom.hasPassword ? 'Required' : 'None'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#52525B]">Closes</span>
              <span className="text-[#18181B] font-bold">
                {new Date(createdRoom.expiresAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[#3F3F46] leading-relaxed">
            Share the code with classmates on this network. They open{' '}
            <strong>Join a room</strong>, enter the code, and get their own copy of the bank to
            practise on. Everyone keeps their own answers and score — this shares the questions,
            not a live quiz.
          </p>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 bg-white border border-[#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-bold text-[#18181B] cursor-pointer"
          >
            Back to bank
          </button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Create / join form                                                */
  /* ---------------------------------------------------------------- */
  return (
    <div className="border border-[#18181B] bg-white">
      <div className="px-4 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-[#F472B6]" />
          <span className="font-mono-code text-xs font-bold">STUDY ROOM</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 hover:bg-[#3F3F46] cursor-pointer"
          title="Close"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex border-b border-[#18181B]">
        <button
          type="button"
          onClick={() => {
            setTab('join');
            setError(null);
          }}
          className={`flex-1 px-3 py-2 font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            tab === 'join'
              ? 'bg-[#FDF2F8] text-[#BE185D]'
              : 'bg-white text-[#52525B] hover:bg-[#F4F4F6]'
          }`}
        >
          <LogIn className="w-3.5 h-3.5" /> Join a room
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('host');
            setError(null);
          }}
          disabled={!shareableBank}
          className={`flex-1 px-3 py-2 font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
            tab === 'host'
              ? 'bg-[#FDF2F8] text-[#BE185D]'
              : 'bg-white text-[#52525B] hover:bg-[#F4F4F6]'
          }`}
        >
          <Plus className="w-3.5 h-3.5" /> Host a room
        </button>
      </div>

      <div className="p-4 space-y-3">
        {tab === 'host' && shareableBank && (
          <div className="p-2.5 bg-[#F4F4F6] border border-[#D4D4D8] font-mono-code text-[11px]">
            <span className="text-[#52525B]">Sharing: </span>
            <strong className="text-[#18181B]">{shareableBank.title}</strong>
            <span className="text-[#52525B]"> · {shareableBank.questionCount} questions</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-[#18181B] mb-1">Your name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => persistName(e.target.value.slice(0, ROOM_LIMITS.maxNameChars))}
            placeholder="e.g. Aung"
            className="w-full px-3 py-2 bg-white border border-[#18181B] text-sm text-[#18181B]"
          />
        </div>

        {tab === 'join' && (
          <div>
            <label className="block text-xs font-bold text-[#18181B] mb-1">Room code</label>
            <input
              type="text"
              value={code}
              onChange={(e) =>
                setCode(normalizeRoomCode(e.target.value).slice(0, 6))
              }
              placeholder="ABC234"
              maxLength={6}
              autoCapitalize="characters"
              className="w-full px-3 py-2 bg-white border border-[#18181B] font-mono-code text-lg font-bold tracking-[0.25em] text-[#18181B] uppercase"
            />
          </div>
        )}

        {tab === 'host' ? (
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={protectRoom}
                onChange={(e) => setProtectRoom(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#BE185D]"
              />
              <span className="text-xs text-[#18181B] flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-[#52525B]" />
                Require a password to join
              </span>
            </label>
            {protectRoom && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value.slice(0, ROOM_LIMITS.maxPasswordChars))}
                placeholder="Room password"
                className="w-full px-3 py-2 bg-white border border-[#18181B] text-sm text-[#18181B]"
              />
            )}
          </div>
        ) : (
          <div>
            <label className="block text-xs font-bold text-[#18181B] mb-1">
              Password <span className="font-normal text-[#71717A]">(only if the host set one)</span>
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value.slice(0, ROOM_LIMITS.maxPasswordChars))}
              className="w-full px-3 py-2 bg-white border border-[#18181B] text-sm text-[#18181B]"
            />
          </div>
        )}

        {error && (
          <div className="p-2.5 bg-[#FEF2F2] border border-[#B91C1C] text-[11px] text-[#18181B] flex items-start gap-1.5 leading-relaxed">
            <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void (tab === 'host' ? handleHost() : handleJoin())}
          disabled={busy}
          className="w-full py-2.5 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-50 text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : tab === 'host' ? (
            <Home className="w-3.5 h-3.5" />
          ) : (
            <LogIn className="w-3.5 h-3.5" />
          )}
          {busy ? 'Please wait…' : tab === 'host' ? 'Open room' : 'Join room'}
        </button>

        <p className="text-[10px] text-[#71717A] leading-relaxed">
          Rooms are temporary and hold only a copy of the questions — never your API key or
          answers. A room closes automatically after six hours, or when the host closes it.
        </p>
      </div>
    </div>
  );
};
