import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Cloud,
  Download,
  Folder,
  FolderOpen,
  LifeBuoy,
  Plus,
  Trash2,
  Upload
} from 'lucide-react';
import { Logo } from './Logo';
import { db, type QuestionBankRecord } from '../db/database';
import { ActionMenu, Button, ConfirmModal, ModalDialog, Spinner, useContextMenu } from './ui';
import { importBackupFromJsonFile } from '../lib/backup/backupEngine';
import {
  isFileSystemAccessSupported,
  readLatestBackupFromDirectory,
  selectBackupDirectory
} from '../lib/backup/fileSystemSync';
import type { PracticeExamBackupPayload } from '../lib/backup/types';
import {
  parseBankImportJson,
  withFreshBankId,
  type BankImportResult,
  type ParsedBankBundle
} from '../lib/bankImport';

type PendingImport = BankImportResult & { existing: Array<QuestionBankRecord | null> };
import { ResumeExamCard } from './ResumeExamCard';
import { TodaySuggestionCard } from './TodaySuggestionCard';
import { takeFlashNotice, type FlashNotice } from '../lib/flashNotice';
import { downloadBankJson, saveSharedBankBundles, deleteBankCascade } from '../lib/bankFile';
import { isValidRoomCode, normalizeRoomCode } from '../lib/roomCode';
import { scriptAttrs } from '../lib/lang';

// Only opened on request, so their code stays out of the first download on slow data. The
// service worker still precaches both chunks, so they open offline.
const RestoreModal = lazy(() =>
  import('./backup/RestoreModal').then((m) => ({ default: m.RestoreModal }))
);
const StudyRoomPanel = lazy(() =>
  import('./StudyRoomPanel').then((m) => ({ default: m.StudyRoomPanel }))
);

/** Shown inside a dialog while its code downloads (first visit on a slow connection). */
const DialogLoading: React.FC = () => (
  <p role="status" className="p-5 flex items-center gap-2 text-sm text-pencil">
    <Spinner className="w-4 h-4 text-magenta" />
    Loading…
  </p>
);

interface HomeViewProps {
  banks: QuestionBankRecord[];
  onOpenBank: (id: string) => void;
  onCreate: () => void;
  /** Adds the sample bank and opens it. Rejects when it could not be added. */
  onLoadExample: () => Promise<void>;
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
  /** True while an import is being written; a second tap must not write a second copy. */
  const [committing, setCommitting] = useState(false);
  const committingRef = useRef(false);
  const [loadingExample, setLoadingExample] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  /** Existing banks in this browser that the pending import would overwrite. */
  const clashing: QuestionBankRecord[] = pendingImport
    ? pendingImport.existing.filter((e): e is QuestionBankRecord => e !== null)
    : [];
  const { openContextMenu, closeContextMenu, getContextPosFor } = useContextMenu<string>();

  // Disaster Recovery & Restore Modal state
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreSource, setRestoreSource] = useState<'drive' | 'local_folder' | 'file'>('drive');
  const [preloadedPayload, setPreloadedPayload] = useState<PracticeExamBackupPayload | null>(null);
  const [isReadingFolder, setIsReadingFolder] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement>(null);

  const handleRestoreFromDrive = () => {
    setRestoreSource('drive');
    setPreloadedPayload(null);
    setRestoreModalOpen(true);
  };

  const handleRestoreFromLocalFolder = async () => {
    if (!isFileSystemAccessSupported()) {
      setErrorTitle("This browser can't open backup folders");
      setErrorMessage('Use "From Google Drive" or "From a backup file" instead.');
      return;
    }
    setIsReadingFolder(true);
    try {
      const dir = await selectBackupDirectory();
      const payload = await readLatestBackupFromDirectory(dir.handle);
      setPreloadedPayload(payload);
      setRestoreSource('local_folder');
      setRestoreModalOpen(true);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setErrorTitle("Couldn't read the backup folder");
        setErrorMessage(
          err?.message ||
            'No backup file (practice-exam-backup-latest.json) was found in that folder.'
        );
      }
    } finally {
      setIsReadingFolder(false);
    }
  };

  const handleUploadBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await importBackupFromJsonFile(file);
      setPreloadedPayload(payload);
      setRestoreSource('file');
      setRestoreModalOpen(true);
    } catch (err: any) {
      setErrorTitle('This backup file cannot be restored');
      setErrorMessage(err?.message || 'The file could not be read as a Practice Exam backup.');
    } finally {
      e.target.value = '';
    }
  };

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
      // A full app backup ({ meta, data }) dropped on Import used to fail with "Unrecognized
      // question bank file structure". Send it to the restore flow instead.
      let parsedJson: unknown = null;
      try {
        parsedJson = JSON.parse(text);
      } catch {
        parsedJson = null;
      }
      if (
        parsedJson &&
        typeof parsedJson === 'object' &&
        'meta' in parsedJson &&
        'data' in parsedJson
      ) {
        const payload = await importBackupFromJsonFile(file);
        setPreloadedPayload(payload);
        setRestoreSource('file');
        setRestoreModalOpen(true);
        return;
      }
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
      // Question ids are kept on import, so importing the same file twice used to move the
      // first bank's questions into the second. Any question id owned by another bank gets the
      // whole bundle fresh ids instead.
      const bundles = await Promise.all(
        result.bundles.map(async (bundle, i) => {
          if (existing[i]) return bundle;
          const found = await db.questions.bulkGet(bundle.questions.map((q) => q.id));
          return found.some((q) => q && q.bankId !== bundle.bank.id)
            ? withFreshBankId(bundle)
            : bundle;
        })
      );
      setPendingImport({ ...result, bundles, existing });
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
    // A double tap on "Import as copy" used to write two copies (each tap mints fresh ids).
    // The ref also stops a second tap that lands before React re-renders the busy button.
    if (committing || committingRef.current) return;
    committingRef.current = true;
    setCommitting(true);
    try {
      await db.transaction(
        'rw',
        db.questionBanks,
        db.questions,
        db.reviewItems,
        db.flashcards,
        async () => {
          for (const bundle of bundles) {
            await db.questions.where('bankId').equals(bundle.bank.id).delete();
            await db.reviewItems.where('bankId').equals(bundle.bank.id).delete();
            // Replace-on-import swaps the questions out; cards minted from the old ones
            // would quiz deleted content (quality-round-7 #15). Past exam attempts stay.
            await db.flashcards.where('bankId').equals(bundle.bank.id).delete();
            await db.questionBanks.put(bundle.bank);
            await db.questions.bulkPut(bundle.questions);
          }
        }
      );
      setPendingImport(null);
      setCopyPromptOpen(false);
      onRefresh();
    } catch (err: any) {
      setErrorTitle('Import failed');
      setErrorMessage(`Failed to save imported bank: ${err?.message || 'Database error'}`);
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  };

  const handleConfirmImport = () => {
    if (!pendingImport) return;
    void commitImport(pendingImport.bundles);
  };

  /** Imports every bundle, giving clashing banks a new id so the existing bank is left untouched. */
  const handleImportAsCopy = () => {
    if (!pendingImport) return;
    const bundles = pendingImport.bundles.map((b, i) => {
      if (!pendingImport.existing[i]) return b;
      const copy = withFreshBankId(b);
      // Two identical rows on Home were indistinguishable; name the copy as one.
      return { ...copy, bank: { ...copy.bank, title: `${copy.bank.title} (copy)` } };
    });
    void commitImport(bundles);
  };

  const handleExportBank = (bank: QuestionBankRecord) => {
    void db.questions
      .where('bankId')
      .equals(bank.id)
      .toArray()
      .then((questions) => {
        downloadBankJson(bank, questions);
      })
      .catch((err) => {
        setErrorTitle('Export failed');
        setErrorMessage(
          `"${bank.title}" could not be exported: ${err?.message || 'Database error'}. Try again, or reload the page.`
        );
      });
  };

  const handleLoadExample = async () => {
    if (loadingExample) return;
    setLoadingExample(true);
    try {
      await onLoadExample();
    } catch (err) {
      console.warn('[HomeView] example bank failed to load:', err);
      setErrorTitle("The example bank couldn't be added");
      setErrorMessage('Check your internet connection and try again. Your own banks are fine.');
    } finally {
      setLoadingExample(false);
    }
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
      const firstNewBankId = await saveSharedBankBundles(bundles);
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
      await deleteBankCascade(id);
    } catch (err: any) {
      // Keep the dialog open with the reason, so a failed delete is never silent.
      setErrorTitle('Delete failed');
      setErrorMessage(
        `The bank could not be deleted: ${err?.message || 'Database error'}. Try again, or reload the page.`
      );
      return;
    }
    // Study Chat threads and generated artefacts live in their own databases, so the Dexie
    // transaction above cannot reach them. Without this they outlive the bank and are orphaned
    // forever — the student pays to generate a guide that no screen can ever show again.
    // Loaded on demand (chat code is not needed on Home otherwise). Both helpers swallow their
    // own errors; only a failed download lands in the catch, and the bank is already gone then.
    try {
      const [{ deleteThreadsForBank }, { deleteArtifactsForBank }] = await Promise.all([
        import('../lib/chatStore'),
        import('../lib/artifactStore')
      ]);
      await Promise.all([deleteThreadsForBank(id), deleteArtifactsForBank(id)]);
    } catch (err) {
      console.warn('[HomeView] chat/artifact cleanup after bank delete failed:', err);
    }
    setDeleteTarget(null);
    onRefresh();
  };

  // Quiet text actions: ghost buttons in the body font, so the row reads as links next to the
  // one primary action, yet each has a 44 px touch target and a busy state.
  const quietAction = 'min-h-11 px-2 font-sans font-normal text-sm';
  const secondary = (
    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1">
      <Button
        variant="ghost"
        className={quietAction}
        onClick={() => importInputRef.current?.click()}
      >
        Import
      </Button>
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImport}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <Button
        variant="ghost"
        className={quietAction}
        loading={loadingExample}
        loadingText="Adding the example bank…"
        onClick={() => void handleLoadExample()}
      >
        Load an example bank
      </Button>
      <Button variant="ghost" className={quietAction} onClick={() => setJoinOpen(true)}>
        Join a study room
      </Button>
      <Button variant="ghost" className={quietAction} onClick={onOpenProgress}>
        Progress
      </Button>
    </div>
  );

  const closeJoinModal = () => {
    clearRoomQueryParam();
    setJoinOpen(false);
  };

  const closeRestoreModal = () => {
    setRestoreModalOpen(false);
    setPreloadedPayload(null);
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
        <Suspense fallback={<DialogLoading />}>
          <StudyRoomPanel
            titleId="join-room-title"
            shareableBank={null}
            initialJoinCode={initialRoomCode}
            onHost={() => undefined}
            onJoin={(_room, payload) => void handleJoinedRoomPayload(payload)}
            onClose={closeJoinModal}
          />
        </Suspense>
      </ModalDialog>
      <ConfirmModal
        open={Boolean(pendingImport)}
        icon={<Download className="w-3.5 h-3.5" />}
        title={
          clashing.length > 0
            ? 'Replace existing bank?'
            : pendingImport?.bundles.length === 1
              ? `Import "${pendingImport.bundles[0].bank.title}"?`
              : `Import ${pendingImport?.bundles.length ?? 0} question banks?`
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
            // Plain ink for the counts: emerald is reserved for grading and amber for things
            // that need an action, and repaired questions need none.
            <div className="space-y-3 font-sans text-sm text-ink">
              <div className="p-3 bg-booklet border border-hairline space-y-1.5 tabular-nums">
                <div className="flex justify-between gap-3 font-bold">
                  <span>Questions in the file</span>
                  <span>{pendingImport.report.totalQuestions}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>Accepted as they are</span>
                  <span>{pendingImport.report.accepted}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>Repaired automatically</span>
                  <span>{pendingImport.report.repaired}</span>
                </div>
                {pendingImport.report.dropped > 0 && (
                  <div className="flex justify-between gap-3 text-crimson font-bold">
                    <span>Left out (could not be fixed)</span>
                    <span>{pendingImport.report.dropped}</span>
                  </div>
                )}
              </div>
              {/* Itemised reasons (PRODUCT.md promises an itemised import report; only the
                  counts were shown unless nothing at all could be imported). */}
              {pendingImport.report.errors.length > 0 && (
                <details className="border border-hairline bg-sheet">
                  <summary className="min-h-11 sm:min-h-8 px-3 py-2 cursor-pointer font-bold text-ink">
                    Why {pendingImport.report.errors.length} item
                    {pendingImport.report.errors.length === 1 ? ' was' : 's were'} changed or
                    dropped
                  </summary>
                  <ul className="px-3 pb-3 space-y-1 text-pencil list-disc list-inside">
                    {pendingImport.report.errors.slice(0, 10).map((reason, idx) => (
                      <li key={idx} {...scriptAttrs(reason)} className="break-words">
                        {reason}
                      </li>
                    ))}
                    {pendingImport.report.errors.length > 10 && (
                      <li>…and {pendingImport.report.errors.length - 10} more</li>
                    )}
                  </ul>
                </details>
              )}
              {pendingImport.bundles.length > 0 && (
                <div className="space-y-1">
                  <span className="font-bold text-ink block">Banks to import</span>
                  <ul className="list-disc pl-5 space-y-1 text-pencil">
                    {pendingImport.bundles.map((b, idx) => (
                      // Wraps instead of truncating: Myanmar titles lost their ends and their
                      // stacked marks were clipped.
                      <li key={idx} className="min-w-0 break-words">
                        <span className="font-mono-code text-xs">{b.bank.code}</span>{' '}
                        <span {...scriptAttrs(b.bank.title)}>{b.bank.title}</span> ·{' '}
                        {b.questions.length} questions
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
        loading={committing}
        onConfirm={handleConfirmImport}
        onCancel={() => {
          if (committing) return;
          if (clashing.length > 0) setCopyPromptOpen(true);
          else setPendingImport(null);
        }}
        // Escape, ✕ and a backdrop tap just close. They used to run Cancel, which here opens
        // the second "Import as a separate copy?" question.
        onDismiss={() => {
          if (!committing) setPendingImport(null);
        }}
      />
      <ConfirmModal
        open={copyPromptOpen && Boolean(pendingImport)}
        title="Import as a separate copy?"
        description="Your existing bank stays untouched."
        confirmLabel="Import as copy"
        cancelLabel="Cancel import"
        loading={committing}
        onConfirm={handleImportAsCopy}
        onCancel={() => {
          if (committing) return;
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
      {restoreModalOpen && (
        <Suspense
          fallback={
            <ModalDialog
              open
              onClose={closeRestoreModal}
              title="Restore a backup"
              bodyClassName="p-0"
            >
              <DialogLoading />
            </ModalDialog>
          }
        >
          <RestoreModal
            open={restoreModalOpen}
            onClose={closeRestoreModal}
            source={restoreSource}
            preloadedPayload={preloadedPayload}
            onSuccess={() => {
              onRefresh();
            }}
          />
        </Suspense>
      )}
      <input
        type="file"
        ref={backupFileInputRef}
        accept=".json"
        onChange={handleUploadBackupFile}
        className="hidden"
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

        {/* Backup restore, one tap away but quiet. It used to be an amber banner above
            everything with its own magenta button, shown to every first-time visitor and
            competing with "Create question bank" (DESIGN.md: the empty Home is plain with one
            primary action; amber never marks informational states). */}
        <details className="group text-left border border-hairline bg-sheet">
          <summary className="min-h-11 px-4 py-2.5 flex items-center gap-2 text-sm text-pencil hover:text-ink cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
            <LifeBuoy className="w-4 h-4 shrink-0" aria-hidden />
            <span className="flex-1">Lost your banks after clearing browser data?</span>
            <ChevronDown
              className="w-4 h-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <div className="px-4 pb-4 space-y-3">
            <p className="text-sm text-pencil leading-relaxed">
              Clearing browser data or using private browsing erases the banks stored in this
              browser. If you set up a backup folder, Google Drive sync or saved a backup file,
              restore your banks, past papers and flashcards from it:
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Cloud className="w-3.5 h-3.5" />}
                onClick={handleRestoreFromDrive}
              >
                From Google Drive
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={isReadingFolder}
                loadingText="Scanning folder…"
                leftIcon={<Folder className="w-3.5 h-3.5" />}
                onClick={handleRestoreFromLocalFolder}
              >
                From a backup folder
              </Button>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Upload className="w-3.5 h-3.5" />}
                onClick={() => backupFileInputRef.current?.click()}
              >
                From a backup file
              </Button>
            </div>
          </div>
        </details>
        {modals}
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Your question banks</h1>
        {/* Secondary once banks exist: the magenta action on this page belongs to the paper in
            progress or the suggested next step (one primary action per page). */}
        <Button
          variant="secondary"
          size="md"
          leftIcon={<Plus className="w-4 h-4" />}
          onClick={onCreate}
          className="min-h-11 sm:min-h-0 text-sm font-sans"
        >
          Create question bank
        </Button>
      </div>
      {notice && (
        <div
          role="status"
          className={`p-3 border text-sm leading-relaxed flex items-start justify-between gap-3 ${
            notice.tone === 'ok'
              ? 'bg-sheet border-ink text-ink'
              : 'bg-crimson-tint border-crimson text-crimson-deep'
          }`}
        >
          <span {...scriptAttrs(notice.text)} className="min-w-0 break-words">
            {notice.text}
          </span>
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
              <span {...scriptAttrs(b.title)} className="font-bold min-w-0 break-words">
                {b.title}
              </span>
              <span className="text-xs sm:text-sm text-muted shrink-0 tabular-nums">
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
      {/* Below the list, not above it: the card arrives a moment after the list (it reads
          the student's attempts), and above the list it pushed every row down mid-tap. */}
      <TodaySuggestionCard />
      {secondary}
      {modals}
    </div>
  );
};
