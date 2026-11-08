import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, PlusCircle, X } from 'lucide-react';
import {
  db,
  type DifficultyLevel,
  type QuestionBankRecord,
  type QuestionRecord,
  type MatchingPair,
  type QuestionType,
  type RubricKeyword,
  type SolutionStep
} from '../db/database';
import { normalizeQuestionRecord, validateQuestionRecord } from '../lib/questionQuality';
import { parseNumericAnswer } from '../lib/answerMatching';
import { MathText } from './MathText';
import { Button, ConfirmModal, ModalDialog } from './ui';
import { CustomSelect } from './ui/CustomSelect';
import {
  multiCorrectAnswers,
  percentToTolerance,
  singleCorrectAnswer
} from '../lib/questionEditorDraft';
import { enumLabel } from '../lib/labels';
import { scriptAttrs } from '../lib/lang';
import { cn } from '../lib/utils';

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
  { value: 'numerical', label: 'Numerical answer' },
  { value: 'fill_blank', label: 'Fill in the blank' },
  { value: 'matching', label: 'Matching pairs' },
  { value: 'short_answer', label: 'Short answer' }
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
  const isParametric = Boolean(
    question && (question.type === 'parametric' || question.parametricSpec)
  );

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
  const [fillAnswers, setFillAnswers] = useState('');
  const [pairs, setPairs] = useState<MatchingPair[]>([
    { left: '', right: '' },
    { left: '', right: '' }
  ]);
  const [rubric, setRubric] = useState<RubricKeyword[]>([{ keyword: '', synonyms: [], weight: 1 }]);
  const [minKeywords, setMinKeywords] = useState('');
  const [wordLimit, setWordLimit] = useState('');
  const [modelAnswer, setModelAnswer] = useState('');
  const [steps, setSteps] = useState<SolutionStep[]>([emptyStep()]);
  const [formError, setFormError] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  /**
   * Snapshot of the form as it was loaded. `'pending'` marks "loaded, baseline not yet captured";
   * the capture effect below runs after React has applied the loaded values.
   */
  const [baseline, setBaseline] = useState<string | null>(null);

  // Re-seed the form each time the modal opens for a different question.
  useEffect(() => {
    if (!open) {
      setBaseline(null);
      return;
    }
    setFormError(null);
    setIssues([]);
    setBaseline('pending');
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
      setFillAnswers('');
      setPairs([
        { left: '', right: '' },
        { left: '', right: '' }
      ]);
      setRubric([{ keyword: '', synonyms: [], weight: 1 }]);
      setMinKeywords('');
      setWordLimit('');
      setModelAnswer('');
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
    } else if (question.type === 'fill_blank') {
      const variants = Array.isArray(answer) ? answer : [String(answer ?? '')];
      setFillAnswers(variants.filter(Boolean).join('\n'));
      setTolerancePercent(Math.round((question.tolerance ?? 0.02) * 100));
    } else if (question.type === 'matching') {
      setPairs(
        question.pairs && question.pairs.length > 0
          ? question.pairs.map((p) => ({ ...p }))
          : [
              { left: '', right: '' },
              { left: '', right: '' }
            ]
      );
    } else if (question.type === 'short_answer') {
      setModelAnswer(Array.isArray(answer) ? answer.join('\n') : String(answer ?? ''));
      setRubric(
        question.rubric && question.rubric.length > 0
          ? question.rubric.map((r) => ({ ...r, synonyms: r.synonyms ? [...r.synonyms] : [] }))
          : [{ keyword: '', synonyms: [], weight: 1 }]
      );
      setMinKeywords(question.minKeywords !== undefined ? String(question.minKeywords) : '');
      setWordLimit(question.wordLimit !== undefined ? String(question.wordLimit) : '');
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

  const snapshot = JSON.stringify({
    type,
    topic,
    difficulty,
    questionText,
    options,
    correctSingle,
    correctMulti,
    correctTrueFalse,
    numericAnswer,
    tolerancePercent,
    numericUnit,
    numericDecimals,
    fillAnswers,
    pairs,
    rubric,
    minKeywords,
    wordLimit,
    modelAnswer,
    steps
  });
  useEffect(() => {
    if (open && baseline === 'pending') setBaseline(snapshot);
  }, [open, baseline, snapshot]);
  const isDirty = baseline !== null && baseline !== 'pending' && baseline !== snapshot;

  /** Escape, backdrop and the close button all come through here, so unsaved edits are protected. */
  const requestClose = () => {
    if (isDirty && !isParametric) setDiscardOpen(true);
    else onClose();
  };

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
      correctAnswer = singleCorrectAnswer(options, correctSingle);
    } else if (type === 'mcq_multi') {
      correctAnswer = multiCorrectAnswers(options, correctMulti);
    } else if (type === 'true_false') {
      correctAnswer = correctTrueFalse;
    } else if (type === 'fill_blank') {
      const variants = fillAnswers
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      correctAnswer = variants.length <= 1 ? (variants[0] ?? '') : variants;
      tolerance = percentToTolerance(tolerancePercent);
    } else if (type === 'matching') {
      correctAnswer = pairs.map((p) => p.right.trim()).filter(Boolean);
    } else if (type === 'short_answer') {
      correctAnswer = modelAnswer.trim();
    } else {
      correctAnswer = numericAnswer.trim();
      tolerance = percentToTolerance(tolerancePercent);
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
      pairs: type === 'matching' ? pairs.filter((p) => p.left.trim() && p.right.trim()) : undefined,
      rubric:
        type === 'short_answer'
          ? rubric
              .map((r) => ({
                keyword: r.keyword.trim(),
                synonyms: (r.synonyms ?? []).map((s) => s.trim()).filter(Boolean),
                weight: r.weight || 1
              }))
              .filter((r) => r.keyword)
          : undefined,
      minKeywords: type === 'short_answer' && minKeywords.trim() ? Number(minKeywords) : undefined,
      wordLimit: type === 'short_answer' && wordLimit.trim() ? Number(wordLimit) : undefined,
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
    if (type === 'mcq_single' && !draft.correctAnswer) {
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
    if (type === 'fill_blank') {
      const variants = fillAnswers
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (variants.length === 0) {
        setFormError('Add at least one accepted answer (one variant per line).');
        return;
      }
    }
    if (type === 'matching') {
      const kept = pairs.filter((p) => p.left.trim() && p.right.trim());
      if (kept.length < 2) {
        setFormError('A matching question needs at least two complete pairs.');
        return;
      }
    }
    if (type === 'short_answer') {
      if (!rubric.some((r) => r.keyword.trim())) {
        setFormError('Add at least one rubric keyword so the answer can be marked offline.');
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
      // Editing text/options must never touch attempt stats: take the FRESH
      // persisted stats (an exam can finalize while this modal is open) instead
      // of whatever snapshot the form was seeded with.
      await db.transaction('rw', db.questions, async () => {
        const fresh = await db.questions.get(normalized.id);
        await db.questions.put({ ...normalized, stats: fresh?.stats ?? normalized.stats });
      });
      onSaved(normalized, isNew);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  // The same label and field styles as the bank's edit form: sentence-case labels 8 px above
  // the field (never tiny uppercase mono), and 16 px text on phones so iOS does not zoom in.
  const fieldLabel = 'block mb-2 text-sm font-bold text-ink';
  const field = 'w-full px-3.5 py-2.5 bg-white border border-ink text-base sm:text-sm text-ink';
  /** Textareas get 16 px padding (DESIGN.md). */
  const textArea = cn(field, 'px-4 py-3 resize-y');
  /** A label that shares its row with an "Add …" button; the row's spacing replaces mb-2. */
  const rowLabel = cn(fieldLabel, 'mb-0');
  /** Inputs inside a row (options, pairs, rubric, steps): same type size, less padding. */
  const rowField =
    'min-w-0 px-2.5 py-2 bg-white border border-hairline text-base sm:text-sm text-ink';
  /** "Add option" style text buttons: a 44 px target on phones. */
  const addButton =
    'min-h-11 sm:min-h-6 text-sm font-bold text-magenta hover:underline inline-flex items-center gap-1 cursor-pointer';
  /** Icon-only remove buttons. */
  const removeButton =
    'min-h-11 min-w-11 sm:min-h-6 sm:min-w-6 p-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer shrink-0';

  return (
    <>
      <ModalDialog
        open={open}
        onClose={requestClose}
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
            <Button variant="secondary" onClick={requestClose} className="hover:bg-booklet">
              Close
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={requestClose} className="hover:bg-booklet">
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
          <div
            role="alert"
            className="p-2.5 bg-crimson-tint border border-crimson text-sm font-semibold text-crimson space-y-1"
          >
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
            {/* Neutral, not amber: this is information, there is nothing to do here. */}
            <div className="p-3 bg-booklet border border-hairline text-sm text-ink leading-relaxed">
              <strong>Parametric templates are managed by the compiler.</strong> Their numbers are
              regenerated from the variable ranges and the answer is worked out from the formula, so
              editing them by hand would quietly break grading. To change the mathematics, recompile
              the bank or edit the template through the compiler.
            </div>
            <div className="p-3 bg-booklet border border-hairline space-y-2">
              <MathText text={question?.questionText ?? ''} />
              {question?.parametricSpec && (
                <dl className="font-mono-code text-xs text-muted space-y-1">
                  {Object.entries(question.parametricSpec.variables).map(([name, range]) => (
                    <div key={name}>
                      <dt className="inline font-bold text-ink">{name}</dt>
                      <dd className="inline">
                        : {range.min}–{range.max} step {range.step}
                        {range.unit ? ` ${range.unit}` : ''}
                      </dd>
                    </div>
                  ))}
                  <div>
                    <dt className="inline font-bold text-ink">answer</dt>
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
                        aria-pressed={type === t.value}
                        className={`min-h-11 sm:min-h-8 inline-flex items-center justify-center px-2 py-1.5 text-xs border transition-colors cursor-pointer ${
                          type === t.value
                            ? 'bg-ink text-white border-ink font-bold'
                            : 'bg-white text-ink border-hairline hover:border-ink'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="px-3 py-2 bg-booklet border border-hairline text-sm font-bold text-pencil">
                    {EDITABLE_TYPES.find((t) => t.value === type)?.label ?? enumLabel(type)}
                    <span className="block font-normal text-muted mt-0.5">
                      Type is fixed while editing.
                    </span>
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
                  aria-label="Topic"
                  placeholder="e.g. Kinematics — Graphs"
                  {...scriptAttrs(topic)}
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
                Question prompt <span className="text-crimson">*</span>{' '}
                <span className="font-normal text-muted">(LaTeX in $…$ is rendered)</span>
              </label>
              <textarea
                id="q-editor-text"
                rows={3}
                value={questionText}
                onChange={(e) => {
                  setQuestionText(e.target.value);
                  if (formError && e.target.value.trim()) setFormError(null);
                }}
                aria-label="Question prompt"
                placeholder={
                  type === 'fill_blank'
                    ? 'e.g. The SI unit of force is [[blank]].'
                    : 'e.g. A car accelerates from rest at $2\\,m/s^2$ for $5\\,s$. What distance does it cover?'
                }
                {...scriptAttrs(questionText)}
                className={textArea}
              />
              {questionText.trim() && (
                <div className="mt-2 p-2.5 bg-booklet border border-hairline text-sm">
                  <MathText text={questionText} />
                </div>
              )}
            </div>

            {(type === 'mcq_single' || type === 'mcq_multi') && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className={rowLabel}>
                    Options{' '}
                    <span className="font-normal text-muted">
                      (tick the correct {type === 'mcq_single' ? 'one' : 'one or more'})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => [...prev, ''])}
                    className={addButton}
                  >
                    <PlusCircle className="w-3.5 h-3.5" /> Add option
                  </button>
                </div>
                {options.map((opt, i) => {
                  const checked =
                    type === 'mcq_single' ? correctSingle === i : correctMulti.includes(i);
                  return (
                    <div key={i} className="flex items-center gap-1.5 sm:gap-2">
                      {/* The 16 px box sits in a 44 px target on phones (24 px on desktop). */}
                      <label className="min-h-11 min-w-11 sm:min-h-6 sm:min-w-6 inline-flex items-center justify-center cursor-pointer shrink-0">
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
                          className="w-4 h-4 accent-magenta cursor-pointer"
                        />
                      </label>
                      <span className="w-5 font-mono-code text-xs font-bold text-muted text-right shrink-0">
                        {String.fromCharCode(65 + i)}.
                      </span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const val = e.target.value;
                          setOptions((prev) => prev.map((o, idx) => (idx === i ? val : o)));
                        }}
                        aria-label={`Option ${String.fromCharCode(65 + i)} text`}
                        {...scriptAttrs(opt)}
                        className={cn(rowField, 'flex-1')}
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
                          className={removeButton}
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
                      aria-pressed={correctTrueFalse === v}
                      className={`min-h-11 sm:min-h-0 px-3 py-2 border text-sm font-bold cursor-pointer transition-colors ${
                        correctTrueFalse === v
                          ? 'bg-ink text-white border-ink'
                          : 'bg-white text-ink border-hairline hover:border-ink'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {type === 'fill_blank' && (
              <div className="space-y-2">
                <label htmlFor="q-editor-fill" className={fieldLabel}>
                  Accepted answers <span className="text-crimson">*</span>{' '}
                  <span className="font-normal text-muted">
                    (one variant per line; spelling counts)
                  </span>
                </label>
                <textarea
                  id="q-editor-fill"
                  rows={3}
                  value={fillAnswers}
                  onChange={(e) => setFillAnswers(e.target.value)}
                  placeholder={'newton\nN'}
                  {...scriptAttrs(fillAnswers)}
                  className={cn(textArea, 'font-mono-code')}
                />
              </div>
            )}

            {type === 'matching' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className={rowLabel}>
                    Pairs <span className="text-crimson">*</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setPairs((prev) => [...prev, { left: '', right: '' }])}
                    className={addButton}
                  >
                    <PlusCircle className="w-3.5 h-3.5" /> Add pair
                  </button>
                </div>
                {pairs.map((pair, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={pair.left}
                      onChange={(e) =>
                        setPairs((prev) =>
                          prev.map((p, idx) => (idx === i ? { ...p, left: e.target.value } : p))
                        )
                      }
                      aria-label={`Pair ${i + 1} left`}
                      placeholder="Left"
                      {...scriptAttrs(pair.left)}
                      className={cn(rowField, 'flex-1')}
                    />
                    <span className="font-mono-code text-xs text-muted">→</span>
                    <input
                      type="text"
                      value={pair.right}
                      onChange={(e) =>
                        setPairs((prev) =>
                          prev.map((p, idx) => (idx === i ? { ...p, right: e.target.value } : p))
                        )
                      }
                      aria-label={`Pair ${i + 1} right`}
                      placeholder="Right"
                      {...scriptAttrs(pair.right)}
                      className={cn(rowField, 'flex-1')}
                    />
                    {pairs.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setPairs((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remove pair ${i + 1}`}
                        className={removeButton}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {type === 'short_answer' && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="q-editor-model" className={fieldLabel}>
                    Model answer (shown in review)
                  </label>
                  <textarea
                    id="q-editor-model"
                    rows={2}
                    value={modelAnswer}
                    onChange={(e) => setModelAnswer(e.target.value)}
                    {...scriptAttrs(modelAnswer)}
                    className={textArea}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="q-editor-minkw" className={fieldLabel}>
                      Min keywords
                    </label>
                    <input
                      id="q-editor-minkw"
                      type="number"
                      min={0}
                      value={minKeywords}
                      onChange={(e) => setMinKeywords(e.target.value)}
                      className={field}
                    />
                  </div>
                  <div>
                    <label htmlFor="q-editor-words" className={fieldLabel}>
                      Word limit
                    </label>
                    <input
                      id="q-editor-words"
                      type="number"
                      min={0}
                      value={wordLimit}
                      onChange={(e) => setWordLimit(e.target.value)}
                      className={field}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <span className={rowLabel}>
                      Rubric keywords <span className="text-crimson">*</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setRubric((prev) => [...prev, { keyword: '', synonyms: [], weight: 1 }])
                      }
                      className={addButton}
                    >
                      <PlusCircle className="w-3.5 h-3.5" /> Add keyword
                    </button>
                  </div>
                  {rubric.map((row, i) => (
                    <div key={i} className="grid grid-cols-6 gap-2">
                      <input
                        type="text"
                        value={row.keyword}
                        onChange={(e) =>
                          setRubric((prev) =>
                            prev.map((r, idx) =>
                              idx === i ? { ...r, keyword: e.target.value } : r
                            )
                          )
                        }
                        aria-label={`Keyword ${i + 1}`}
                        placeholder="Keyword"
                        {...scriptAttrs(row.keyword)}
                        className={cn(rowField, 'col-span-2 px-2')}
                      />
                      <input
                        type="text"
                        value={(row.synonyms ?? []).join(', ')}
                        onChange={(e) =>
                          setRubric((prev) =>
                            prev.map((r, idx) =>
                              idx === i
                                ? {
                                    ...r,
                                    synonyms: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean)
                                  }
                                : r
                            )
                          )
                        }
                        aria-label={`Synonyms for keyword ${i + 1}`}
                        placeholder="Synonyms"
                        {...scriptAttrs((row.synonyms ?? []).join(' '))}
                        className={cn(rowField, 'col-span-3 px-2')}
                      />
                      <input
                        type="number"
                        min={1}
                        value={row.weight}
                        onChange={(e) =>
                          setRubric((prev) =>
                            prev.map((r, idx) =>
                              idx === i ? { ...r, weight: Number(e.target.value) || 1 } : r
                            )
                          )
                        }
                        aria-label={`Weight for keyword ${i + 1}`}
                        className={cn(rowField, 'col-span-1 px-2 font-mono-code')}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {type === 'numerical' && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="q-editor-answer" className={fieldLabel}>
                    Correct answer <span className="text-crimson">*</span>
                  </label>
                  <input
                    id="q-editor-answer"
                    type="text"
                    value={numericAnswer}
                    onChange={(e) => setNumericAnswer(e.target.value)}
                    aria-label="Correct numerical answer"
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
                    aria-label="Unit"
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
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <span className={rowLabel}>
                  Worked solution <span className="text-crimson">*</span>{' '}
                  <span className="font-normal text-muted">
                    (every question must show the work)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setSteps((prev) => [...prev, emptyStep()])}
                  className={addButton}
                >
                  <PlusCircle className="w-3.5 h-3.5" /> Add step
                </button>
              </div>
              {steps.map((step, i) => (
                <div key={i} className="p-2.5 bg-booklet border border-hairline space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-pencil shrink-0">Step {i + 1}</span>
                    <input
                      type="text"
                      value={step.title}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((s, idx) => (idx === i ? { ...s, title: e.target.value } : s))
                        )
                      }
                      aria-label={`Step ${i + 1} title`}
                      placeholder="Step title (e.g. Apply the kinematic equation)"
                      {...scriptAttrs(step.title)}
                      className={cn(rowField, 'flex-1 font-semibold')}
                    />
                    {steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSteps((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remove step ${i + 1}`}
                        className={removeButton}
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
                    aria-label={`Step ${i + 1} formula`}
                    placeholder="Formula (LaTeX, optional) — e.g. v = u + at"
                    className={cn(rowField, 'w-full font-mono-code')}
                  />
                  <textarea
                    rows={2}
                    value={step.explanation}
                    onChange={(e) =>
                      setSteps((prev) =>
                        prev.map((s, idx) =>
                          idx === i ? { ...s, explanation: e.target.value } : s
                        )
                      )
                    }
                    aria-label={`Step ${i + 1} explanation`}
                    placeholder="Explain this step in words…"
                    {...scriptAttrs(step.explanation)}
                    className={cn(rowField, 'w-full px-3 py-2.5 resize-y')}
                  />
                </div>
              ))}
            </div>

            <p className="text-xs text-muted break-words">
              Serial <span className="font-mono-code">{serialPreview}</span> · saved into{' '}
              <span className="font-mono-code">{bank.code}</span>{' '}
              <span {...scriptAttrs(bank.title)}>{bank.title}</span>
            </p>
          </div>
        )}
      </ModalDialog>
      <ConfirmModal
        open={discardOpen}
        title="Discard your changes?"
        description="This question has unsaved edits. Discarding closes the editor and the changes are lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        variant="danger"
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  );
};
