import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Copy, Check, Clock, Database, ChevronRight } from 'lucide-react';
import type { CodeRunnerSpec } from '../db/database';
import { MathText } from '../components/MathText';
import { ScrollArea } from '../components/ui/scroll-area';
import { tokenizeCode, CODE_TOKEN_CLASS } from '../lib/codeHighlight';

interface CodeRunnerSandboxCardProps {
  spec: CodeRunnerSpec;
}

export const CodeRunnerSandboxCard: React.FC<CodeRunnerSandboxCardProps> = ({ spec }) => {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'code' | 'testCases'>('code');

  const [copyFailed, setCopyFailed] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  /** Only reports "Copied" once the clipboard write has actually succeeded. */
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(spec.code);
      setCopyFailed(false);
      setCopied(true);
    } catch {
      setCopyFailed(true);
      setCopied(false);
    }
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopied(false);
      setCopyFailed(false);
    }, 2000);
  };

  return (
    <div className="border-2 border-ink shadow-tack-3 bg-sheet p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-ink">
          <Terminal className="w-4 h-4 shrink-0" />
          <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
            Reference Code Solution ({spec.language.toUpperCase()})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {spec.timeComplexity && (
            <span className="inline-flex items-center gap-1 font-mono-code text-xs px-2 py-0.5 bg-sheet border border-ink text-ink font-bold">
              <Clock className="w-3 h-3" />
              Time: {spec.timeComplexity}
            </span>
          )}
          {spec.spaceComplexity && (
            <span className="inline-flex items-center gap-1 font-mono-code text-xs px-2 py-0.5 bg-sheet border border-ink text-ink font-bold">
              <Database className="w-3 h-3" />
              Space: {spec.spaceComplexity}
            </span>
          )}
        </div>
      </div>

      {spec.explanation && (
        <p className="text-xs sm:text-sm text-pencil leading-relaxed">
          <MathText text={spec.explanation} />
        </p>
      )}

      {/* Code vs Test Cases Tab bar */}
      <div className="flex items-center justify-between border-b border-hairline">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('code')}
            className={`px-3 py-1 font-mono-code text-xs font-bold border-b-2 cursor-pointer transition-colors ${
              activeTab === 'code'
                ? 'border-ink text-ink bg-sheet'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Verified Code
          </button>
          {spec.testCases && spec.testCases.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('testCases')}
              className={`px-3 py-1 font-mono-code text-xs font-bold border-b-2 cursor-pointer transition-colors ${
                activeTab === 'testCases'
                  ? 'border-ink text-ink bg-sheet'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              Worked Examples ({spec.testCases.length})
            </button>
          )}
        </div>

        {activeTab === 'code' && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="min-h-6 inline-flex items-center gap-1 font-mono-code text-xs text-ink hover:underline cursor-pointer"
          >
            {copied ? (
              <Check className="w-3 h-3" aria-hidden />
            ) : (
              <Copy className="w-3 h-3" aria-hidden />
            )}
            {copyFailed ? 'Copy failed' : copied ? 'Copied' : 'Copy code'}
          </button>
        )}
      </div>

      {/* Tab content */}
      {activeTab === 'code' ? (
        <ScrollArea className="w-full border border-ink bg-booklet">
          <pre className="p-3 text-ink font-mono-code text-xs leading-relaxed">
            <code>
              {tokenizeCode(spec.code, spec.language).map((token, idx) => (
                <span key={idx} className={CODE_TOKEN_CLASS[token.type]}>
                  {token.text}
                </span>
              ))}
            </code>
          </pre>
        </ScrollArea>
      ) : (
        <div className="space-y-2">
          {spec.testCases?.map((tc, idx) => (
            <div
              key={idx}
              className="p-2.5 bg-sheet border border-ink shadow-tack font-mono-code text-xs space-y-1"
            >
              <div className="flex items-center gap-1 text-ink font-bold text-xs">
                <ChevronRight className="w-3 h-3" />
                <span>Example {idx + 1}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-pencil pl-4">
                <div>
                  <span className="text-muted">Input:</span>{' '}
                  <code className="text-ink font-bold">{tc.input}</code>
                </div>
                <div>
                  <span className="text-muted">Expected:</span>{' '}
                  <code className="text-emerald font-bold">{tc.output}</code>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
