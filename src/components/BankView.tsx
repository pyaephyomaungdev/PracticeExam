import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Download, Edit3, ExternalLink, Play, PlusCircle, Trash2, X } from 'lucide-react';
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
import { ScrollArea } from '@/components/ui/scroll-area';

interface BankViewProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onTakeExam: () => void;
  onExpandBank: () => void;
  onReview: (s: ExamSessionRecord) => void;
  onDeleted: () => void;
}

export const BankView: React.FC<BankViewProps> = ({
  bank,
  onBack,
  onTakeExam,
  onExpandBank,
  onReview,
  onDeleted
}) => {
  const [currentBank, setCurrentBank] = useState<QuestionBankRecord>(bank);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [sessions, setSessions] = useState<ExamSessionRecord[]>([]);
  const [showQuestions, setShowQuestions] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Separate Edit Bank Details state
  const [showEditModal, setShowEditModal] = useState(false);
  const [editCode, setEditCode] = useState(bank.code);
  const [editTitle, setEditTitle] = useState(bank.title);
  const [editSubject, setEditSubject] = useState(bank.subject || '');
  const [editDescription, setEditDescription] = useState(bank.description || '');
  const [editError, setEditError] = useState<string | null>(null);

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

  const confirmRemove = async () => {
    await db.transaction('rw', db.questionBanks, db.questions, db.examSessions, async () => {
      await db.questionBanks.delete(currentBank.id);
      await db.questions.where('bankId').equals(currentBank.id).delete();
      await db.examSessions.where('bankId').equals(currentBank.id).delete();
    });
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
          <button
            type="button"
            onClick={openEditModal}
            className="px-2.5 py-1 bg-white hover:bg-[#F4F4F6] border border-[#D4D4D8] hover:border-[#18181B] font-mono-code text-xs font-semibold text-[#3F3F46] hover:text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5 text-[#BE185D]" />
            Edit details
          </button>
        </div>
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold break-words">{currentBank.title}</h1>
        <p className="text-sm text-[#52525B]">
          {questions.length} questions • {currentBank.parametricCount} parametric templates
          {currentBank.subject ? ` • ${currentBank.subject}` : ''}
        </p>
        {currentBank.description && (
          <p className="text-xs text-[#3F3F46] leading-relaxed pt-1">
            {currentBank.description}
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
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
          Add More Units / Videos / Textbooks
        </button>
      </div>

      <FormulaCheatSheetPanel
        formulas={synthesizeFormulaSheet(currentBank, questions)}
      />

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

      <section className="space-y-2">
        <button
          type="button"
          onClick={() => setShowQuestions((v) => !v)}
          className="font-bold text-sm text-[#BE185D] underline underline-offset-2 cursor-pointer"
        >
          {showQuestions ? 'Hide questions' : `Show questions (${questions.length})`}
        </button>
        {showQuestions && (
          <ScrollArea className="border border-[#D4D4D8] bg-white max-h-80">
            <ul className="divide-y divide-[#D4D4D8]">
              {questions.map((q) => (
                <li key={q.id} className="px-4 py-2.5 text-sm flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono-code text-xs text-[#52525B] shrink-0">
                      [{q.serialCode}]
                    </span>
                    <span className="truncate">{q.topic}</span>
                    {(q.sourceType === 'past_exam_web' || q.sourceType === 'hybrid') && (
                      <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-bold shrink-0">
                        PAST PAPER
                      </span>
                    )}
                  </div>
                  <span className="font-mono-code text-xs text-[#52525B] shrink-0">
                    {q.type.replace('_', ' ')}
                  </span>
                </li>
              ))}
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
        <div className="fixed inset-0 z-50 bg-[#18181B]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-[#18181B] w-full max-w-lg p-6 space-y-4 shadow-xl">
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
                  className={`w-full px-3 py-2 bg-white border font-mono-code text-sm font-bold text-[#18181B] transition-colors ${
                    editError && !editCode.trim() ? 'border-[#B91C1C] bg-[#FEF2F2]' : 'border-[#18181B]'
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
                  className={`w-full px-3 py-2 bg-white border text-sm font-semibold text-[#18181B] transition-colors ${
                    editError && !editTitle.trim() ? 'border-[#B91C1C] bg-[#FEF2F2]' : 'border-[#18181B]'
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
    </div>
  );
};