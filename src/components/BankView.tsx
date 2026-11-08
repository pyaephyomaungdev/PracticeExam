import React, { lazy, Suspense, useCallback, useEffect, useState, useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Flag,
  GraduationCap,
  History,
  Layers,
  MessageCircle,
  PlusCircle,
  Printer,
  ShieldAlert,
  Trash2,
  Users,
  Wand2,
  Wrench
} from 'lucide-react';
import {
  db,
  type ExamBlueprint,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord,
  type StudentFamiliarity
} from '../db/database';
import { ActionMenu, Button, ConfirmModal, EmptyState, ModalDialog, Spinner } from './ui';
import { TUTOR_NAME } from '../lib/tutorIdentity';
import { reviewItemId } from '../lib/reviewQueue';
import { ResumeExamCard } from './ResumeExamCard';
import { BankProgressPanel } from './BankProgressPanel';
import { getActiveHostedRoomForBank } from '../lib/roomCode';
import { parseBankImportJson } from '../lib/bankImport';
import { NeoSwitch } from './ui/NeoSwitch';
import { setFlashNotice } from '../lib/flashNotice';
import { downloadBankJson, saveSharedBankBundles, deleteBankCascade } from '../lib/bankFile';
import { selectQuestionsForExam } from '../lib/parametricEngine';
import { clampBlueprintToBank, deriveBlueprint, withTotalMarks } from '../lib/examBlueprints';
import { ScrollArea } from '@/components/ui/scroll-area';
import { normalizeQuestionRecord, validateQuestionRecord } from '../lib/questionQuality';
import { enumLabel } from '../lib/labels';
import { formatMarks, sessionScoreParts } from '../lib/examScoring';
import { scriptAttrs } from '../lib/lang';
import { cn } from '../lib/utils';

// Loaded when first needed, so the bank page's first download stays small on slow data. The
// service worker precaches these chunks too, so every one of them still works offline. The
// exporters (Anki, QTI, GIFT, the printed paper) are imported inside their handlers below.
const QuestionEditorModal = lazy(() =>
  import('./QuestionEditorModal').then((m) => ({ default: m.QuestionEditorModal }))
);
const ForgeStudioPanel = lazy(() =>
  import('./ForgeStudioPanel').then((m) => ({ default: m.ForgeStudioPanel }))
);
const StudyRoomPanel = lazy(() =>
  import('./StudyRoomPanel').then((m) => ({ default: m.StudyRoomPanel }))
);
/** The collapsed formula sheet. Renders nothing while it loads, or when there are no formulas. */
const FormulaSheet = lazy(() =>
  import('../tools/formulaCheatSheet').then((m) => ({
    default: ({ bank, questions }: { bank: QuestionBankRecord; questions: QuestionRecord[] }) => (
      <m.FormulaCheatSheetPanel formulas={m.synthesizeFormulaSheet(bank, questions)} />
    )
  }))
);

/** Shown in place of a panel or dialog body while its code downloads. */
const PanelLoading: React.FC<{ label: string }> = ({ label }) => (
  <p role="status" className="p-5 flex items-center gap-2 text-sm text-pencil">
    <Spinner className="w-4 h-4 text-magenta" />
    {label}
  </p>
);

/** Exam date <-> `<input type="date">` value, in local time. */
function toISODateInput(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// One label and one field style for every form on this page (same as the question editor):
// sentence-case labels 8 px above the field, and 16 px text on phones so iOS does not zoom.
const fieldLabel = 'block mb-2 text-sm font-bold text-ink';
const field =
  'w-full px-3.5 py-2.5 bg-white border border-ink text-base sm:text-sm text-ink transition-colors';

/** Questions listed per step: a bank of several hundred rendered every row (and 3 buttons each). */
const QUESTION_PAGE_SIZE = 50;

type ExportFormat = 'json' | 'anki' | 'qti' | 'gift' | 'print';

/** Every export, in one dialog, each with the one line a student needs to choose. */
const EXPORT_FORMATS: Array<{
  id: ExportFormat;
  label: string;
  description: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'json',
    label: 'Practice Exam file (.json)',
    description: 'Share with classmates or keep as a backup. Opens in Practice Exam.',
    icon: <Download className="w-4 h-4" />
  },
  {
    id: 'anki',
    label: 'Anki flashcards (.tsv)',
    description: 'Import into the Anki flashcard app.',
    icon: <Layers className="w-4 h-4" />
  },
  {
    id: 'qti',
    label: 'QTI quiz package (.zip)',
    description: 'Import into Canvas, Moodle or Blackboard quizzes.',
    icon: <Download className="w-4 h-4" />
  },
  {
    id: 'gift',
    label: 'Moodle GIFT file (.txt)',
    description: 'Import into a Moodle question bank.',
    icon: <FileText className="w-4 h-4" />
  },
  {
    id: 'print',
    label: 'Print mock paper',
    description: 'Print a paper with an answer sheet, or save it as a PDF.',
    icon: <Printer className="w-4 h-4" />
  }
];

interface BankViewProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onTakeExam: () => void;
  /** Opens the study workspace (flashcards, study guide, important notes). */
  onStudy: () => void;
  onExpandBank: () => void;
  onReview: (s: ExamSessionRecord) => void;
  /** Opens the spaced-repetition review drill launcher for this bank. */
  onDrillReview: () => void;
  /** Opens exam setup pre-scoped to one topic. */
  onDrillTopic: (topic: string) => void;
  onDeleted: () => void;
  /** Opens the full-page Tutor Q chat for this bank. */
  onOpenTutor?: () => void;
}

export const BankView: React.FC<BankViewProps> = ({
  bank,
  onBack,
  onTakeExam,
  onStudy,
  onExpandBank,
  onReview,
  onDrillReview,
  onDrillTopic,
  onDeleted,
  onOpenTutor
}) => {
  const [currentBank, setCurrentBank] = useState<QuestionBankRecord>(bank);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  /** False until the first read: until then the header shows the bank's stored count, not 0. */
  const [questionsLoaded, setQuestionsLoaded] = useState(false);
  /** Completed papers, newest first; undefined until loaded (so "No attempts yet" never flashes). */
  const [sessions, setSessions] = useState<ExamSessionRecord[] | undefined>(undefined);
  /** A paper from this bank is waiting on the Resume card, which then owns the magenta action. */
  const [paperInProgress, setPaperInProgress] = useState(false);
  const [showQuestions, setShowQuestions] = useState(false);
  const [visibleQuestionCount, setVisibleQuestionCount] = useState(QUESTION_PAGE_SIZE);
  const [exportOpen, setExportOpen] = useState(false);
  const [discardEditOpen, setDiscardEditOpen] = useState(false);
  const [showAllAttempts, setShowAllAttempts] = useState(false);
  const [showForge, setShowForge] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const [roomNotice, setRoomNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Separate Edit Bank Details state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editCode, setEditCode] = useState(bank.code);
  const [editTitle, setEditTitle] = useState(bank.title);
  const [editSubject, setEditSubject] = useState(bank.subject || '');
  const [editDescription, setEditDescription] = useState(bank.description || '');
  const [editFamiliarity, setEditFamiliarity] = useState<StudentFamiliarity | undefined>(
    bank.studentFamiliarity
  );
  const [editHobby, setEditHobby] = useState(bank.studentHobby || '');
  const [editExamDate, setEditExamDate] = useState(() => toISODateInput(bank.examDate));
  const [editError, setEditError] = useState<string | null>(null);

  // Question editor modal: a QuestionRecord to edit, 'new' to author one, null when closed.
  const [editorTarget, setEditorTarget] = useState<QuestionRecord | 'new' | null>(null);

  // Question Delete Modal State
  const [deletingQuestion, setDeletingQuestion] = useState<QuestionRecord | null>(null);

  // Auto-Fix Feedback Toast
  const [autoFixMessage, setAutoFixMessage] = useState<string | null>(null);

  const healthStats = useMemo(() => {
    let unhealthy = 0;
    let reported = 0;
    const map = new Map<string, { valid: boolean; healthy: boolean; issues: string[] }>();
    for (const q of questions) {
      const v = validateQuestionRecord(q);
      map.set(q.id, v);
      if (!v.healthy || v.issues.length > 0) unhealthy++;
      if (q.reported) reported++;
    }
    return { unhealthy, reported, map };
  }, [questions]);

  /** Persists a question saved by the editor modal and keeps the bank's count honest. */
  const handleQuestionSaved = async (saved: QuestionRecord, isNew: boolean) => {
    setQuestions((prev) =>
      isNew ? [...prev, saved] : prev.map((q) => (q.id === saved.id ? saved : q))
    );
    if (isNew) {
      // Field patch (not a whole-record put): a concurrent tutor/forge cost increment
      // on the same bank record must survive this write.
      const nextCount = questions.length + 1;
      await db.questionBanks.update(currentBank.id, {
        questionCount: nextCount,
        updatedAt: Date.now()
      });
      setCurrentBank({ ...currentBank, questionCount: nextCount, updatedAt: Date.now() });
    }
  };

  const handleToggleReportQuestion = async (q: QuestionRecord) => {
    const nextReported = !q.reported;
    await db.questions.update(q.id, { reported: nextReported });
    setQuestions((prev) =>
      prev.map((item) => (item.id === q.id ? { ...item, reported: nextReported } : item))
    );
  };

  const handleConfirmDeleteQuestion = async () => {
    if (!deletingQuestion) return;
    await db.transaction('rw', db.questions, db.reviewItems, async () => {
      await db.questions.delete(deletingQuestion.id);
      // The SM-2 row (bankId:questionId) must not outlive its question — drills masked the
      // orphan via the byId lookup, so the row lingered invisibly (quality-round-7 #15).
      await db.reviewItems.delete(reviewItemId(currentBank.id, deletingQuestion.id));
    });
    const nextCount = Math.max(0, questions.length - 1);
    await db.questionBanks.update(currentBank.id, {
      questionCount: nextCount,
      updatedAt: Date.now()
    });
    setCurrentBank({ ...currentBank, questionCount: nextCount, updatedAt: Date.now() });
    setQuestions((prev) => prev.filter((q) => q.id !== deletingQuestion.id));
    setDeletingQuestion(null);
  };

  /**
   * Normalizes hand-written questions to the schema. Parametric questions are generated by the
   * compiler from a spec, and rewriting them here would break their number mutations, so they are
   * left alone.
   */
  // Only hand-written questions that actually have warnings. The button used to show when
  // every warning sat on a parametric question it skips, rewrote healthy questions too, and
  // reported "N standardized" while the warning count stayed the same.
  const fixableQuestions = questions.filter((q) => {
    if (q.type === 'parametric') return false;
    const v = healthStats.map.get(q.id);
    return Boolean(v && (!v.healthy || v.issues.length > 0));
  });
  const fixableCount = fixableQuestions.length;
  const handleAutoFixAll = async () => {
    setFixConfirmOpen(false);
    const repaired = fixableQuestions.map((q) => normalizeQuestionRecord(q, currentBank.id));
    await db.questions.bulkPut(repaired);
    const byId = new Map(repaired.map((q) => [q.id, q]));
    setQuestions((prev) => prev.map((q) => byId.get(q.id) ?? q));
    const stillFlagged = repaired.filter((q) => {
      const v = validateQuestionRecord(q);
      return !v.healthy || v.issues.length > 0;
    }).length;
    const fixed = repaired.length - stillFlagged;
    setAutoFixMessage(
      stillFlagged > 0
        ? `${fixed} fixed · ${stillFlagged} still need a manual edit (open them from the list).`
        : `${fixed} question${fixed === 1 ? '' : 's'} fixed.`
    );
    setTimeout(() => setAutoFixMessage(null), 6000);
  };

  useEffect(() => {
    setCurrentBank(bank);
    setEditCode(bank.code);
    setEditTitle(bank.title);
    setEditSubject(bank.subject || '');
    setEditDescription(bank.description || '');
    setEditExamDate(toISODateInput(bank.examDate));
    setEditFamiliarity(bank.studentFamiliarity);
    setEditHobby(bank.studentHobby || '');
    setEditError(null);
  }, [bank]);

  const loadSessions = useCallback(async () => {
    try {
      const all = await db.examSessions.where('bankId').equals(currentBank.id).toArray();
      setPaperInProgress(all.some((s) => s.status === 'in_progress'));
      setSessions(
        all
          .filter((s) => s.status === 'completed')
          .sort((a, b) => (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt))
      );
    } catch {
      // Show the page without history rather than a loader that never ends.
      setSessions([]);
    }
  }, [currentBank.id]);

  useEffect(() => {
    setQuestionsLoaded(false);
    db.questions
      .where('bankId')
      .equals(currentBank.id)
      .toArray()
      .then(setQuestions)
      .catch(() => {
        setQuestions([]);
        setRoomNotice({
          tone: 'error',
          text: 'The questions in this bank could not be loaded. Reload the page to try again.'
        });
      })
      .finally(() => setQuestionsLoaded(true));
    void loadSessions();
  }, [currentBank.id, loadSessions]);

  const openEditModal = () => {
    setEditCode(currentBank.code);
    setEditTitle(currentBank.title);
    setEditSubject(currentBank.subject || '');
    setEditDescription(currentBank.description || '');
    setEditExamDate(toISODateInput(currentBank.examDate));
    // Reset these two as well, or a cancelled level/hobby edit came back on reopen and was
    // written by the next Save.
    setEditFamiliarity(currentBank.studentFamiliarity);
    setEditHobby(currentBank.studentHobby || '');
    setEditError(null);
    setShowEditModal(true);
  };

  /** True while the edit dialog holds changes that Save has not written yet. */
  const editDirty =
    showEditModal &&
    (editCode !== currentBank.code ||
      editTitle !== currentBank.title ||
      editSubject !== (currentBank.subject || '') ||
      editDescription !== (currentBank.description || '') ||
      editFamiliarity !== currentBank.studentFamiliarity ||
      editHobby !== (currentBank.studentHobby || '') ||
      editExamDate !== toISODateInput(currentBank.examDate));

  /** Escape, ✕, a backdrop tap and Cancel all come here, so a stray tap never loses typing. */
  const requestCloseEdit = () => {
    if (editDirty) setDiscardEditOpen(true);
    else setShowEditModal(false);
  };

  const handleSaveBankDetails = async () => {
    if (!editCode.trim()) {
      setEditError('Course code is required.');
      return;
    }
    if (!editTitle.trim()) {
      setEditError('Bank title is required.');
      return;
    }
    const trimmedTitle = editTitle.trim();
    const trimmedCode = editCode.trim().toUpperCase();
    const updated: QuestionBankRecord = {
      ...currentBank,
      code: trimmedCode,
      title: trimmedTitle,
      subject: editSubject.trim(),
      description: editDescription.trim(),
      studentFamiliarity: editFamiliarity,
      studentHobby: editHobby.trim() || undefined,
      examDate: editExamDate ? new Date(`${editExamDate}T00:00:00`).getTime() : undefined,
      updatedAt: Date.now()
    };
    // Field patch: metadata edits must never revert a concurrent actualCostUsd write.
    await db.questionBanks.update(currentBank.id, {
      code: updated.code,
      title: updated.title,
      subject: updated.subject,
      description: updated.description,
      studentFamiliarity: updated.studentFamiliarity,
      studentHobby: updated.studentHobby,
      examDate: updated.examDate,
      updatedAt: updated.updatedAt
    });
    setCurrentBank({ ...currentBank, ...updated });
    setShowEditModal(false);
  };

  /** Runs one export from the Export dialog. The exporters load on first use. */
  const runExport = async (format: ExportFormat) => {
    setExportOpen(false);
    if (format === 'print') {
      setPrintDialogOpen(true);
      return;
    }
    const reportSkipped = (result: {
      exported: number;
      skipped: Array<{ serialCode: string; reason: string }>;
    }) => {
      if (result.skipped.length === 0) return;
      setRoomNotice({
        tone: 'error',
        text:
          `Exported ${result.exported} questions. Skipped ${result.skipped.length}: ` +
          result.skipped.map((s) => `${s.serialCode} (${s.reason})`).join('; ')
      });
    };
    try {
      if (format === 'json') {
        downloadBankJson(currentBank, questions);
      } else if (format === 'anki') {
        const { exportBankToAnki } = await import('../tools/ankiExporter');
        exportBankToAnki(currentBank, questions);
      } else if (format === 'qti') {
        const { exportBankToQti } = await import('../tools/qtiExporter');
        reportSkipped(await exportBankToQti(currentBank, questions));
      } else {
        const { exportBankToGift } = await import('../tools/giftExporter');
        reportSkipped(exportBankToGift(currentBank, questions));
      }
    } catch {
      // A chunk that cannot download (offline before the app finished saving itself, or a
      // stale tab after an update) must fail with a visible notice, not silently.
      setRoomNotice({
        tone: 'error',
        text: 'The export could not be created. Check your connection, then try again.'
      });
    }
  };

  /** Print options: answers are left out of a student copy unless the teacher ticks this. */
  const [printDialogOpen, setPrintDialogOpen] = useState(false);
  const [includeAnswers, setIncludeAnswers] = useState(false);
  const [includeOmr, setIncludeOmr] = useState(true);
  const [includeMetadata, setIncludeMetadata] = useState(false);
  const [printColumns, setPrintColumns] = useState<1 | 2>(1);
  const [printSource, setPrintSource] = useState<'bank' | 'sitting'>('bank');
  const [printSectionCap, setPrintSectionCap] = useState('');
  const [fixConfirmOpen, setFixConfirmOpen] = useState(false);

  const lastSitting = useMemo(() => {
    return [...(sessions ?? [])]
      .filter((s) => s.status === 'completed' && s.items.length > 0)
      .sort((a, b) => (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt))[0];
  }, [sessions]);

  const sittingTimeLimitMin = (sitting: ExamSessionRecord | undefined): number | undefined => {
    if (!sitting || sitting.mode !== 'timed' || !(sitting.timeLimitSec > 0)) return undefined;
    return Math.max(1, Math.round(sitting.timeLimitSec / 60));
  };

  const printBlueprintForBank = (cap?: number): ExamBlueprint => {
    const derived = clampBlueprintToBank(deriveBlueprint(questions), questions);
    if (!cap || cap <= 0) return derived;
    return withTotalMarks({
      ...derived,
      sections: derived.sections
        .map((section) => ({
          ...section,
          questionCount: Math.min(section.questionCount, cap)
        }))
        .filter((section) => section.questionCount > 0)
    });
  };

  /** Prints a sectioned booklet (whole bank or last sitting) via the browser print dialog. */
  const handlePrintMockPaper = async () => {
    const cap = Number(printSectionCap);
    const sitting = printSource === 'sitting' ? lastSitting : undefined;
    const blueprint = sitting
      ? sitting.blueprint
      : printBlueprintForBank(Number.isFinite(cap) && cap > 0 ? cap : undefined);
    const items = sitting
      ? sitting.items
      : selectQuestionsForExam(questions, questions.length, 'random', undefined, { blueprint });
    if (items.length === 0) {
      setRoomNotice({
        tone: 'error',
        text: 'This bank has no healthy questions to print yet.'
      });
      return;
    }
    let printed = false;
    try {
      const { openMockPaperPrint } = await import('../lib/paperExport');
      printed = await openMockPaperPrint(currentBank, items, {
        includeMarkingScheme: includeAnswers,
        includeOmr,
        includeMetadata,
        columns: printColumns,
        timeLimitMin: sittingTimeLimitMin(sitting ?? lastSitting),
        blueprint
      });
    } catch {
      // The print code and the lazy katex chunk can fail offline / after a redeploy (stale
      // chunk 404) — the print must fail with a visible notice, never an unhandled rejection.
      printed = false;
    }
    if (!printed) {
      setRoomNotice({
        tone: 'error',
        text: 'Allow pop-ups for this site to save the paper as PDF.'
      });
    }
  };

  /** Saves a bank shared through a study room into this device's own library. */
  const handleJoinedRoom = async (payload: string) => {
    const { bundles, report } = parseBankImportJson(payload);
    if (bundles.length === 0) {
      setRoomNotice({
        tone: 'error',
        text: report.errors[0] || 'That shared bank could not be read.'
      });
      return;
    }

    // Always mint fresh ids: the host keeps their copy, and a rejoin must not overwrite it.
    try {
      await saveSharedBankBundles(bundles);
    } catch {
      // A failed write (storage full, private mode) used to be a silent unhandled rejection.
      setShowRoom(false);
      setRoomNotice({
        tone: 'error',
        text: 'Could not save the shared bank in this browser. Free some storage and try again.'
      });
      return;
    }

    setShowRoom(false);
    // Set before leaving: this screen unmounts on navigation, so Home shows the notice instead.
    setFlashNotice({
      tone: 'ok',
      text: `Saved "${
        bundles[0].bank.title
      }" (${bundles.reduce((n, b) => n + b.questions.length, 0)} questions) into your library.`
    });
    onBack();
  };

  const confirmRemove = async () => {
    try {
      await deleteBankCascade(currentBank.id);
    } catch {
      // Without this the dialog stayed open with no message (unhandled rejection).
      setShowDeleteConfirm(false);
      setRoomNotice({
        tone: 'error',
        text: 'Could not delete this bank. Reload the page and try again.'
      });
      return;
    }
    // Chat threads and generated artefacts are in separate databases — see HomeView. Their
    // code loads on demand; the bank is already deleted, so a failure here is only logged.
    await Promise.all([import('../lib/chatStore'), import('../lib/artifactStore')])
      .then(([{ deleteThreadsForBank }, { deleteArtifactsForBank }]) =>
        Promise.all([deleteThreadsForBank(currentBank.id), deleteArtifactsForBank(currentBank.id)])
      )
      .catch(() => {});
    setShowDeleteConfirm(false);
    onDeleted();
  };

  // Built only while the share dialog is open: serialising every question on each render (each
  // keystroke in the edit dialog re-rendered this page) was wasted work on large banks.
  const roomPayload = useMemo(
    () => (showRoom ? JSON.stringify({ schemaVersion: 1, bank: currentBank, questions }) : ''),
    [showRoom, currentBank, questions]
  );
  const questionCount = questionsLoaded ? questions.length : currentBank.questionCount;

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 sm:min-h-0 py-0.5 text-sm text-pencil hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> All banks
        </button>
        <ActionMenu
          label="Bank actions"
          items={[
            // Tutor Q's full-page chat was only reachable from inside Study mode.
            ...(onOpenTutor
              ? [
                  {
                    id: 'tutor',
                    label: `Ask ${TUTOR_NAME} about this bank`,
                    icon: <MessageCircle className="w-3.5 h-3.5" />,
                    onClick: onOpenTutor
                  }
                ]
              : []),
            {
              id: 'edit',
              label: 'Edit details',
              icon: <Edit3 className="w-3.5 h-3.5" />,
              onClick: openEditModal
            },
            {
              id: 'expand',
              label: 'Add materials',
              icon: <PlusCircle className="w-3.5 h-3.5" />,
              onClick: onExpandBank
            },
            // One entry for every file format (and the printed paper); the dialog explains
            // each. Five export rows made the menu 11 items long.
            {
              id: 'export',
              label: 'Export…',
              description: 'Share, back up, print, or move to Anki, Moodle or Canvas',
              icon: <Download className="w-3.5 h-3.5" />,
              onClick: () => setExportOpen(true)
            },
            {
              id: 'study_forge',
              label: 'Study Forge',
              description: 'Make slides, mind maps and study notes from this bank with AI',
              icon: <Wand2 className="w-3.5 h-3.5" />,
              onClick: () => setShowForge(true)
            },
            {
              id: 'study_room',
              label: 'Share to study room',
              icon: <Users className="w-3.5 h-3.5" />,
              onClick: () => setShowRoom(true)
            },
            {
              id: 'delete',
              label: 'Delete',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              variant: 'danger',
              onClick: () => setShowDeleteConfirm(true)
            }
          ]}
        />
      </div>

      <div className="space-y-2">
        <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-ink text-white">
          {currentBank.code}
        </span>
        <h1
          {...scriptAttrs(currentBank.title)}
          className="font-serif-exam text-xl sm:text-2xl font-bold break-words"
        >
          {currentBank.title}
        </h1>
        <p className="text-sm text-muted break-words">
          <span className="tabular-nums">{questionCount}</span> questions •{' '}
          {currentBank.parametricCount} parametric templates
          {currentBank.subject && (
            <>
              {' • '}
              <span {...scriptAttrs(currentBank.subject)}>{currentBank.subject}</span>
            </>
          )}
        </p>
        {currentBank.actualCostUsd !== undefined && (
          <p className="text-xs text-muted font-mono-code">
            Generated for ${(currentBank.actualCostUsd ?? 0).toFixed(4)}
          </p>
        )}
        {currentBank.description && (
          <p
            {...scriptAttrs(currentBank.description)}
            className="text-sm text-pencil leading-relaxed pt-1 break-words"
          >
            {currentBank.description}
          </p>
        )}
      </div>

      {/* Exactly two calls to action: the magenta primary and one quiet secondary. Every other
          action lives in the Bank Actions menu — duplicating them here taught distrust of the menu.
          While a paper from this bank is in progress, its Resume card holds the page's one
          magenta action, so "Take an exam" steps down to secondary. */}
      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
        <Button
          variant={paperInProgress ? 'secondary' : 'primary'}
          size="lg"
          onClick={onTakeExam}
          className="w-full sm:w-auto min-h-11 px-6 py-3 font-sans text-base"
        >
          Take an exam
        </Button>
        <Button
          variant="secondary"
          size="lg"
          leftIcon={<GraduationCap className="w-4 h-4" />}
          onClick={onStudy}
          className="w-full sm:w-auto min-h-11 px-6 py-3 font-sans text-base"
        >
          Study mode
        </Button>
      </div>

      {(() => {
        const activeHostedRoom = getActiveHostedRoomForBank(currentBank.title);
        if (!activeHostedRoom) return null;
        return (
          <div className="p-3 bg-magenta-tint border-2 border-magenta shadow-tack-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Users className="w-4 h-4 text-magenta shrink-0" />
              <div className="text-sm text-ink">
                <span className="font-mono-code font-bold text-magenta mr-2">
                  Room {activeHostedRoom.code}
                </span>
                <span>
                  Sharing live ({activeHostedRoom.memberCount}{' '}
                  {activeHostedRoom.memberCount === 1 ? 'participant' : 'participants'})
                </span>
              </div>
            </div>
            <Button
              variant="dark"
              size="sm"
              onClick={() => setShowRoom(true)}
              className="w-full sm:w-auto min-h-11 sm:min-h-0 shrink-0 font-sans text-sm"
            >
              Manage room
            </Button>
          </div>
        );
      })()}

      {roomNotice && (
        <div
          role={roomNotice.tone === 'error' ? 'alert' : 'status'}
          className={`p-3 border text-sm leading-relaxed flex items-start justify-between gap-2 ${
            roomNotice.tone === 'ok'
              ? 'bg-sheet border-ink text-ink'
              : 'bg-crimson-tint border-crimson text-ink'
          }`}
        >
          <span {...scriptAttrs(roomNotice.text)} className="min-w-0 break-words">
            {roomNotice.text}
          </span>
          <button
            type="button"
            onClick={() => setRoomNotice(null)}
            className="min-h-11 sm:min-h-6 px-1 font-mono-code text-xs underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {questionsLoaded && (
        <Suspense fallback={null}>
          <FormulaSheet bank={currentBank} questions={questions} />
        </Suspense>
      )}

      {showForge && (
        <Suspense
          fallback={
            <div className="border-2 border-ink bg-sheet">
              <PanelLoading label="Opening Study Forge…" />
            </div>
          }
        >
          <ForgeStudioPanel
            bankId={currentBank.id}
            bankTitle={currentBank.title}
            subject={currentBank.subject}
            questions={questions}
            onClose={() => setShowForge(false)}
          />
        </Suspense>
      )}

      <ModalDialog
        open={showRoom}
        onClose={() => setShowRoom(false)}
        titleId="bank-study-room-title"
        hideHeader
        maxWidth="md"
      >
        {showRoom && (
          <Suspense fallback={<PanelLoading label="Loading…" />}>
            <StudyRoomPanel
              titleId="bank-study-room-title"
              shareableBank={{
                title: currentBank.title,
                questionCount: questions.length,
                payload: roomPayload
              }}
              onHost={(room) =>
                setRoomNotice({
                  tone: 'ok',
                  text: `Room ${room.code} is open — share the code or invite link.`
                })
              }
              onRoomClosed={() =>
                setRoomNotice({
                  tone: 'ok',
                  text: 'Study room closed.'
                })
              }
              onJoin={(_room, payload) => void handleJoinedRoom(payload)}
              onClose={() => setShowRoom(false)}
            />
          </Suspense>
        )}
      </ModalDialog>

      {currentBank.webSources && currentBank.webSources.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-bold text-sm text-ink">
            References ({currentBank.webSources.length})
          </h2>
          <ul className="border-2 border-ink shadow-lift bg-white divide-y divide-hairline">
            {currentBank.webSources.map((src, idx) => (
              <li key={idx} className="px-4 py-2.5 text-sm flex items-start justify-between gap-3">
                {/* Wraps instead of truncating: a Myanmar title or snippet lost its end and
                    its stacked marks were clipped. */}
                <div className="min-w-0 break-words">
                  <div {...scriptAttrs(src.title)} className="font-semibold text-ink">
                    {src.title}
                  </div>
                  {src.snippet && (
                    <div {...scriptAttrs(src.snippet)} className="text-muted mt-0.5">
                      {src.snippet}
                    </div>
                  )}
                </div>
                {src.url && (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-11 sm:min-h-6 font-mono-code text-xs text-magenta hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    Open <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* onRefresh: discarding the paper hands the magenta action back to "Take an exam". */}
      <ResumeExamCard bankId={currentBank.id} onRefresh={() => void loadSessions()} />

      {/* Waits for both reads, so an empty panel never flashes before the real one. */}
      {questionsLoaded && sessions && (
        <BankProgressPanel
          bank={currentBank}
          questions={questions}
          sessions={sessions}
          onDrillReview={onDrillReview}
          onDrillTopic={onDrillTopic}
        />
      )}

      <section className="space-y-2">
        <h2 className="font-bold">Past attempts</h2>
        {sessions === undefined ? (
          <p role="status" className="py-3 flex items-center gap-2 text-sm text-pencil">
            <Spinner className="w-4 h-4" />
            Loading your attempts…
          </p>
        ) : sessions.length === 0 ? (
          // No second "Take an exam" here: the primary button sits right above (one primary
          // action per page, DESIGN.md).
          <EmptyState
            icon={<History className="w-6 h-6" />}
            title="No attempts yet"
            description="Your scores, worked solutions and topic readiness appear here after your first exam."
          />
        ) : (
          <ul className="border-2 border-ink bg-white shadow-lift divide-y divide-hairline">
            {(showAllAttempts ? sessions : sessions.slice(0, 8)).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onReview(s)}
                  className="w-full text-left px-4 sm:px-5 py-3 hover:bg-magenta-tint flex justify-between gap-3 text-sm cursor-pointer transition-colors"
                >
                  <span className="font-bold tabular-nums">
                    {formatMarks(sessionScoreParts(s).earned)}/
                    {formatMarks(sessionScoreParts(s).max)} (
                    {Math.round(sessionScoreParts(s).pct * 100)}%)
                  </span>
                  <span className="text-muted">
                    {new Date(s.completedAt ?? s.startedAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                    })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* Older results were unreachable: only the latest 8 were ever listed. */}
        {sessions && sessions.length > 8 && (
          <button
            type="button"
            onClick={() => setShowAllAttempts((v) => !v)}
            aria-expanded={showAllAttempts}
            className="min-h-11 sm:min-h-6 py-1 font-bold text-sm text-magenta underline underline-offset-2 cursor-pointer"
          >
            {showAllAttempts ? 'Show the latest 8' : `Show all ${sessions.length} attempts`}
          </button>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setShowQuestions((v) => !v)}
              aria-expanded={showQuestions}
              className="min-h-11 sm:min-h-6 py-0.5 font-bold text-sm text-magenta underline underline-offset-2 cursor-pointer flex items-center gap-1.5"
            >
              {showQuestions ? 'Hide questions' : `Show questions (${questionCount})`}
            </button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
              onClick={() => setEditorTarget('new')}
              className="min-h-11 sm:min-h-0 font-sans text-sm"
            >
              Add question
            </Button>
          </div>
          {questions.length > 0 && (
            // Plain ink: emerald is reserved for graded answers; amber marks what needs a fix.
            <span className="font-mono-code text-xs text-muted">
              {healthStats.reported > 0 && (
                <span className="text-crimson font-bold mr-2">{healthStats.reported} reported</span>
              )}
              {healthStats.unhealthy === 0 ? (
                <span className="text-ink font-bold inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> All healthy
                </span>
              ) : (
                <span className="text-amber font-bold inline-flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {healthStats.unhealthy} with warnings
                </span>
              )}
            </span>
          )}
        </div>

        {autoFixMessage && (
          <div
            role="status"
            className="p-3 bg-sheet border border-ink text-sm font-semibold text-ink flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{autoFixMessage}</span>
          </div>
        )}

        {/* Bank Health Audit Notice Banner */}
        {questions.length > 0 && (healthStats.unhealthy > 0 || healthStats.reported > 0) && (
          <div className="p-4 bg-amber-tint border-2 border-ink shadow-tack-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink leading-relaxed flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber shrink-0" />
              <span>
                {healthStats.unhealthy > 0 &&
                  `${healthStats.unhealthy} question${healthStats.unhealthy === 1 ? '' : 's'} with warnings. `}
                {healthStats.reported > 0 &&
                  `${healthStats.reported} reported and excluded from exams.`}
              </span>
            </p>
            {fixableCount > 0 && (
              <Button
                variant="warning"
                size="sm"
                leftIcon={<Wrench className="w-3.5 h-3.5" />}
                onClick={() => setFixConfirmOpen(true)}
                className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
              >
                Fix automatically
              </Button>
            )}
          </div>
        )}

        {showQuestions && (
          <ScrollArea className="border-2 border-ink shadow-lift bg-white">
            <ul className="divide-y divide-hairline">
              {questions.slice(0, visibleQuestionCount).map((q) => {
                const qValidation = healthStats.map.get(q.id);
                const hasIssues = qValidation && qValidation.issues.length > 0;

                return (
                  <li
                    key={q.id}
                    className={`px-4 py-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      q.reported
                        ? 'bg-crimson-tint/60'
                        : hasIssues
                          ? 'bg-amber-tint/40'
                          : 'hover:bg-magenta-tint/30'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-xs font-bold text-ink">
                          [{q.serialCode}]
                        </span>
                        <span
                          {...scriptAttrs(q.topic)}
                          className="min-w-0 break-words font-bold text-sm"
                        >
                          {q.topic}
                        </span>
                        <span className="font-mono-code text-xs px-1.5 py-0.5 bg-booklet border border-hairline text-muted">
                          {enumLabel(q.type)}
                        </span>
                        {q.reported && (
                          <span className="text-xs px-1.5 py-0.5 bg-crimson-tint border border-crimson text-crimson font-bold">
                            Reported · left out of exams
                          </span>
                        )}
                      </div>
                      <p
                        {...scriptAttrs(q.questionText)}
                        className="text-sm text-muted line-clamp-2 break-words"
                      >
                        {q.questionText}
                      </p>
                      {/* Shown in full, not only in a hover title: phones have no hover. */}
                      {hasIssues && (
                        <p
                          {...scriptAttrs(qValidation.issues.join(' '))}
                          className="text-xs font-semibold text-amber-deep break-words flex items-start gap-1"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
                          <span>Warning: {qValidation.issues.join(' · ')}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => setEditorTarget(q)}
                        aria-label={`Edit question ${q.serialCode}`}
                        title="Edit question text and answers"
                        className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center text-muted hover:text-ink bg-white border border-hairline hover:border-ink hover:shadow-tack cursor-pointer transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleReportQuestion(q)}
                        aria-pressed={Boolean(q.reported)}
                        aria-label={
                          q.reported
                            ? `Restore ${q.serialCode} to the exam pool`
                            : `Report ${q.serialCode} as defective`
                        }
                        title={
                          q.reported
                            ? 'Restore question to active exam pool'
                            : 'Report question as defective (excludes from exams)'
                        }
                        className={`min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center border transition-colors cursor-pointer ${
                          q.reported
                            ? 'text-crimson border-crimson bg-crimson-tint shadow-tack'
                            : 'text-muted bg-white border-hairline hover:text-crimson hover:border-ink hover:shadow-tack'
                        }`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingQuestion(q)}
                        aria-label={`Delete question ${q.serialCode}`}
                        title="Delete question permanently"
                        className="min-w-11 min-h-11 sm:min-w-8 sm:min-h-8 inline-flex items-center justify-center text-muted hover:text-crimson bg-white border border-hairline hover:border-ink hover:shadow-tack cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
        {showQuestions && questions.length > visibleQuestionCount && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <Button
              variant="secondary"
              size="md"
              onClick={() => setVisibleQuestionCount((n) => n + QUESTION_PAGE_SIZE)}
              className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
            >
              Show {Math.min(QUESTION_PAGE_SIZE, questions.length - visibleQuestionCount)} more
            </Button>
            <span className="text-sm text-muted tabular-nums">
              Showing {visibleQuestionCount} of {questions.length}
            </span>
          </div>
        )}
      </section>

      {/* Edit Bank Details Modal */}
      <ModalDialog
        open={showEditModal}
        onClose={requestCloseEdit}
        title="Edit bank"
        icon={<Edit3 className="w-3.5 h-3.5" />}
        maxWidth="lg"
        footer={
          <>
            <Button variant="secondary" onClick={requestCloseEdit} className="hover:bg-booklet">
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSaveBankDetails}>
              Save
            </Button>
          </>
        }
      >
        {editError && (
          <div
            role="alert"
            className="p-2.5 bg-crimson-tint border border-crimson text-sm font-semibold text-crimson flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{editError}</span>
          </div>
        )}

        <div>
          <label htmlFor="bank-edit-code" className={fieldLabel}>
            Course code <span className="text-crimson">*</span>
          </label>
          <input
            id="bank-edit-code"
            type="text"
            required
            value={editCode}
            onChange={(e) => {
              setEditCode(e.target.value);
              if (editError && e.target.value.trim()) setEditError(null);
            }}
            placeholder="e.g. CS-301 or MATH-201"
            aria-invalid={Boolean(editError && !editCode.trim())}
            className={cn(
              field,
              'font-mono-code font-bold',
              editError && !editCode.trim() && 'border-crimson bg-crimson-tint'
            )}
          />
          {editError && !editCode.trim() && (
            <p className="text-sm font-semibold text-crimson mt-2">Course code is required</p>
          )}
        </div>

        <div>
          <label htmlFor="bank-edit-title" className={fieldLabel}>
            Bank title <span className="text-crimson">*</span>
          </label>
          <input
            id="bank-edit-title"
            type="text"
            required
            value={editTitle}
            onChange={(e) => {
              setEditTitle(e.target.value);
              if (editError && e.target.value.trim()) setEditError(null);
            }}
            placeholder="e.g. Organic Chemistry & Kinetics Final Bank"
            aria-invalid={Boolean(editError && !editTitle.trim())}
            {...scriptAttrs(editTitle)}
            className={cn(
              field,
              'font-semibold',
              editError && !editTitle.trim() && 'border-crimson bg-crimson-tint'
            )}
          />
          {editError && !editTitle.trim() && (
            <p className="text-sm font-semibold text-crimson mt-2">Bank title is required</p>
          )}
        </div>

        <div>
          <label htmlFor="bank-edit-subject" className={fieldLabel}>
            Subject
          </label>
          <input
            id="bank-edit-subject"
            type="text"
            value={editSubject}
            onChange={(e) => setEditSubject(e.target.value)}
            placeholder="e.g. Chemistry & Chemical Engineering"
            {...scriptAttrs(editSubject)}
            className={field}
          />
        </div>

        <div>
          <label htmlFor="bank-edit-description" className={fieldLabel}>
            Description
          </label>
          <textarea
            id="bank-edit-description"
            rows={3}
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            placeholder="Add notes, syllabus coverage, or exam session info..."
            {...scriptAttrs(editDescription)}
            className={cn(field, 'px-4 py-3 resize-y')}
          />
        </div>

        <div className="pt-4 border-t border-hairline space-y-4">
          <h3 className="text-sm font-bold text-ink">Tutor</h3>
          <fieldset>
            <legend className={fieldLabel}>Starting level</legend>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'beginner', label: 'Beginner' },
                { id: 'intermediate', label: 'Standard' },
                { id: 'advanced', label: 'Advanced' }
              ].map((lvl) => {
                const isSelected = editFamiliarity === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setEditFamiliarity(isSelected ? undefined : (lvl.id as StudentFamiliarity))
                    }
                    className={`min-h-11 sm:min-h-0 px-2 py-2 text-sm border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-ink text-white border-ink shadow-tack-magenta font-bold'
                        : 'bg-white text-ink border-hairline hover:border-ink'
                    }`}
                  >
                    {lvl.label} {isSelected && '✓'}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-sm text-muted">Tap the chosen level again to clear it.</p>
          </fieldset>

          <div>
            <label htmlFor="bank-edit-hobby" className={fieldLabel}>
              Hobby
            </label>
            <input
              id="bank-edit-hobby"
              type="text"
              value={editHobby}
              onChange={(e) => setEditHobby(e.target.value)}
              placeholder="e.g. Football, Gaming, Photography, Music, Chess"
              {...scriptAttrs(editHobby)}
              className={field}
            />
            <p className="mt-2 text-sm text-muted">
              The tutor uses it for examples when you are stuck.
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-hairline">
          <label htmlFor="bank-exam-date" className={fieldLabel}>
            Exam date
          </label>
          <div>
            <input
              id="bank-exam-date"
              type="date"
              value={editExamDate}
              onChange={(e) => setEditExamDate(e.target.value)}
              className={`${field} font-mono-code`}
            />
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={printDialogOpen}
        onClose={() => setPrintDialogOpen(false)}
        title="Print mock paper"
        icon={<Printer className="w-3.5 h-3.5" />}
        maxWidth="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPrintDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setPrintDialogOpen(false);
                void handlePrintMockPaper();
              }}
            >
              Print
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {lastSitting && (
            <fieldset className="space-y-1">
              <legend className={fieldLabel}>Paper source</legend>
              <label className="min-h-8 py-1 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="print-source"
                  checked={printSource === 'bank'}
                  onChange={() => setPrintSource('bank')}
                  className="mt-0.5 w-4 h-4 accent-magenta"
                />
                <span className="text-sm font-bold text-ink">Whole bank</span>
              </label>
              <label className="min-h-8 py-1 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="print-source"
                  checked={printSource === 'sitting'}
                  onChange={() => setPrintSource('sitting')}
                  className="mt-0.5 w-4 h-4 accent-magenta"
                />
                <span className="text-sm font-bold text-ink">
                  Last sitting ({lastSitting.items.length} items
                  {lastSitting.blueprint?.name ? ` · ${lastSitting.blueprint.name}` : ''})
                </span>
              </label>
            </fieldset>
          )}

          <div className="space-y-1">
            <label className="min-h-8 py-1 flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAnswers}
                onChange={(e) => setIncludeAnswers(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-magenta"
              />
              <span className="text-sm font-bold text-ink">Include marking scheme</span>
            </label>

            <label className="min-h-8 py-1 flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeOmr}
                onChange={(e) => setIncludeOmr(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-magenta"
              />
              <span className="text-sm font-bold text-ink">Include OMR bubble sheet</span>
            </label>
          </div>

          <div className="pt-3 border-t border-hairline">
            <NeoSwitch
              checked={includeMetadata}
              onChange={setIncludeMetadata}
              label="Question metadata (code, topic, type)"
            />
            <p className="mt-2 text-sm text-muted">
              {includeMetadata
                ? 'Each question shows its code, topic and type.'
                : 'Only question numbers and marks are shown: a clean copy for students.'}
            </p>
          </div>

          <fieldset>
            <legend className={fieldLabel}>Layout</legend>
            <div className="grid grid-cols-2 gap-2">
              {([1, 2] as const).map((cols) => (
                <button
                  key={cols}
                  type="button"
                  aria-pressed={printColumns === cols}
                  onClick={() => setPrintColumns(cols)}
                  className={`min-h-11 sm:min-h-0 px-3 py-2.5 border border-ink shadow-tack text-sm font-bold cursor-pointer transition-colors ${
                    printColumns === cols
                      ? 'bg-ink text-sheet'
                      : 'bg-sheet text-ink hover:bg-magenta-tint'
                  }`}
                >
                  {cols === 1 ? '1 column' : '2 columns'}
                </button>
              ))}
            </div>
          </fieldset>

          {printSource === 'bank' && (
            <div>
              <label htmlFor="print-section-cap" className={fieldLabel}>
                Questions per section
              </label>
              <input
                id="print-section-cap"
                type="number"
                min={1}
                placeholder="All (from this bank)"
                value={printSectionCap}
                onChange={(e) => setPrintSectionCap(e.target.value)}
                className={cn(field, 'font-mono-code')}
              />
              <p className="mt-2 text-sm text-muted">
                Leave blank to print every healthy question in its section.
              </p>
            </div>
          )}
        </div>
      </ModalDialog>

      <ModalDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title="Export this bank"
        icon={<Download className="w-3.5 h-3.5" />}
        maxWidth="md"
        bodyClassName="p-0"
        footer={
          <Button
            variant="secondary"
            onClick={() => setExportOpen(false)}
            className="w-full sm:w-auto hover:bg-booklet"
          >
            Cancel
          </Button>
        }
      >
        <ul className="divide-y divide-hairline">
          {EXPORT_FORMATS.map((format) => (
            <li key={format.id}>
              <button
                type="button"
                onClick={() => void runExport(format.id)}
                className="w-full min-h-11 text-left px-5 py-3 flex items-start gap-3 hover:bg-magenta-tint cursor-pointer transition-colors"
              >
                <span className="mt-0.5 shrink-0 text-ink" aria-hidden="true">
                  {format.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-ink">{format.label}</span>
                  <span className="block mt-0.5 text-sm text-muted">{format.description}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </ModalDialog>

      <ConfirmModal
        open={discardEditOpen}
        title="Discard your changes?"
        description="Your edits to this bank's details have not been saved. Discarding closes the form and the changes are lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        variant="danger"
        onConfirm={() => {
          setDiscardEditOpen(false);
          setShowEditModal(false);
        }}
        onCancel={() => setDiscardEditOpen(false)}
      />
      <ConfirmModal
        open={fixConfirmOpen}
        title="Fix question formatting?"
        description={`Rewrites the ${fixableCount} hand-written question${fixableCount === 1 ? '' : 's'} with warnings to the standard format. Parametric questions and healthy questions are left alone.`}
        confirmLabel="Fix questions"
        cancelLabel="Cancel"
        onConfirm={() => void handleAutoFixAll()}
        onCancel={() => setFixConfirmOpen(false)}
      />
      <ConfirmModal
        open={showDeleteConfirm}
        title="Delete question bank?"
        description={`"${currentBank.title}" and all of its questions and exam history will be permanently deleted.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={confirmRemove}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {/* Edit Question Modal — replaced the minimal prompt-only editor with the full manual editor.
          Mounted only while open; its code loads the first time it is needed. */}
      {editorTarget !== null && (
        <Suspense
          fallback={
            <ModalDialog
              open
              onClose={() => setEditorTarget(null)}
              title="Question editor"
              bodyClassName="p-0"
            >
              <PanelLoading label="Opening the question editor…" />
            </ModalDialog>
          }
        >
          <QuestionEditorModal
            open={editorTarget !== null}
            question={editorTarget === 'new' ? null : editorTarget}
            bank={currentBank}
            existingSerials={questions.map((q) => q.serialCode)}
            onClose={() => setEditorTarget(null)}
            onSaved={handleQuestionSaved}
          />
        </Suspense>
      )}

      {/* Delete Question Confirmation */}
      <ConfirmModal
        open={Boolean(deletingQuestion)}
        title="Delete question?"
        description={`Question [${deletingQuestion?.serialCode}] will be permanently deleted.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDeleteQuestion}
        onCancel={() => setDeletingQuestion(null)}
      />
    </div>
  );
};
