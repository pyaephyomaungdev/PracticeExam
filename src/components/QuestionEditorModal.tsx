import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, PlusCircle, X } from 'lucide-react';
import {
  db,
  type DifficultyLevel,
  type QuestionBankRecord,
  type QuestionRecord,
  type QuestionType,
  type SolutionStep
} from '../db/database';
import { normalizeQuestionRecord, validateQuestionRecord } from '../lib/questionQuality';
import { parseNumericAnswer } from '../lib/answerMatching';
import { MathText } from './MathText';
import { Button, ModalDialog } from './ui';
import { CustomSelect } from './ui/CustomSelect';

interface QuestionEditorModalProps {
  open: boolean;
  /** Existing question to edit, or null to create a new one. */
  question: QuestionRecord | null;
  bank: QuestionBankRecord;
  /** Serial codes already in the bank, so a new question gets a unique one. */
  existingSerials: string[];
  onClose: () => void;
  onSaved: (saved: QuestionRecord, isNew: boolean) => void;
}

/** The static types a human can safely hand-author; parametric templates stay compiler-managed. */
const EDITABLE_TYPES: Array<{ value: QuestionType; label: string }> = [
  { value: 'mcq_single', label: 'Multiple choice — single answer' },
  { value: 'mcq_multi', label: 'Multiple choice — multiple answers' },
  { value: 'true_false', label: 'True / False' },
  { value: 'numerical', label: 'Numerical answer' }
];

const DIFFICULTY_OPTIONS = [
  { value: 'foundation', label: 'Foundation' },
  { value: 'exam_level', label: 'Exam level' },
  { value: 'challenging', label: 'Challenging' }
];

/** Q1, Q2, … — the next free serial, with a fallback that can never collide. */
function nextSerialCode(existingSerials: string[]): string {
  let max = 0;
  for (const serial of existingSerials) {
    const match = /^Q(\d+)$/i.exec(serial.trim());
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `Q${max + 1}`;
}

function emptyStep(): SolutionStep {
  return { title: '', explanation: '' };
}

/**
 * Full manual question editor — author or fix a question without spending any AI credits.
 *
 * Editing is type-safe by construction: the form builds a draft, `normalizeQuestionRecord`
 * standardizes it, and `validateQuestionRecord` gates the save so a hand-authored question
 * can never enter the bank in a state the grader cannot mark. Parametric templates open
 * read-only — their answer formulas and variable ranges are compiler-managed data, and a
 * hand-typo there silently breaks grading.
 */
export const QuestionEditorModal: React.FC<QuestionEditorModalProps> = ({
  open,
  question,
  bank,
  existingSerials,
  onClose,
  onSaved
}) => {
  const isNew = question === null;
  const isParametric = Boolean(question && (question.type === 'parametric' || question.parametricSpec));

  const [type, setType] = useState<QuestionType>('mcq_single');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('exam_level');
  const [questionText, setQuestionText] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [correctSingle, setCorrectSingle] = useState(0);
  const [correctMulti, setCorrectMulti] = useState<number[]>([]);
  const [correctTrueFalse, setCorrectTrueFalse] = useState<'True' | 'False'>('True');
  const [numericAnswer, setNumericAnswer] = useState('');
  const [tolerancePercent, setTolerancePercent] = useState(2);
  const [numericUnit, setNumericUnit] = useState('');
  const [numericDecimals, setNumericDecimals] = useState('');
  const [steps, setSteps] = useState<SolutionStep[]>([emptyStep()]);
  const [formError, setFormError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Re-seed the form each time the modal opens for a different question.
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setIssues([]);
    if (!question) {
      setType('mcq_single');
      setTopic('');
      setDifficulty('exam_level');
      setQuestionText('');
      setOptions(['', '']);
      setCorrectSingle(0);
      setCorrectMulti([]);
      setCorrectTrueFalse('True');
      setNumericAnswer('');
      setTolerancePercent(2);
      setNumericUnit('');
      setNumericDecimals('');
      setSteps([emptyStep()]);
      return;
    }
    setType(question.type);
    setTopic(question.topic || '');
    setDifficulty(question.difficulty || 'exam_level');
    setQuestionText(question.questionText || '');
    setOptions(Array.isArray(question.options) ? question.options.map((o) => String(o)) : []);
    const answer = question.correctAnswer;
    const firstIndex = (text: string) =>
      question.options.findIndex((o) => o === text || o.trim() === String(text).trim());
    if (question.type === 'mcq_multi' && Array.isArray(answer)) {
      setCorrectMulti(answer.map((a) => firstIndex(a)).filter((i) => i >= 0));
    } else if (question.type === 'true_false') {
      setCorrectTrueFalse(String(answer) === 'False' ? 'False' : 'True');
    } else if (question.type === 'numerical') {
      setNumericAnswer(Array.isArray(answer) ? '' : String(answer ?? ''));
      setTolerancePercent(Math.round((question.tolerance ?? 0.02) * 100));
      setNumericUnit(question.unit ?? '');
      setNumericDecimals(question.decimals !== undefined ? String(question.decimals) : '');
    } else {
      setCorrectSingle(answer === undefined ? 0 : Math.max(0, firstIndex(String(answer))));
    }
    setSteps(
      question.steps && question.steps.length > 0
        ? question.steps.map((s) => ({ ...s }))
        : [emptyStep()]
    );
  }, [open, question]);

  const serialPreview = useMemo(
    () => (question ? question.serialCode : nextSerialCode(existingSerials)),
    [question, existingSerials]
  );

  if (!open) return null;

  const buildDraft = (): QuestionRecord => {
    const base: QuestionRecord = question ?? {
      id: `q-${bank.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bankId: bank.id,
      serialCode: serialPreview,
      type,
      topic,
      difficulty,
      questionText,
      options,
      correctAnswer: '',
      steps,
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: Date.now()
    };

    const trimmedOptions = options.map((o) => o.trim()).filter(Boolean);
    let correctAnswer: string | string[] = '';
    let tolerance: number | undefined;
    let unit: string | undefined;
    let decimals: number | undefined;

    if (type === 'mcq_single') {
      correctAnswer = trimmedOptions[correctSingle] ?? '';
    } else if (type === 'mcq_multi') {
      correctAnswer = correctMulti.map((i) => trimmedOptions[i]).filter(Boolean);
    } else if (type === 'true_false') {
      correctAnswer = correctTrueFalse;
    } else {
      correctAnswer = numericAnswer.trim();
      tolerance = tolerancePercent;
      unit = numericUnit.trim() || undefined;
      decimals = numericDecimals.trim() === '' ? undefined : Number(numericDecimals);
    }

    return {
      ...base,
      type,
      topic: topic.trim() || 'General',
      difficulty,
      questionText: questionText.trim(),
      options: type === 'mcq_single' || type === 'mcq_multi' ? trimmedOptions : [],
      correctAnswer,
      tolerance,
      unit,
      decimals,
      steps: steps
        .map((s) => ({
          title: s.title.trim(),
          formula: s.formula?.trim() || undefined,
          explanation: s.explanation.trim()
        }))
        .filter((s) => s.title || s.explanation || s.formula)
    };
  };

  const handleSave = async () => {
    if (isParametric) return;
    const draft = buildDraft();

    if (!draft.questionText) {
      setFormError('The question prompt is required.');
      return;
    }
    if ((type === 'mcq_single' || type === 'mcq_multi') && draft.options.length < 2) {
      setFormError('A multiple-choice question needs at least two non-empty options.');
      return;
    }
    if (type === 'mcq_single' && !(draft.options as string[])[correctSingle]?.trim()) {
      setFormError('Pick which option is correct.');
      return;
    }
    if (type === 'mcq_multi' && (draft.correctAnswer as string[]).length === 0) {
      setFormError('Tick at least one correct option.');
      return;
    }
    if (type === 'numerical') {
      if (parseNumericAnswer(draft.correctAnswer) === null) {
        setFormError('The numerical answer must read as a number (e.g. 9.8 or 1.5e3).');
        return;
      }
      if (tolerancePercent < 1 || tolerancePercent > 50) {
        setFormError('Tolerance must be between 1% and 50%.');
        return;
      }
    }
    if (!draft.steps.some((s) => s.explanation)) {
      setFormError(
        'Add at least one worked step — every question must show the work (step-by-step explanation).'
      );
      return;
    }

    const normalized = normalizeQuestionRecord(draft, bank.id);
    const validation = validateQuestionRecord(normalized);
    if (!validation.healthy) {
      setFormError('This question cannot be graded as written:');
      setIssues(validation.issues);
      return;
    }

    setSaving(true);
    try {
      await db.questions.put(normalized);
      onSaved(normalized, isNew);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full px-3 py-2 bg-white border border-[#18181B] text-sm text-[#18181B]';
  const fieldLabel = 'block font-mono-code text-xs font-bold text-[#18181B] mb-1';

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={
        isParametric
          ? `Parametric template [${question?.serialCode ?? ''}]`
          : isNew
            ? 'Add a question manually'
            : `Edit question [${question?.serialCode ?? ''}]`
      }
      icon={<PlusCircle className="w-3.5 h-3.5" />}
      maxWidth="xl"
      footer={
        isParametric ? (
          <Button variant="secondary" onClick={onClose} className="hover:bg-[#F4F4F6]">
            Close
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} className="hover:bg-[#F4F4F6]">
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSave} loading={saving}>
              {isNew ? 'Add Question' : 'Save Question'}
            </Button>
          </>
        )
      }
    >
      {(formError || issues.length > 0) && (
        <div className="p-2.5 bg-[#FEF2F2] border border-[#B91C1C] text-xs font-semibold text-[#B91C1C] space-y-1">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
          {issues.length > 0 && (
            <ul className="list-disc list-inside font-normal pl-5">
              {issues.map((issue, i) => (
                <li key={i}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isParametric ? (
        <div className="space-y-3">
          <div className="p-3 bg-[#FFFBEB] border border-[#B45309] text-xs text-[#18181B] leading-relaxed">
            <strong>Parametric templates are compiler-managed.</strong> Their numbers are
            regenerated from the variable ranges and the answer formula is executed by the
            math engine, so hand-editing them silently breaks grading. To change the
            mathematics, recompile the bank or edit the template through the compiler.
          </div>
          <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8] space-y-2">
            <MathText text={question?.questionText ?? ''} />
            {question?.parametricSpec && (
              <dl className="font-mono-code text-[11px] text-[#52525B] space-y-1">
                {Object.entries(question.parametricSpec.variables).map(([name, range]) => (
                  <div key={name}>
                    <dt className="inline font-bold text-[#18181B]">{name}</dt>
                    <dd className="inline">
                      : {range.min}–{range.max} step {range.step}
                      {range.unit ? ` ${range.unit}` : ''}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt className="inline font-bold text-[#18181B]">answer</dt>
                  <dd className="inline"> = {question.parametricSpec.answerFormula}</dd>
                </div>
              </dl>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className={fieldLabel}>Type</span>
              {isNew ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {EDITABLE_TYPES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      onClick={() => {
                        setType(t.value);
                        setFormError(null);
                      }}
                      className={`px-2 py-1.5 font-mono-code text-[11px] border transition-colors cursor-pointer ${
                        type === t.value
                          ? 'bg-[#18181B] text-white border-[#18181B] font-bold'
                          : 'bg-white text-[#18181B] border-[#D4D4D8] hover:border-[#18181B]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="px-3 py-2 bg-[#F4F4F6] border border-[#D4D4D8] font-mono-code text-xs font-bold text-[#52525B]">
                  {EDITABLE_TYPES.find((t) => t.value === type)?.label ?? type.replace('_', ' ')}
                  <span className="block font-normal mt-0.5">Type is fixed while editing.</span>
                </p>
              )}
            </div>
            <div>
              <label htmlFor="q-editor-topic" className={fieldLabel}>
                Topic
              </label>
              <input
                id="q-editor-topic"
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. Kinematics — Graphs"
                className={field}
              />
            </div>
            <div>
              <span className={fieldLabel}>Difficulty</span>
              <CustomSelect
                id="q-editor-difficulty"
                value={difficulty}
                onChange={(val) => setDifficulty(val as DifficultyLevel)}
                options={DIFFICULTY_OPTIONS}
              />
            </div>
          </div>

          <div>
            <label htmlFor="q-editor-text" className={fieldLabel}>
              Question prompt <span className="text-[#B91C1C]">*</span>{' '}
              <span className="font-normal text-[#52525B]">(LaTeX in $…$ is rendered)</span>
            </label>
            <textarea
              id="q-editor-text"
              rows={3}
              value={questionText}
              onChange={(e) => {
                setQuestionText(e.target.value);
                if (formError && e.target.value.trim()) setFormError(null);
              }}
              placeholder="e.g. A car accelerates from rest at $2\,m/s^2$ for $5\,s$. What distance does it cover?"
              className={`${field} resize-y`}
            />
            {questionText.trim() && (
              <div className="mt-2 p-2.5 bg-[#F4F4F6] border border-[#D4D4D8] text-sm">
                <MathText text={questionText} />
              </div>
            )}
          </div>

          {(type === 'mcq_single' || type === 'mcq_multi') && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className={fieldLabel}>
                  Options{' '}
                  <span className="font-normal text-[#52525B]">
                    (tick the correct{' '}
                    {type === 'mcq_single' ? 'one' : 'one or more'})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setOptions((prev) => [...prev, ''])}
                  className="text-xs font-bold text-[#BE185D] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" /> Add option
                </button>
              </div>
              {options.map((opt, i) => {
                const checked =
                  type === 'mcq_single' ? correctSingle === i : correctMulti.includes(i);
                return (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type={type === 'mcq_single' ? 'radio' : 'checkbox'}
                      name="q-editor-correct"
                      checked={checked}
                      onChange={() => {
                        if (type === 'mcq_single') setCorrectSingle(i);
                        else
                          setCorrectMulti((prev) =>
                            prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]
                          );
                      }}
                      aria-label={`Option ${String.fromCharCode(65 + i)} is correct`}
                      className="w-4 h-4 accent-[#BE185D] cursor-pointer shrink-0"
                    />
                    <span className="w-5 font-mono-code text-xs font-bold text-[#52525B] text-right shrink-0">
                      {String.fromCharCode(65 + i)}.
                    </span>
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const val = e.target.value;
                        setOptions((prev) => prev.map((o, idx) => (idx === i ? val : o)));
                      }}
                      className="flex-1 px-3 py-1.5 bg-white border border-[#D4D4D8] text-xs text-[#18181B]"
                    />
                    {options.length > 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOptions((prev) => prev.filter((_, idx) => idx !== i));
                          if (type === 'mcq_single' && correctSingle === i) setCorrectSingle(0);
                          if (type === 'mcq_multi')
                            setCorrectMulti((prev) =>
                              prev.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x))
                            );
                        }}
                        aria-label={`Remove option ${String.fromCharCode(65 + i)}`}
                        className="p-1 text-[#52525B] hover:text-[#B91C1C] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {type === 'true_false' && (
            <div>
              <span className={fieldLabel}>Correct answer</span>
              <div className="grid grid-cols-2 gap-2 max-w-xs">
                {(['True', 'False'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setCorrectTrueFalse(v)}
                    className={`px-3 py-2 border font-mono-code text-xs font-bold cursor-pointer transition-colors ${
                      correctTrueFalse === v
                        ? 'bg-[#18181B] text-white border-[#18181B]'
                        : 'bg-white text-[#18181B] border-[#D4D4D8] hover:border-[#18181B]'
                    }`}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          )}

          {type === 'numerical' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label htmlFor="q-editor-answer" className={fieldLabel}>
                  Correct answer <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  id="q-editor-answer"
                  type="text"
                  value={numericAnswer}
                  onChange={(e) => setNumericAnswer(e.target.value)}
                  placeholder="e.g. 9.8"
                  className={`${field} font-mono-code font-bold`}
                />
              </div>
              <div>
                <label htmlFor="q-editor-tolerance" className={fieldLabel}>
                  Tolerance %
                </label>
                <input
                  id="q-editor-tolerance"
                  type="number"
                  min={1}
                  max={50}
                  value={tolerancePercent}
                  onChange={(e) => setTolerancePercent(Number(e.target.value))}
                  className={`${field} font-mono-code`}
                />
              </div>
              <div>
                <label htmlFor="q-editor-unit" className={fieldLabel}>
                  Unit (optional)
                </label>
                <input
                  id="q-editor-unit"
                  type="text"
                  value={numericUnit}
                  onChange={(e) => setNumericUnit(e.target.value)}
                  placeholder="e.g. m/s^2"
                  className={`${field} font-mono-code`}
                />
              </div>
              <div>
                <label htmlFor="q-editor-decimals" className={fieldLabel}>
                  Decimals (optional)
                </label>
                <input
                  id="q-editor-decimals"
                  type="number"
                  min={0}
                  max={6}
                  value={numericDecimals}
                  onChange={(e) => setNumericDecimals(e.target.value)}
                  className={`${field} font-mono-code`}
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={fieldLabel}>
                Worked solution <span className="text-[#B91C1C]">*</span>{' '}
                <span className="font-normal text-[#52525B]">
                  (every question must show the work)
                </span>
              </span>
              <button
                type="button"
                onClick={() => setSteps((prev) => [...prev, emptyStep()])}
                className="text-xs font-bold text-[#BE185D] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" /> Add step
              </button>
            </div>
            {steps.map((step, i) => (
              <div key={i} className="p-2.5 bg-[#F4F4F6] border border-[#D4D4D8] space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono-code text-[11px] font-bold text-[#52525B] shrink-0">
                    STEP {i + 1}
                  </span>
                  <input
                    type="text"
                    value={step.title}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s, idx) => (idx === i ? { ...s, title: e.target.value } : s))
                      )
                    }
                    placeholder="Step title (e.g. Apply the kinematic equation)"
                    className="flex-1 px-2 py-1 bg-white border border-[#D4D4D8] text-xs font-semibold text-[#18181B]"
                  />
                  {steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label={`Remove step ${i + 1}`}
                      className="p-1 text-[#52525B] hover:text-[#B91C1C] cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={step.formula ?? ''}
                  onChange={(e) =>
                    setSteps((prev) =>
                      prev.map((s, idx) => (idx === i ? { ...s, formula: e.target.value } : s))
                    )
                  }
                  placeholder="Formula (LaTeX, optional) — e.g. v = u + at"
                  className="w-full px-2 py-1 bg-white border border-[#D4D4D8] font-mono-code text-xs text-[#18181B]"
                />
                <textarea
                  rows={2}
                  value={step.explanation}
                  onChange={(e) =>
                    setSteps((prev) =>
                      prev.map((s, idx) => (idx === i ? { ...s, explanation: e.target.value } : s))
                    )
                  }
                  placeholder="Explain this step in words…"
                  className="w-full px-2 py-1 bg-white border border-[#D4D4D8] text-xs text-[#18181B] resize-y"
                />
              </div>
            ))}
          </div>

          <p className="font-mono-code text-[11px] text-[#52525B]">
            Serial {serialPreview} · saved into [{bank.code}] {bank.title}
          </p>
        </div>
      )}
    </ModalDialog>
  );
};
