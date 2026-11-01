import React, { useEffect, useState, useMemo } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  GraduationCap,
  Layers,
  Play,
  PlusCircle,
  ShieldAlert,
  Trash2,
  Users,
  Wand2,
  Wrench,
  X
} from 'lucide-react';
import {
  db,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord
} from '../db/database';
import { ActionMenu } from './ui/ActionMenu';
import { ConfirmModal } from './ui/ConfirmModal';
import {
  FormulaCheatSheetPanel,
  synthesizeFormulaSheet
} from '../tools/formulaCheatSheet';
import { exportBankToAnki } from '../tools/ankiExporter';
import { ForgeStudioPanel } from './ForgeStudioPanel';
import { StudyRoomPanel } from './StudyRoomPanel';
import { parseBankImportJson } from '../lib/bankImport';
import { deleteThreadsForBank } from '../lib/chatStore';
import { deleteArtifactsForBank } from '../lib/artifactStore';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  normalizeQuestionRecord,
  validateQuestionRecord
} from '../lib/questionQuality';

interface BankViewProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onTakeExam: () => void;
  /** Opens the study workspace (flashcards, study guide, important notes). */
  onStudy: () => void;
  onExpandBank: () => void;
  onReview: (s: ExamSessionRecord) => void;
  onDeleted: () => void;
}

export const BankView: React.FC<BankViewProps> = ({
  bank,
  onBack,
  onTakeExam,
  onStudy,
  onExpandBank,
  onReview,
  onDeleted
}) => {
  const [currentBank, setCurrentBank] = useState<QuestionBankRecord>(bank);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [sessions, setSessions] = useState<ExamSessionRecord[]>([]);
  const [showQuestions, setShowQuestions] = useState(false);
  const [showForge, setShowForge] = useState(false);
  const [showRoom, setShowRoom] = useState(false);
  const [roomNotice, setRoomNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null
  );
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Separate Edit Bank Details state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editCode, setEditCode] = useState(bank.code);
  const [editTitle, setEditTitle] = useState(bank.title);
  const [editSubject, setEditSubject] = useState(bank.subject || '');
  const [editDescription, setEditDescription] = useState(bank.description || '');
  const [editError, setEditError] = useState<string | null>(null);

  // Question Edit Modal State
  const [editingQuestion, setEditingQuestion] = useState<QuestionRecord | null>(null);
  const [qEditText, setQEditText] = useState('');
  const [qEditOptions, setQEditOptions] = useState<string[]>([]);
  const [qEditAnswer, setQEditAnswer] = useState('');
  const [qEditError, setQEditError] = useState<string | null>(null);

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

  const handleStartEditQuestion = (q: QuestionRecord) => {
    setEditingQuestion(q);
    setQEditText(q.questionText);
    setQEditOptions(Array.isArray(q.options) ? [...q.options] : []);
    setQEditAnswer(
      Array.isArray(q.correctAnswer) ? q.correctAnswer.join(', ') : String(q.correctAnswer ?? '')
    );
    setQEditError(null);
  };

  const handleSaveQuestion = async () => {
    if (!editingQuestion) return;
    if (!qEditText.trim()) {
      setQEditError('Question prompt cannot be empty.');
      return;
    }
    const updatedQ: QuestionRecord = {
      ...editingQuestion,
      questionText: qEditText.trim(),
      options: qEditOptions.map((o) => o.trim()).filter(Boolean),
      correctAnswer: qEditAnswer.trim()
    };
    const normalized = normalizeQuestionRecord(updatedQ, currentBank.id);
    await db.questions.put(normalized);
    setQuestions((prev) => prev.map((q) => (q.id === normalized.id ? normalized : q)));
    setEditingQuestion(null);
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
    await db.questions.delete(deletingQuestion.id);
    const nextCount = Math.max(0, questions.length - 1);
    const updatedBank = { ...currentBank, questionCount: nextCount, updatedAt: Date.now() };
    await db.questionBanks.put(updatedBank);
    setCurrentBank(updatedBank);
    setQuestions((prev) => prev.filter((q) => q.id !== deletingQuestion.id));
    setDeletingQuestion(null);
  };

  const handleAutoFixAll = async () => {
    const repaired = questions.map((q) => normalizeQuestionRecord(q, currentBank.id));
    await db.questions.bulkPut(repaired);
    setQuestions(repaired);
    setAutoFixMessage('All questions were repaired and standardized to schema rules.');
    setTimeout(() => setAutoFixMessage(null), 4000);
  };

  useEffect(() => {
    setCurrentBank(bank);
    setEditCode(bank.code);
    setEditTitle(bank.title);
    setEditSubject(bank.subject || '');
    setEditDescription(bank.description || '');
    setEditError(null);
  }, [bank]);

  useEffect(() => {
    db.questions.where('bankId').equals(currentBank.id).toArray().then(setQuestions);
    db.examSessions
      .where('bankId')
      .equals(currentBank.id)
      .toArray()
      .then((l) => setSessions(l.filter((s) => s.status === 'completed').sort((a, b) => b.startedAt - a.startedAt)));
  }, [currentBank.id]);

  const openEditModal = () => {
    setEditCode(currentBank.code);
    setEditTitle(currentBank.title);
    setEditSubject(currentBank.subject || '');
    setEditDescription(currentBank.description || '');
    setEditError(null);
    setShowEditModal(true);
  };

  const handleSaveBankDetails = async () => {
    if (!editCode.trim()) {
      setEditError('Course code is required (e.g. CS-301, MATH-201).');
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
      updatedAt: Date.now()
    };
    await db.questionBanks.put(updated);
    setCurrentBank(updated);
    setShowEditModal(false);
  };

  const exportBank = () => {
    const blob = new Blob([JSON.stringify({ schemaVersion: 1, bank: currentBank, questions }, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentBank.code.toLowerCase()}-question-bank.json`;
    a.click();
    URL.revokeObjectURL(url);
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

    for (const bundle of bundles) {
      // Always mint fresh ids: the host keeps their copy, and a rejoin must not overwrite it.
      const newBankId = `bank-room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

    setRoomNotice({
      tone: 'ok',
      text: `Saved "${bundles[0].bank.title
        }" (${bundles.reduce((n, b) => n + b.questions.length, 0)} questions) into your library.`
    });
    onBack();
  };

  const confirmRemove = async () => {
    await db.transaction('rw', db.questionBanks, db.questions, db.examSessions, async () => {
      await db.questionBanks.delete(currentBank.id);
      await db.questions.where('bankId').equals(currentBank.id).delete();
      await db.examSessions.where('bankId').equals(currentBank.id).delete();
    });
    // Chat threads and generated artefacts are in separate databases — see HomeView.
    await Promise.all([
      deleteThreadsForBank(currentBank.id),
      deleteArtifactsForBank(currentBank.id)
    ]);
    setShowDeleteConfirm(false);
    onDeleted();
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="text-sm text-[#3F3F46] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> All banks
        </button>
        <ActionMenu
          label="Bank Actions"
          items={[
            {
              id: 'take',
              label: 'Take an Exam',
              icon: <Play className="w-3.5 h-3.5" />,
              onClick: onTakeExam
            },
            {
              id: 'edit',
              label: 'Edit Bank Details',
              icon: <Edit3 className="w-3.5 h-3.5" />,
              onClick: openEditModal
            },
            {
              id: 'expand',
              label: 'Add More Units / Videos',
              icon: <PlusCircle className="w-3.5 h-3.5" />,
              onClick: onExpandBank
            },
            {
              id: 'export',
              label: 'Export Bank (.json)',
              icon: <Download className="w-3.5 h-3.5" />,
              onClick: exportBank
            },
            {
              id: 'export_anki',
              label: 'Export to Anki Flashcards (.tsv)',
              icon: <Layers className="w-3.5 h-3.5" />,
              onClick: () => exportBankToAnki(currentBank, questions)
            },
            {
              id: 'study_forge',
              label: 'Study Forge (slides, mind map, report…)',
              icon: <Wand2 className="w-3.5 h-3.5" />,
              onClick: () => setShowForge(true)
            },
            {
              id: 'study_room',
              label: 'Share with a study room (same network)',
              icon: <Users className="w-3.5 h-3.5" />,
              onClick: () => setShowRoom(true)
            },
            {
              id: 'delete',
              label: 'Delete Bank',
              icon: <Trash2 className="w-3.5 h-3.5" />,
              variant: 'danger',
              onClick: () => setShowDeleteConfirm(true)
            }
          ]}
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-[#18181B] text-white">
              {currentBank.code}
            </span>
            {currentBank.webSearchEnabled && (
              <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D]">
                WEB PAST PAPERS INTEGRATED
              </span>
            )}
          </div>
        </div>
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold break-words">{currentBank.title}</h1>
        <p className="text-sm text-[#52525B]">
          {questions.length} questions • {currentBank.parametricCount} parametric templates
          {currentBank.subject ? ` • ${currentBank.subject}` : ''}
        </p>
        {currentBank.actualCostUsd !== undefined && (
          <p className="text-xs text-[#52525B] font-mono-code">
            Estimated ${(currentBank.estimatedCostUsd ?? 0).toFixed(4)} · Actual{' '}
            ${currentBank.actualCostUsd.toFixed(4)} (OpenRouter)
          </p>
        )}
        {currentBank.description && (
          <p className="text-xs text-[#3F3F46] leading-relaxed pt-1">
            {currentBank.description}
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
        <button
          type="button"
          onClick={onStudy}
          className="w-full sm:w-auto px-6 py-3 bg-[#18181B] hover:bg-[#3F3F46] text-white font-bold cursor-pointer inline-flex items-center justify-center gap-2"
        >
          <GraduationCap className="w-4 h-4" />
          Study mode
        </button>
        <button
          type="button"
          onClick={onTakeExam}
          className="w-full sm:w-auto px-6 py-3 bg-[#BE185D] hover:bg-[#9D174D] text-white font-bold cursor-pointer"
        >
          Take an exam
        </button>
        <button
          type="button"
          onClick={onExpandBank}
          className="w-full sm:w-auto px-5 py-3 bg-white hover:bg-[#FDF2F8] border border-[#18181B] text-[#18181B] font-mono-code text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <PlusCircle className="w-4 h-4 text-[#BE185D]" />
          Add More Units / Course Materials
        </button>
      </div>

      <FormulaCheatSheetPanel
        formulas={synthesizeFormulaSheet(currentBank, questions)}
      />

      {showForge && (
        <ForgeStudioPanel
          bankId={currentBank.id}
          bankTitle={currentBank.title}
          subject={currentBank.subject}
          questions={questions}
          onClose={() => setShowForge(false)}
        />
      )}

      {showRoom && (
        <StudyRoomPanel
          shareableBank={{
            title: currentBank.title,
            questionCount: questions.length,
            payload: JSON.stringify({ schemaVersion: 1, bank: currentBank, questions })
          }}
          onHost={() => setRoomNotice({ tone: 'ok', text: 'Room open — share the code.' })}
          onJoin={(_room, payload) => void handleJoinedRoom(payload)}
          onClose={() => setShowRoom(false)}
        />
      )}

      {roomNotice && (
        <div
          className={`p-3 border text-xs leading-relaxed flex items-start justify-between gap-2 ${roomNotice.tone === 'ok'
              ? 'bg-[#F0FDF4] border-[#15803D] text-[#18181B]'
              : 'bg-[#FEF2F2] border-[#B91C1C] text-[#18181B]'
            }`}
        >
          <span>{roomNotice.text}</span>
          <button
            type="button"
            onClick={() => setRoomNotice(null)}
            className="font-mono-code text-[11px] underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {currentBank.webSources && currentBank.webSources.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-bold text-sm text-[#18181B]">
            Online past exam & academic references ({currentBank.webSources.length})
          </h2>
          <ul className="border border-[#D4D4D8] bg-white divide-y divide-[#D4D4D8]">
            {currentBank.webSources.map((src, idx) => (
              <li key={idx} className="px-4 py-2.5 text-xs flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-[#18181B] truncate">{src.title}</div>
                  {src.snippet && (
                    <div className="text-[#52525B] truncate mt-0.5">{src.snippet}</div>
                  )}
                </div>
                {src.url && (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono-code text-[11px] text-[#BE185D] hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    Open <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-bold">Past attempts</h2>
        {sessions.length === 0 ? (
          <p className="text-sm text-[#52525B]">You haven't taken an exam from this bank yet.</p>
        ) : (
          <ul className="border border-[#18181B] bg-white divide-y divide-[#D4D4D8]">
            {sessions.slice(0, 8).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onReview(s)}
                  className="w-full text-left px-4 sm:px-5 py-3 hover:bg-[#FDF2F8] flex justify-between gap-3 text-sm cursor-pointer"
                >
                  <span className="font-bold tabular-nums">
                    {s.score}/{s.totalQuestions} ({Math.round((s.score / Math.max(s.totalQuestions, 1)) * 100)}%)
                  </span>
                  <span className="text-[#52525B]">{new Date(s.startedAt).toLocaleDateString()}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowQuestions((v) => !v)}
            className="font-bold text-sm text-[#BE185D] underline underline-offset-2 cursor-pointer flex items-center gap-1.5"
          >
            {showQuestions ? 'Hide questions' : `Show questions (${questions.length})`}
          </button>
          {questions.length > 0 && (
            <span className="font-mono-code text-xs text-[#52525B]">
              {healthStats.reported > 0 && (
                <span className="text-[#B91C1C] font-bold mr-2">
                  {healthStats.reported} reported
                </span>
              )}
              {healthStats.unhealthy === 0 ? (
                <span className="text-[#15803D] font-bold inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> All healthy
                </span>
              ) : (
                <span className="text-[#B45309] font-bold inline-flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {healthStats.unhealthy} with warnings
                </span>
              )}
            </span>
          )}
        </div>

        {autoFixMessage && (
          <div className="p-3 bg-[#F0FDF4] border border-[#15803D] text-xs font-semibold text-[#15803D] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{autoFixMessage}</span>
          </div>
        )}

        {/* Bank Health Audit Notice Banner */}
        {questions.length > 0 && (healthStats.unhealthy > 0 || healthStats.reported > 0) && (
          <div className="p-4 bg-[#FFFBEB] border border-[#B45309] flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#B45309]" />
                <span className="font-mono-code text-xs font-bold text-[#18181B] tracking-wide">
                  BANK HEALTH AUDIT NOTICE
                </span>
              </div>
              <p className="text-xs text-[#52525B]">
                {healthStats.unhealthy > 0 &&
                  `${healthStats.unhealthy} question(s) have formatting, formula, or tolerance warnings. `}
                {healthStats.reported > 0 &&
                  `${healthStats.reported} question(s) have been flagged as incorrect and excluded from exams.`}
              </p>
            </div>
            {healthStats.unhealthy > 0 && (
              <button
                type="button"
                onClick={handleAutoFixAll}
                className="px-3.5 py-1.5 bg-[#B45309] hover:bg-[#92400E] text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Wrench className="w-3.5 h-3.5" />
                Fix Issues Automatically
              </button>
            )}
          </div>
        )}

        {showQuestions && (
          <ScrollArea className="border border-[#18181B] bg-white max-h-96">
            <ul className="divide-y divide-[#D4D4D8]">
              {questions.map((q) => {
                const qValidation = healthStats.map.get(q.id);
                const hasIssues = qValidation && qValidation.issues.length > 0;

                return (
                  <li
                    key={q.id}
                    className={`px-4 py-3 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${q.reported ? 'bg-[#FEF2F2]/60' : hasIssues ? 'bg-[#FFFBEB]/40' : 'hover:bg-[#FDF2F8]/30'
                      }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code text-xs font-bold text-[#18181B]">
                          [{q.serialCode}]
                        </span>
                        <span className="font-bold text-xs truncate max-w-xs">{q.topic}</span>
                        <span className="font-mono-code text-[10px] px-1.5 py-0.2 bg-[#F4F4F6] border border-[#D4D4D8] text-[#52525B]">
                          {q.type.replace('_', ' ')}
                        </span>
                        {q.reported && (
                          <span className="font-mono-code text-[10px] px-1.5 py-0.2 bg-[#FEF2F2] border border-[#B91C1C] text-[#B91C1C] font-bold">
                            REPORTED (EXCLUDED)
                          </span>
                        )}
                        {hasIssues && (
                          <span
                            className="font-mono-code text-[10px] px-1.5 py-0.2 bg-[#FFFBEB] border border-[#B45309] text-[#B45309] font-bold cursor-help"
                            title={qValidation.issues.join('; ')}
                          >
                            WARNING: {qValidation.issues[0]}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#52525B] line-clamp-1">
                        {q.questionText}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => handleStartEditQuestion(q)}
                        title="Edit question text and answers"
                        className="p-1.5 text-[#52525B] hover:text-[#18181B] hover:bg-white border border-transparent hover:border-[#D4D4D8] cursor-pointer transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleReportQuestion(q)}
                        title={q.reported ? 'Restore question to active exam pool' : 'Report question as defective (excludes from exams)'}
                        className={`p-1.5 border transition-colors cursor-pointer ${q.reported
                            ? 'text-[#B91C1C] border-[#B91C1C] bg-[#FEF2F2]'
                            : 'text-[#71717A] border-transparent hover:text-[#B91C1C] hover:border-[#D4D4D8] hover:bg-white'
                          }`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingQuestion(q)}
                        title="Delete question permanently"
                        className="p-1.5 text-[#71717A] hover:text-[#B91C1C] hover:bg-white border border-transparent hover:border-[#D4D4D8] cursor-pointer transition-colors"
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
      </section>

      <div className="pt-4 border-t border-[#D4D4D8] flex flex-wrap gap-5 text-sm">
        <button type="button" onClick={exportBank} className="text-[#3F3F46] underline underline-offset-2 cursor-pointer">
          Export bank file
        </button>
        <button type="button" onClick={() => setShowDeleteConfirm(true)} className="text-[#B91C1C] underline underline-offset-2 cursor-pointer">
          Delete bank
        </button>
      </div>

      {/* Edit Bank Details Modal */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#18181B] w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#D4D4D8]">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#BE185D]" />
                <h3 className="font-serif-exam text-lg font-bold text-[#18181B]">
                  Edit Question Bank Details
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="text-[#52525B] hover:text-[#18181B] p-1 cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editError && (
              <div className="p-2.5 bg-[#FEF2F2] border border-[#B91C1C] text-xs font-semibold text-[#B91C1C] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Course Code <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editCode}
                  onChange={(e) => {
                    setEditCode(e.target.value);
                    if (editError && e.target.value.trim()) setEditError(null);
                  }}
                  placeholder="e.g. CS-301 or MATH-201"
                  className={`w-full px-3 py-2 bg-white border font-mono-code text-sm font-bold text-[#18181B] transition-colors ${editError && !editCode.trim() ? 'border-[#B91C1C] bg-[#FEF2F2]' : 'border-[#18181B]'
                    }`}
                />
                {editError && !editCode.trim() && (
                  <p className="text-[11px] font-semibold text-[#B91C1C] mt-1">Course code is required</p>
                )}
              </div>

              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Bank Title <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => {
                    setEditTitle(e.target.value);
                    if (editError && e.target.value.trim()) setEditError(null);
                  }}
                  placeholder="e.g. Organic Chemistry & Kinetics Final Bank"
                  className={`w-full px-3 py-2 bg-white border text-sm font-semibold text-[#18181B] transition-colors ${editError && !editTitle.trim() ? 'border-[#B91C1C] bg-[#FEF2F2]' : 'border-[#18181B]'
                    }`}
                />
                {editError && !editTitle.trim() && (
                  <p className="text-[11px] font-semibold text-[#B91C1C] mt-1">Bank title is required</p>
                )}
              </div>

              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Subject / Department (Optional)
                </label>
                <input
                  type="text"
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  placeholder="e.g. Chemistry & Chemical Engineering"
                  className="w-full px-3 py-2 bg-white border border-[#D4D4D8] text-sm text-[#18181B]"
                />
              </div>

              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Description (Optional)
                </label>
                <textarea
                  rows={2}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder="Add notes, syllabus coverage, or exam session info..."
                  className="w-full px-3 py-2 bg-white border border-[#D4D4D8] text-xs text-[#18181B] resize-y"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#D4D4D8]">
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="px-4 py-2 bg-white border border-[#D4D4D8] text-xs font-semibold text-[#3F3F46] hover:border-[#18181B] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveBankDetails}
                className="px-5 py-2 bg-[#BE185D] hover:bg-[#9D174D] text-white font-mono-code text-xs font-bold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={showDeleteConfirm}
        title="Delete question bank?"
        description={`Are you sure you want to delete "${currentBank.title}"? This action cannot be undone.`}
        confirmLabel="Delete Bank"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={confirmRemove}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {/* Edit Question Modal */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#18181B] w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#D4D4D8]">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#BE185D]" />
                <h3 className="font-serif-exam text-lg font-bold text-[#18181B]">
                  Edit Question [{editingQuestion.serialCode}]
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="text-[#52525B] hover:text-[#18181B] p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {qEditError && (
              <div className="p-2.5 bg-[#FEF2F2] border border-[#B91C1C] text-xs font-semibold text-[#B91C1C] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{qEditError}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Question Prompt <span className="text-[#B91C1C]">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={qEditText}
                  onChange={(e) => {
                    setQEditText(e.target.value);
                    if (qEditError && e.target.value.trim()) setQEditError(null);
                  }}
                  className="w-full px-3 py-2 bg-white border border-[#18181B] text-sm text-[#18181B] resize-y"
                />
              </div>

              {(editingQuestion.type === 'mcq_single' || editingQuestion.type === 'mcq_multi') && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block font-mono-code text-xs font-bold text-[#18181B]">
                      Answer Options
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setQEditOptions((prev) => [
                          ...prev,
                          `Option ${String.fromCharCode(65 + prev.length)}`
                        ])
                      }
                      className="text-xs font-bold text-[#BE185D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" /> Add Option
                    </button>
                  </div>
                  {qEditOptions.map((opt, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-6 font-mono-code text-xs font-bold text-[#71717A] text-right">
                        {String.fromCharCode(65 + i)}.
                      </span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQEditOptions((prev) =>
                            prev.map((o, idx) => (idx === i ? val : o))
                          );
                        }}
                        className="flex-1 px-3 py-1.5 bg-white border border-[#D4D4D8] text-xs text-[#18181B]"
                      />
                      {qEditOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setQEditOptions((prev) => prev.filter((_, idx) => idx !== i))
                          }
                          className="p-1 text-[#71717A] hover:text-[#B91C1C] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block font-mono-code text-xs font-bold text-[#18181B] mb-1">
                  Correct Answer
                </label>
                <input
                  type="text"
                  value={qEditAnswer}
                  onChange={(e) => setQEditAnswer(e.target.value)}
                  placeholder={
                    editingQuestion.type === 'true_false'
                      ? 'True or False'
                      : 'Exact option text or value'
                  }
                  className="w-full px-3 py-2 bg-white border border-[#18181B] font-mono-code text-xs font-bold text-[#18181B]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#D4D4D8]">
              <button
                type="button"
                onClick={() => setEditingQuestion(null)}
                className="px-4 py-2 bg-white border border-[#D4D4D8] text-xs font-semibold text-[#3F3F46] hover:border-[#18181B] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveQuestion}
                className="px-5 py-2 bg-[#BE185D] hover:bg-[#9D174D] text-white font-mono-code text-xs font-bold cursor-pointer"
              >
                Save Question
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Question Confirmation */}
      <ConfirmModal
        open={Boolean(deletingQuestion)}
        title="Delete question?"
        description={`Are you sure you want to permanently delete question [${deletingQuestion?.serialCode}]? This cannot be undone.`}
        confirmLabel="Delete Question"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDeleteQuestion}
        onCancel={() => setDeletingQuestion(null)}
      />
    </div>
  );
};