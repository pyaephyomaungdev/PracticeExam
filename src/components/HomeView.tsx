import React, { useEffect, useRef, useState } from 'react';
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
import {
  parseBankImportJson,
  withFreshBankId,
  type BankImportResult,
  type ParsedBankBundle
} from '../lib/bankImport';

type PendingImport = BankImportResult & { existing: Array<QuestionBankRecord | null> };
import { StudyRoomPanel } from './StudyRoomPanel';
import { ResumeExamCard } from './ResumeExamCard';
import { TodaySuggestionCard } from './TodaySuggestionCard';
import { deleteThreadsForBank } from '../lib/chatStore';
import { takeFlashNotice, type FlashNotice } from '../lib/flashNotice';
import { deleteArtifactsForBank } from '../lib/artifactStore';
import { downloadBankJson } from '../lib/bankFile';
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
  const [errorTitle, setErrorTitle] = useState('Import failed');
  /** Notice left by the previous screen (e.g. a bank joined from a study room). Shown once. */
  const [notice, setNotice] = useState<FlashNotice | null>(null);
  useEffect(() => {
    setNotice(takeFlashNotice());
  }, []);
  const [joinOpen, setJoinOpen] = useState(false);
  const [initialRoomCode, setInitialRoomCode] = useState<string | undefined>(undefined);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  /** Asked after the student declines to replace an existing bank. */
  const [copyPromptOpen, setCopyPromptOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  /** Existing banks in this browser that the pending import would overwrite. */
  const clashing: QuestionBankRecord[] = pendingImport
    ? pendingImport.existing.filter((e): e is QuestionBankRecord => e !== null)
    : [];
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
    setErrorTitle('Import failed');
    try {
      const text = await file.text();
      const result = parseBankImportJson(text);
      if (result.bundles.length === 0) {
        setErrorMessage(result.report.errors.join('\n') || 'Could not import this file.');
        return;
      }
      // Look up banks that share an id with the file, so the student is asked before anything is
      // overwritten rather than discovering it afterwards.
      const existing = await Promise.all(
        result.bundles.map((b) => db.questionBanks.get(b.bank.id).then((e) => e ?? null))
      );
      setPendingImport({ ...result, existing });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not read or parse this file.');
    } finally {
      e.target.value = '';
    }
  };

  /**
   * Writes bundles. For a bank whose id already exists this replaces its questions and resets its
   * review schedule (the questions it refers to are being swapped out). Past exam attempts stay.
   */
  const commitImport = async (bundles: ParsedBankBundle[]) => {
    try {
      await db.transaction('rw', db.questionBanks, db.questions, db.reviewItems, async () => {
        for (const bundle of bundles) {
          await db.questions.where('bankId').equals(bundle.bank.id).delete();
          await db.reviewItems.where('bankId').equals(bundle.bank.id).delete();
          await db.questionBanks.put(bundle.bank);
          await db.questions.bulkPut(bundle.questions);
        }
      });
      setPendingImport(null);
      setCopyPromptOpen(false);
      onRefresh();
    } catch (err: any) {
      setErrorMessage(`Failed to save imported bank: ${err?.message || 'Database error'}`);
    }
  };

  const handleConfirmImport = () => {
    if (!pendingImport) return;
    void commitImport(pendingImport.bundles);
  };

  /** Imports every bundle, giving clashing banks a new id so the existing bank is left untouched. */
  const handleImportAsCopy = () => {
    if (!pendingImport) return;
    const bundles = pendingImport.bundles.map((b, i) =>
      pendingImport.existing[i] ? withFreshBankId(b) : b
    );
    void commitImport(bundles);
  };

  const handleExportBank = (bank: QuestionBankRecord) => {
    void db.questions.where('bankId').equals(bank.id).toArray().then((questions) => {
      downloadBankJson(bank, questions);
    });
  };

  /** Saves a bank received from a study room into this device's library. */
  const handleJoinedRoomPayload = async (payload: string) => {
    const { bundles, report } = parseBankImportJson(payload);
    if (bundles.length === 0) {
      setErrorTitle('Join failed');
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
      setErrorTitle('Join failed');
      setErrorMessage(`Failed to save the shared bank: ${err?.message || 'Database error'}`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    try {
      await db.transaction('rw', db.reviewItems, db.questionBanks, db.questions, db.examSessions, async () => {
        await db.questionBanks.delete(id);
        await db.questions.where('bankId').equals(id).delete();
        await db.reviewItems.where('bankId').equals(id).delete();
        await db.examSessions.where('bankId').equals(id).delete();
      });
      // Study Chat threads and generated artefacts live in their own databases, so the Dexie
      // transaction above cannot reach them. Without this they outlive the bank and are orphaned
      // forever — the student pays to generate a guide that no screen can ever show again.
      await Promise.all([deleteThreadsForBank(id), deleteArtifactsForBank(id)]);
    } catch (err: any) {
      // Keep the dialog open with the reason, so a failed delete is never silent.
      setErrorTitle('Delete failed');
      setErrorMessage(`The bank could not be deleted: ${err?.message || 'Database error'}. Try again, or reload the page.`);
      return;
    }
    setDeleteTarget(null);
    onRefresh();
  };

  const secondary = (
    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-5 gap-y-2 text-sm">
      <button
        type="button"
        onClick={() => importInputRef.current?.click()}
        className="min-h-11 inline-flex items-center text-muted hover:text-ink cursor-pointer transition-colors"
      >
        Import
      </button>
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImport}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <button
        type="button"
        onClick={onLoadExample}
        className="min-h-11 inline-flex items-center text-muted hover:text-ink cursor-pointer transition-colors"
      >
        Example bank
      </button>
      <button
        type="button"
        onClick={() => setJoinOpen(true)}
        className="min-h-11 inline-flex items-center text-muted hover:text-ink cursor-pointer transition-colors"
      >
        Join a study room
      </button>
      <button
        type="button"
        onClick={onOpenProgress}
        className="min-h-11 inline-flex items-center text-muted hover:text-ink cursor-pointer transition-colors"
      >
        Progress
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
          clashing.length > 0
            ? 'Replace existing bank?'
            : pendingImport?.bundles.length === 1
              ? `Import "${pendingImport.bundles[0].bank.title}"?`
              : `Import ${pendingImport?.bundles.length ?? 0} Question Banks?`
        }
        description={
          clashing.length > 0
            ? `${clashing.map((c) => `[${c.code}] ${c.title}`).join(', ')} already exist${clashing.length === 1 ? 's' : ''} in this browser. Replacing will swap ${clashing.length === 1 ? 'its' : 'their'} questions for the ones in this file and reset the review schedule for ${clashing.length === 1 ? 'it' : 'them'}. Past exam attempts are kept.`
            : pendingImport
              ? `This file contains ${pendingImport.bundles.length} bank(s) with ${pendingImport.report.totalQuestions} questions.`
              : ''
        }
        details={
          pendingImport ? (
            <div className="space-y-3 font-mono-code text-xs">
              <div className="p-3 bg-booklet border border-hairline space-y-1.5">
                <div className="flex justify-between font-bold text-ink">
                  <span>Total Questions:</span>
                  <span>{pendingImport.report.totalQuestions}</span>
                </div>
                <div className="flex justify-between text-emerald">
                  <span>Accepted (Clean):</span>
                  <span>{pendingImport.report.accepted}</span>
                </div>
                <div className="flex justify-between text-amber">
                  <span>Repaired / Standardized:</span>
                  <span>{pendingImport.report.repaired}</span>
                </div>
                {pendingImport.report.dropped > 0 && (
                  <div className="flex justify-between text-crimson font-bold">
                    <span>Dropped (Unfixable):</span>
                    <span>{pendingImport.report.dropped}</span>
                  </div>
                )}
              </div>
              {pendingImport.bundles.length > 0 && (
                <div className="space-y-1">
                  <span className="font-bold text-ink block">Banks to import:</span>
                  <ul className="list-disc list-inside space-y-0.5 text-muted">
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
        confirmLabel={clashing.length > 0 ? 'Replace existing bank' : 'Import'}
        cancelLabel={clashing.length > 0 ? 'Keep existing, import a copy' : 'Cancel'}
        variant={clashing.length > 0 ? 'danger' : 'primary'}
        onConfirm={handleConfirmImport}
        onCancel={() => {
          if (clashing.length > 0) setCopyPromptOpen(true);
          else setPendingImport(null);
        }}
      />
      <ConfirmModal
        open={copyPromptOpen && Boolean(pendingImport)}
        title="Import as a separate copy?"
        description="Your existing bank stays untouched."
        confirmLabel="Import as copy"
        cancelLabel="Cancel import"
        onConfirm={handleImportAsCopy}
        onCancel={() => {
          setCopyPromptOpen(false);
          setPendingImport(null);
        }}
      />
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete question bank?"
        description={`"${deleteTarget?.title ?? ''}" and all of its questions and exam history will be permanently deleted.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmModal
        open={Boolean(errorMessage)}
        title={errorTitle}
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
      {notice && (
        <div
          role="status"
          className={`p-3 border text-sm leading-relaxed flex items-start justify-between gap-3 ${
            notice.tone === 'ok'
              ? 'bg-emerald-tint border-emerald text-emerald'
              : 'bg-crimson-tint border-crimson text-crimson-deep'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="min-h-11 min-w-11 -my-2 -mr-2 inline-flex items-center justify-center font-bold cursor-pointer"
          >
            ×
          </button>
        </div>
      )}
      <ResumeExamCard />
      <TodaySuggestionCard />
      <ul className="border-2 border-ink bg-sheet shadow-lift divide-y divide-hairline">
        {banks.map((b) => (
          <li
            key={b.id}
            onContextMenu={(e) => openContextMenu(e, b.id)}
            className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 hover:bg-magenta-tint transition-colors"
          >
            <button
              type="button"
              onClick={() => onOpenBank(b.id)}
              className="flex-1 min-w-0 text-left flex items-center justify-between gap-3 cursor-pointer"
            >
              <span className="font-bold min-w-0 break-words">{b.title}</span>
              <span className="text-xs sm:text-sm text-muted shrink-0">
                {b.questionCount} questions
              </span>
            </button>
            <ActionMenu
              triggerLabel={`Actions for ${b.title}`}
              contextPos={getContextPosFor(b.id)}
              onCloseContext={closeContextMenu}
              items={[
                {
                  id: 'open',
                  label: 'Open',
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onClick: () => onOpenBank(b.id)
                },
                {
                  id: 'export',
                  label: 'Export JSON',
                  icon: <Download className="w-3.5 h-3.5" />,
                  onClick: () => handleExportBank(b)
                },
                {
                  id: 'delete',
                  label: 'Delete',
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
