import { useMemo, useState } from 'react';
import { CheckCircle2, FileText, RefreshCw, XCircle } from 'lucide-react';
import { MathText } from './MathText';

const LETTERS = ['A', 'B', 'C', 'D'];

interface Variables {
  r1: number;
  r2: number;
  amps: number;
}

type OptionKind = 'series' | 'byR1' | 'byR2' | 'parallel';
type Result = 'correct' | 'wrong';

interface Choice {
  kind: OptionKind;
  value: number;
}

const WHY_WRONG: Record<Exclude<OptionKind, 'series'>, string> = {
  byR1: 'That divides by R1 alone and ignores R2.',
  byR2: 'That divides by R2 alone and ignores R1.',
  parallel: 'That treats the resistors as parallel. In series the resistances add.'
};

const R1_VALUES = [10, 15, 20, 25, 30, 40, 50];
const R2_VALUES = [10, 20, 30, 40, 60];
const AMP_VALUES = [1, 1.5, 2, 2.5, 3, 4];
const FIRST_ROLL: Variables = { r1: 20, r2: 30, amps: 3 };

const fmt = (n: number) => String(Number(n.toFixed(2)));
const isClean = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-9;
const keyOf = (v: Variables) => `${v.r1}-${v.r2}-${v.amps}`;

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let s = seed * 9301 + 49297;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function choicesFor({ r1, r2, amps }: Variables): Choice[] {
  const vs = amps * (r1 + r2);
  return [
    { kind: 'series', value: amps },
    { kind: 'byR1', value: vs / r1 },
    { kind: 'byR2', value: vs / r2 },
    { kind: 'parallel', value: (vs * (r1 + r2)) / (r1 * r2) }
  ];
}

/** New numbers that have not appeared yet, with a whole-number source voltage and tidy wrong answers. */
function rollVariables(previous: Variables[]): Variables {
  const seen = new Set(previous.map(keyOf));
  for (let attempt = 0; attempt < 120; attempt++) {
    const v: Variables = { r1: pick(R1_VALUES), r2: pick(R2_VALUES), amps: pick(AMP_VALUES) };
    if (v.r1 === v.r2 || seen.has(keyOf(v))) continue;
    if (!Number.isInteger(v.amps * (v.r1 + v.r2))) continue;
    if (!choicesFor(v).every((c) => isClean(c.value))) continue;
    return v;
  }
  return { r1: 10, r2: 40, amps: 2 };
}

function Bubble({ letter, filled }: { letter: string; filled: boolean }) {
  return (
    <span
      className={`w-6 h-4 rounded-full border font-mono-code text-[10px] font-bold flex items-center justify-center transition-colors ${
        filled
          ? 'bg-[#BE185D] border-[#BE185D] text-white'
          : 'bg-white border-[#3F3F46]/60 text-[#3F3F46]'
      }`}
    >
      {letter}
    </span>
  );
}

/**
 * Landing-page demonstration of the product's core loop: answer, see the working, roll new numbers.
 * Everything runs in the browser with synthetic data and nothing is saved.
 */
export function SampleSheet() {
  const [history, setHistory] = useState<Variables[]>([FIRST_ROLL]);
  const [selected, setSelected] = useState<number | null>(null);
  const [results, setResults] = useState<Record<number, Result>>({});

  const attemptIndex = history.length - 1;
  const vars = history[attemptIndex];
  const choices = useMemo(
    () => seededShuffle(choicesFor(vars), attemptIndex + 1),
    [vars, attemptIndex]
  );

  const vs = vars.amps * (vars.r1 + vars.r2);
  const req = vars.r1 + vars.r2;
  const chosen = selected === null ? null : choices[selected];
  const isCorrect = chosen?.kind === 'series';
  const revealed = chosen !== null;

  const correctCount = Object.values(results).filter((r) => r === 'correct').length;
  const answeredCount = Object.keys(results).length;

  const handlePick = (idx: number) => {
    if (revealed) return;
    setSelected(idx);
    setResults((prev) => ({
      ...prev,
      [attemptIndex]: choices[idx].kind === 'series' ? 'correct' : 'wrong'
    }));
  };

  const handleRoll = () => {
    setSelected(null);
    setHistory((prev) => [...prev, rollVariables(prev)]);
  };

  const ledger = history
    .map((v, i) => ({ v, i }))
    .reverse()
    .slice(0, 5);

  return (
    <section
      aria-label="Interactive sample question"
      className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] text-left grid lg:grid-cols-[minmax(0,1fr)_19rem]"
    >
      {/* Question sheet */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 sm:px-5 py-3 bg-[#18181B] text-[#F4F4F6] border-b border-[#18181B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <FileText className="w-3.5 h-3.5" />
            </span>
            <span className="h-5 inline-flex items-center px-2 bg-[#BE185D] text-white font-mono-code text-[10px] font-bold">
              SAMPLE
            </span>
            <span className="font-serif-exam font-bold truncate">Series circuits</span>
          </div>
          <span className="font-mono-code text-[11px] text-[#E4E4E7]">
            Demo question · Nothing is saved
          </span>
        </div>

        <div className="px-4 sm:px-5 py-2.5 bg-[#FFFBEB] border-b border-[#B45309] flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div
            key={attemptIndex}
            className="roll-in flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-code text-xs font-bold text-[#B45309]"
          >
            <span>R1 = {vars.r1} Ω</span>
            <span>R2 = {vars.r2} Ω</span>
            <span>Vs = {fmt(vs)} V</span>
          </div>
          <button
            type="button"
            onClick={handleRoll}
            className="h-8 px-3 bg-white hover:bg-[#FFFBEB] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#B45309] inline-flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Roll new numbers
          </button>
        </div>

        <div className="px-4 sm:px-5 pt-5 pb-5 space-y-4">
          <p className="font-serif-exam text-lg sm:text-xl leading-relaxed text-[#18181B]">
            <MathText
              text={`A $${vars.r1}\\,\\Omega$ resistor and a $${vars.r2}\\,\\Omega$ resistor are connected in series across a $${fmt(
                vs
              )}\\,\\text{V}$ source. What current flows through the circuit?`}
            />
          </p>

          <div role="group" aria-label="Answer choices" className="space-y-2">
            {choices.map((choice, idx) => {
              const isPicked = selected === idx;
              const showCorrect = revealed && choice.kind === 'series';
              const showWrong = revealed && isPicked && choice.kind !== 'series';
              return (
                <button
                  key={`${attemptIndex}-${choice.kind}`}
                  type="button"
                  aria-pressed={isPicked}
                  disabled={revealed}
                  onClick={() => handlePick(idx)}
                  className={`w-full text-left px-3.5 py-3 border flex items-center gap-3.5 transition-colors ${
                    revealed ? 'cursor-default' : 'cursor-pointer'
                  } ${
                    showCorrect
                      ? 'bg-[#F0FDF4] border-[#15803D]'
                      : showWrong
                      ? 'bg-[#FEF2F2] border-[#B91C1C]'
                      : isPicked
                      ? 'bg-[#FDF2F8] border-[#BE185D]'
                      : revealed
                      ? 'bg-[#F4F4F6] border-[#D4D4D8] opacity-70'
                      : 'bg-[#F4F4F6] border-[#D4D4D8] hover:border-[#18181B]'
                  }`}
                >
                  <span
                    className={`w-8 h-6 rounded-full border-2 font-mono-code text-xs font-bold flex items-center justify-center shrink-0 transition-colors ${
                      isPicked
                        ? 'bg-[#BE185D] border-[#BE185D] text-white'
                        : 'bg-white border-[#3F3F46] text-[#3F3F46]'
                    }`}
                  >
                    {LETTERS[idx]}
                  </span>
                  <span className="text-[#18181B]">
                    <MathText text={`$${fmt(choice.value)}\\,\\text{A}$`} />
                  </span>
                </button>
              );
            })}
          </div>

          <div
            className={`grid motion-safe:transition-[grid-template-rows] motion-safe:duration-300 motion-safe:ease-out ${
              revealed ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            }`}
            aria-live="polite"
          >
            <div className="overflow-hidden">
              {revealed && chosen && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-start gap-2">
                    {isCorrect ? (
                      <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0" />
                    ) : (
                      <XCircle className="w-5 h-5 text-[#B91C1C] shrink-0" />
                    )}
                    <p
                      className={`text-sm font-bold ${
                        isCorrect ? 'text-[#15803D]' : 'text-[#B91C1C]'
                      }`}
                    >
                      {isCorrect
                        ? 'Correct. Here is the working.'
                        : `Not quite. ${WHY_WRONG[chosen.kind as Exclude<OptionKind, 'series'>]}`}
                    </p>
                  </div>
                  <div className="p-3.5 bg-white border border-[#D4D4D8] space-y-1.5">
                    <p className="font-mono-code text-xs font-bold">Step 1. Add the resistances</p>
                    <div className="px-3 py-1.5 bg-[#F4F4F6] border border-[#D4D4D8] text-sm overflow-hidden">
                      <MathText
                        text={`$R_{eq} = R_1 + R_2 = ${vars.r1} + ${vars.r2} = ${req}\\,\\Omega$`}
                      />
                    </div>
                  </div>
                  <div className="p-3.5 bg-white border border-[#D4D4D8] space-y-1.5">
                    <p className="font-mono-code text-xs font-bold">Step 2. Apply Ohm&apos;s law</p>
                    <div className="px-3 py-1.5 bg-[#F4F4F6] border border-[#D4D4D8] text-sm overflow-hidden">
                      <MathText
                        text={`$I = \\dfrac{V_s}{R_{eq}} = \\dfrac{${fmt(vs)}}{${req}} = ${fmt(
                          vars.amps
                        )}\\,\\text{A}$`}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRoll}
                    className="h-9 px-4 bg-[#18181B] hover:bg-[#3F3F46] text-white font-mono-code text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#F472B6]" />
                    Try it again with new numbers
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Answer sheet rail */}
      <aside
        aria-label="Answer sheet"
        className="border-t lg:border-t-0 lg:border-l border-[#18181B] bg-[#F4F4F6] flex flex-col"
      >
        <div className="px-4 py-2.5 bg-[#E4E4E7] border-b border-[#D4D4D8] flex items-center justify-between">
          <span className="font-mono-code text-xs font-bold">
            Answer sheet ({selected !== null ? 1 : 0}/1)
          </span>
        </div>
        <div className="px-4 py-3 bg-white border-b border-[#D4D4D8] flex items-center justify-between">
          <span className="font-mono-code text-xs font-bold text-[#BE185D]">01.</span>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {LETTERS.map((letter, idx) => (
              <Bubble key={letter} letter={letter} filled={selected === idx} />
            ))}
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#E4E4E7] border-b border-[#D4D4D8]">
          <p className="text-xs font-bold">Same question, every attempt</p>
        </div>
        <ul className="bg-white divide-y divide-[#D4D4D8] border-b border-[#D4D4D8]" aria-label="Attempts so far">
          {ledger.map(({ v, i }) => {
            const result = results[i];
            const current = i === attemptIndex;
            return (
              <li
                key={i}
                className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                  current ? 'bg-[#FDF2F8]' : ''
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold">
                    Attempt {i + 1}
                    {current && <span className="ml-1.5 font-normal text-[#52525B]">now</span>}
                  </p>
                  <p className="font-mono-code text-[11px] text-[#B45309] truncate">
                    {v.r1} Ω · {v.r2} Ω · {fmt(v.amps * (v.r1 + v.r2))} V
                  </p>
                </div>
                {result === 'correct' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" aria-label="Correct" />
                ) : result === 'wrong' ? (
                  <XCircle className="w-4 h-4 text-[#B91C1C] shrink-0" aria-label="Incorrect" />
                ) : (
                  <span className="w-4 text-center text-[#52525B]" aria-label="Not answered">
                    –
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="px-4 py-2.5 bg-white border-b border-[#D4D4D8] font-mono-code text-xs font-semibold text-[#3F3F46]">
          {answeredCount === 0
            ? 'No attempts answered yet'
            : `${correctCount} of ${answeredCount} correct`}
        </div>
        <div className="flex-1 px-4 py-4 text-sm text-[#3F3F46] leading-relaxed space-y-2">
          <p className="font-bold text-[#18181B]">Try it</p>
          <p>Pick an answer to see the working. Then roll new numbers and answer the same question again.</p>
          <p>Every attempt gets a new set of values, so a repeat is a fresh problem.</p>
        </div>
      </aside>
    </section>
  );
}
