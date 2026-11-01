import React, { useState } from 'react';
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

  const handleCopy = () => {
    navigator.clipboard.writeText(spec.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-[#FFFFFF] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[#18181B]">
          <Terminal className="w-4 h-4 shrink-0" />
          <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
            Reference Code Solution ({spec.language.toUpperCase()})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {spec.timeComplexity && (
            <span className="inline-flex items-center gap-1 font-mono-code text-[11px] px-2 py-0.5 bg-white border border-[#18181B] text-[#18181B] font-bold">
              <Clock className="w-3 h-3" />
              Time: {spec.timeComplexity}
            </span>
          )}
          {spec.spaceComplexity && (
            <span className="inline-flex items-center gap-1 font-mono-code text-[11px] px-2 py-0.5 bg-white border border-[#18181B] text-[#18181B] font-bold">
              <Database className="w-3 h-3" />
              Space: {spec.spaceComplexity}
            </span>
          )}
        </div>
      </div>

      {spec.explanation && (
        <p className="text-xs sm:text-sm text-[#3F3F46] leading-relaxed">
          <MathText text={spec.explanation} />
        </p>
      )}

      {/* Code vs Test Cases Tab bar */}
      <div className="flex items-center justify-between border-b border-[#D4D4D8]">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('code')}
            className={`px-3 py-1 font-mono-code text-xs font-bold border-b-2 cursor-pointer transition-colors ${
              activeTab === 'code'
                ? 'border-[#18181B] text-[#18181B] bg-white'
                : 'border-transparent text-[#52525B] hover:text-[#18181B]'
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
                  ? 'border-[#18181B] text-[#18181B] bg-white'
                  : 'border-transparent text-[#52525B] hover:text-[#18181B]'
              }`}
            >
              Worked Examples ({spec.testCases.length})
            </button>
          )}
        </div>

        {activeTab === 'code' && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#18181B] hover:underline cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-[#15803D]" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Copied!' : 'Copy Code'}
          </button>
        )}
      </div>

      {/* Tab content */}
      {activeTab === 'code' ? (
        <ScrollArea className="w-full border border-[#18181B] bg-[#F4F4F6]">
          <pre className="p-3 text-[#18181B] font-mono-code text-xs leading-relaxed">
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
            <div key={idx} className="p-2.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs space-y-1">
              <div className="flex items-center gap-1 text-[#18181B] font-bold text-[11px]">
                <ChevronRight className="w-3 h-3" />
                <span>Example {idx + 1}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#3F3F46] pl-4">
                <div>
                  <span className="text-[#52525B]">Input:</span> <code className="text-[#18181B] font-bold">{tc.input}</code>
                </div>
                <div>
                  <span className="text-[#52525B]">Expected:</span> <code className="text-[#15803D] font-bold">{tc.output}</code>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
