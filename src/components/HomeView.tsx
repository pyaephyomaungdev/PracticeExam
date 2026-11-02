import React, { useEffect, useState } from 'react';
import { Download, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { Logo } from './Logo';
import { db, type QuestionBankRecord } from '../db/database';
import {
  ActionMenu,
  Button,
  ConfirmModal,
  ModalDialog,
  useContextMenu
} from './ui';
import { parseBankImportJson, type BankImportResult } from '../lib/bankImport';
import { StudyRoomPanel } from './StudyRoomPanel';
import { ResumeExamCard } from './ResumeExamCard';
import { TodaySuggestionCard } from './TodaySuggestionCard';
import { deleteThreadsForBank } from '../lib/chatStore';
import { deleteArtifactsForBank } from '../lib/artifactStore';
import { isValidRoomCode, normalizeRoomCode } from '../../worker/tools/studyRoom';

interface HomeViewProps {
  banks: QuestionBankRecord[];
  onOpenBank: (id: string) => void;
  onCreate: () => void;
  onLoadExample: () => void;
  onRefresh: () => void;
  onOpenProgress: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  banks,
  onOpenBank,
  onCreate,
  onLoadExample,
  onRefresh,
  onOpenProgress
}) => {
  const [deleteTarget, setDeleteTarget] = useState<QuestionBankRecord | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [initialRoomCode, setInitialRoomCode] = useState<string | undefined>(undefined);
  const [pendingImport, setPendingImport] = useState<BankImportResult | null>(null);
  const { openContextMenu, closeContextMenu, getContextPosFor } = useContextMenu<string>();

  // Auto-open Join Study Room dialog when visiting an invite link like /app?room=ABC234
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const rawRoom = params.get('room');
    if (!rawRoom) return;
    const normalized = normalizeRoomCode(rawRoom);
    if (isValidRoomCode(normalized)) {
      setInitialRoomCode(normalized);
      setJoinOpen(true);
    }
  }, []);

  const clearRoomQueryParam = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseBankImportJson(text);
      if (result.bundles.length === 0) {
        setErrorMessage(result.report.errors.join('\n') || 'Could not import this file.');
        return;
      }
      setPendingImport(result);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not read or parse this file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingImport) return;
    try {
      await db.transaction('rw', db.questionBanks, db.questions, async () => {
        for (const bundle of pendingImport.bundles) {
          await db.questionBanks.put(bundle.bank);
          await db.questions.bulkPut(bundle.questions);
        }
      });
      setPendingImport(null);
      onRefresh();
    } catch (err: any) {
      setErrorMessage(`Failed to save imported bank: ${err?.message || 'Database error'}`);
    }
  };

  const handleExportBank = async (bank: QuestionBankRecord) => {
    const questions = await db.questions.where('bankId').equals(bank.id).toArray();
    const blob = new Blob([JSON.stringify({ schemaVersion: 1, bank, questions }, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${bank.code.toLowerCase()}-question-bank.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Saves a bank received from a study room into this device's library. */
  const handleJoinedRoomPayload = async (payload: string) => {
    const { bundles, report } = parseBankImportJson(payload);
    if (bundles.length === 0) {
      setErrorMessage(report.errors[0] || 'That shared bank could not be read.');
      return;
    }
    try {
      let firstNewBankId: string | null = null;
      for (const bundle of bundles) {
        const newBankId = `bank-room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        if (!firstNewBankId) firstNewBankId = newBankId;
        await db.questionBanks.put({
          ...bundle.bank,
          id: newBankId,
          title: `${bundle.bank.title} (shared)`,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });
        await db.questions.bulkPut(
          bundle.questions.map((q) => ({
            ...q,
            id: `q-${newBankId}-${Math.random().toString(36).slice(2, 9)}`,
            bankId: newBankId
          }))
        );
      }
      clearRoomQueryParam();
      setJoinOpen(false);
      onRefresh();
      if (firstNewBankId) {
        onOpenBank(firstNewBankId);
      }
    } catch (err: any) {
      setErrorMessage(`Failed to save the shared bank: ${err?.message || 'Database error'}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    await db.transaction('rw', db.questionBanks, db.questions, db.examSessions, async () => {
      await db.questionBanks.delete(id);
      await db.questions.where('bankId').equals(id).delete();
      await db.examSessions.where('bankId').equals(id).delete();
    });
    // Study Chat threads and generated artefacts live in their own databases, so the Dexie
    // transaction above cannot reach them. Without this they outlive the bank and are orphaned
    // forever — the student pays to generate a guide that no screen can ever show again.
    await Promise.all([deleteThreadsForBank(id), deleteArtifactsForBank(id)]);
    setDeleteTarget(null);
    onRefresh();
  };

  const secondary = (
    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-4 sm:gap-5 text-sm">
      <label className="text-[#BE185D] underline underline-offset-2 cursor-pointer">
        Import a bank file
        <input type="file" accept=".json" onChange={handleImport} className="hidden" />
      </label>
      <button
        type="button"
        onClick={onLoadExample}
        className="text-[#BE185D] underline underline-offset-2 cursor-pointer"
      >
        Load an example bank
      </button>
      <button
        type="button"
        onClick={() => setJoinOpen(true)}
        className="text-[#BE185D] underline underline-offset-2 cursor-pointer"
      >
        Join a study room
      </button>
      <button
        type="button"
        onClick={onOpenProgress}
        className="text-[#BE185D] underline underline-offset-2 cursor-pointer"
      >
        Progress &amp; readiness
      </button>
    </div>
  );

  const closeJoinModal = () => {
    clearRoomQueryParam();
    setJoinOpen(false);
  };

  const modals = (
    <>
      <ModalDialog
        open={joinOpen}
        onClose={closeJoinModal}
        titleId="join-room-title"
        hideHeader
        maxWidth="md"
      >
        <StudyRoomPanel
          titleId="join-room-title"
          shareableBank={null}
          initialJoinCode={initialRoomCode}
          onHost={() => undefined}
          onJoin={(_room, payload) => void handleJoinedRoomPayload(payload)}
          onClose={closeJoinModal}
        />
      </ModalDialog>
      <ConfirmModal
        open={Boolean(pendingImport)}
        icon={<Download className="w-3.5 h-3.5" />}
        title={
          pendingImport?.bundles.length === 1
            ? `Import "${pendingImport.bundles[0].bank.title}"?`
            : `Import ${pendingImport?.bundles.length ?? 0} Question Banks?`
        }
        description={
          pendingImport
            ? `This file contains ${pendingImport.bundles.length} bank(s) with ${pendingImport.report.totalQuestions} questions.`
            : ''
        }
        details={
          pendingImport ? (
            <div className="space-y-3 font-mono-code text-xs">
              <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8] space-y-1.5">
                <div className="flex justify-between font-bold text-[#18181B]">
                  <span>Total Questions:</span>
                  <span>{pendingImport.report.totalQuestions}</span>
                </div>
                <div className="flex justify-between text-[#15803D]">
                  <span>Accepted (Clean):</span>
                  <span>{pendingImport.report.accepted}</span>
                </div>
                <div className="flex justify-between text-[#B45309]">
                  <span>Repaired / Standardized:</span>
                  <span>{pendingImport.report.repaired}</span>
                </div>
                {pendingImport.report.dropped > 0 && (
                  <div className="flex justify-between text-[#B91C1C] font-bold">
                    <span>Dropped (Unfixable):</span>
                    <span>{pendingImport.report.dropped}</span>
                  </div>
                )}
              </div>
              {pendingImport.bundles.length > 0 && (
                <div className="space-y-1">
                  <span className="font-bold text-[#18181B] block">Banks to import:</span>
                  <ul className="list-disc list-inside space-y-0.5 text-[#52525B]">
                    {pendingImport.bundles.map((b, idx) => (
                      <li key={idx} className="truncate">
                        [{b.bank.code}] {b.bank.title} ({b.questions.length} Qs)
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : undefined
        }
        confirmLabel="Confirm Import"
        cancelLabel="Cancel"
        variant="primary"
        onConfirm={handleConfirmImport}
        onCancel={() => setPendingImport(null)}
      />
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete question bank?"
        description={`Are you sure you want to permanently delete "${deleteTarget?.title ?? ''}" and all of its questions and exam history from this browser?`}
        confirmLabel="Delete Bank"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmModal
        open={Boolean(errorMessage)}
        title="Import failed"
        description={errorMessage || ''}
        confirmLabel="OK"
        variant="danger"
        hideCancel
        onConfirm={() => setErrorMessage(null)}
        onCancel={() => setErrorMessage(null)}
      />
    </>
  );

  if (banks.length === 0) {
    return (
      <div className="max-w-xl mx-auto py-12 sm:py-20 text-center space-y-6 sm:space-y-8">
        <ResumeExamCard />
        <div className="flex justify-center">
          <Logo size={56} animated />
        </div>
        <h1 className="font-serif-exam text-2xl sm:text-3xl font-bold">No question banks yet</h1>
        <p className="text-[#3F3F46] text-sm sm:text-base">
          Upload your notes, quizzes or textbooks and turn them into practice exams.
        </p>
        <Button
          variant="primary"
          size="lg"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={onCreate}
          className="w-full sm:w-auto px-6 py-3 font-sans"
        >
          Create question bank
        </Button>
        <div className="flex justify-center">{secondary}</div>
        {modals}
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Your question banks</h1>
        <Button
          variant="primary"
          size="md"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={onCreate}
          className="text-sm font-sans"
        >
          New bank
        </Button>
      </div>
      <ResumeExamCard />
      <TodaySuggestionCard />
      <ul className="border-2 border-[#18181B] bg-white shadow-[4px_4px_0px_#18181B] divide-y divide-[#D4D4D8]">
        {banks.map((b) => (
          <li
            key={b.id}
            onContextMenu={(e) => openContextMenu(e, b.id)}
            className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 hover:bg-[#FDF2F8] transition-colors"
          >
            <button
              type="button"
              onClick={() => onOpenBank(b.id)}
              className="flex-1 min-w-0 text-left flex items-center justify-between gap-3 cursor-pointer"
            >
              <span className="font-bold min-w-0 break-words">{b.title}</span>
              <span className="text-xs sm:text-sm text-[#52525B] shrink-0">
                {b.questionCount} questions
              </span>
            </button>
            <ActionMenu
              contextPos={getContextPosFor(b.id)}
              onCloseContext={closeContextMenu}
              items={[
                {
                  id: 'open',
                  label: 'Open Bank',
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onClick: () => onOpenBank(b.id)
                },
                {
                  id: 'export',
                  label: 'Export Bank (.json)',
                  icon: <Download className="w-3.5 h-3.5" />,
                  onClick: () => handleExportBank(b)
                },
                {
                  id: 'delete',
                  label: 'Delete Bank',
                  icon: <Trash2 className="w-3.5 h-3.5" />,
                  variant: 'danger',
                  onClick: () => setDeleteTarget(b)
                }
              ]}
            />
          </li>
        ))}
      </ul>
      {secondary}
      {modals}
    </div>
  );
};
