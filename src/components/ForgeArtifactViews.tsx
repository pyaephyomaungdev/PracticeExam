import React from 'react';
import type {
  ForgeArtifact,
  FlashcardArtifact,
  InfographicArtifact,
  MindMapArtifact,
  ReportArtifact,
  SlideDeckArtifact
} from '../../worker/tools/studyForge';
import { MathText } from './MathText';

/**
 * Renders a Study Forge artefact.
 *
 * Everything here is structured data drawn with React — no innerHTML, no model-supplied SVG —
 * so a bad model response can produce an empty card but never inject markup.
 */

/* -------------------------------------------------------------------------- */
/* Slide deck                                                                 */
/* -------------------------------------------------------------------------- */

export const SlideDeckView: React.FC<{ artifact: SlideDeckArtifact }> = ({ artifact }) => (
  <div className="space-y-2">
    {artifact.slides.map((slide, idx) => (
      <div key={idx} className="border border-[#18181B] bg-white">
        <div className="px-3 py-2 bg-[#E4E4E7] border-b border-[#18181B] flex items-center justify-between gap-2">
          <span className="font-mono-code text-[10px] font-bold text-[#52525B]">
            SLIDE {idx + 1}
          </span>
          <span className="font-serif-exam text-sm font-bold text-[#18181B] truncate">
            {slide.title}
          </span>
        </div>
        <div className="px-3 py-2.5 space-y-1.5">
          <ul className="space-y-1 pl-4 list-disc marker:text-[#BE185D]">
            {slide.bullets.map((b, i) => (
              <li key={i} className="text-[13px] text-[#18181B] leading-relaxed">
                <MathText text={b} />
              </li>
            ))}
          </ul>
          {slide.notes && (
            <p className="pt-1.5 border-t border-[#E4E4E7] text-[11px] text-[#52525B] italic leading-relaxed">
              <MathText text={slide.notes} />
            </p>
          )}
        </div>
      </div>
    ))}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Mind map                                                                   */
/* -------------------------------------------------------------------------- */

export const MindMapView: React.FC<{ artifact: MindMapArtifact }> = ({ artifact }) => {
  const { nodes, edges } = artifact;

  // Deterministic radial layout: root centred, branches on a circle, leaves fanned behind them.
  const width = 720;
  const height = 460;
  const cx = width / 2;
  const cy = height / 2;

  const root = nodes.find((n) => n.level === 0) ?? nodes[0];
  const branches = nodes.filter((n) => n !== root && n.level <= 1);
  const leaves = nodes.filter((n) => n !== root && n.level > 1);

  const positions = new Map<string, { x: number; y: number }>();
  positions.set(root.id, { x: cx, y: cy });

  const branchRadius = 118;
  branches.forEach((b, i) => {
    const angle = (i / Math.max(branches.length, 1)) * Math.PI * 2 - Math.PI / 2;
    positions.set(b.id, {
      x: cx + Math.cos(angle) * branchRadius,
      y: cy + Math.sin(angle) * branchRadius * 0.78
    });
  });

  // Group leaves by their branch so they fan outward from it.
  const leavesByParent = new Map<string, typeof leaves>();
  for (const leaf of leaves) {
    const parent = edges.find((e) => e.to === leaf.id)?.from ?? root.id;
    const list = leavesByParent.get(parent) ?? [];
    list.push(leaf);
    leavesByParent.set(parent, list);
  }
  for (const [parentId, group] of leavesByParent) {
    const parent = positions.get(parentId) ?? { x: cx, y: cy };
    const angle0 = Math.atan2(parent.y - cy, parent.x - cx);
    group.forEach((leaf, i) => {
      const spread = 0.55;
      const offset = group.length === 1 ? 0 : (i / (group.length - 1) - 0.5) * spread;
      const radius = 92;
      positions.set(leaf.id, {
        x: parent.x + Math.cos(angle0 + offset) * radius,
        y: parent.y + Math.sin(angle0 + offset) * radius * 0.9
      });
    });
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div className="border border-[#18181B] bg-white overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full min-w-[560px] h-auto"
        role="img"
        aria-label={`Mind map: ${artifact.title}`}
      >
        {edges.map((e, i) => {
          const a = positions.get(e.from);
          const b = positions.get(e.to);
          if (!a || !b) return null;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#A1A1AA"
              strokeWidth={1.5}
            />
          );
        })}
        {nodes.map((n) => {
          const pos = positions.get(n.id);
          if (!pos) return null;
          const isRoot = n.id === root.id;
          const isBranch = nodeById.get(n.id)?.level === 1;
          const label = n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label;
          const boxW = isRoot ? 160 : isBranch ? 130 : 118;
          const boxH = isRoot ? 44 : 34;
          return (
            <g key={n.id}>
              <rect
                x={pos.x - boxW / 2}
                y={pos.y - boxH / 2}
                width={boxW}
                height={boxH}
                fill={isRoot ? '#BE185D' : isBranch ? '#FDF2F8' : '#F4F4F6'}
                stroke={isRoot ? '#BE185D' : isBranch ? '#BE185D' : '#A1A1AA'}
                strokeWidth={1}
              />
              <text
                x={pos.x}
                y={pos.y + 4}
                textAnchor="middle"
                fontSize={isRoot ? 12 : 10.5}
                fontWeight={isRoot || isBranch ? 700 : 400}
                fill={isRoot ? '#FFFFFF' : '#18181B'}
                fontFamily="Atkinson Hyperlegible, sans-serif"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Report (Markdown-lite)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Renders the small Markdown subset the forge prompt asks for: `##`/`###` headings, bullets,
 * and paragraphs. Unknown syntax is shown as plain text rather than silently dropped.
 */
export const ReportView: React.FC<{ artifact: ReportArtifact }> = ({ artifact }) => {
  const blocks = artifact.markdown.split(/\n{2,}/);

  return (
    <div className="border border-[#18181B] bg-white p-4 sm:p-5 space-y-3">
      {blocks.map((block, i) => {
        const trimmed = block.trim();
        if (!trimmed) return null;
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={i} className="font-serif-exam text-sm font-bold text-[#18181B] pt-1">
              <MathText text={trimmed.slice(4)} />
            </h4>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={i}
              className="font-serif-exam text-base font-bold text-[#18181B] pb-1 border-b border-[#D4D4D8]"
            >
              <MathText text={trimmed.slice(3)} />
            </h3>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h2 key={i} className="font-serif-exam text-lg font-bold text-[#18181B]">
              <MathText text={trimmed.slice(2)} />
            </h2>
          );
        }
        if (/^[-*]\s/m.test(trimmed)) {
          const items = trimmed
            .split('\n')
            .map((l) => l.replace(/^[-*]\s+/, '').trim())
            .filter(Boolean);
          return (
            <ul key={i} className="space-y-1 pl-4 list-disc marker:text-[#BE185D]">
              {items.map((item, j) => (
                <li key={j} className="text-[13px] text-[#18181B] leading-relaxed">
                  <MathText text={item} />
                </li>
              ))}
            </ul>
          );
        }
        if (/^\d+\.\s/m.test(trimmed)) {
          const items = trimmed
            .split('\n')
            .map((l) => l.replace(/^\d+\.\s+/, '').trim())
            .filter(Boolean);
          return (
            <ol key={i} className="space-y-1 pl-5 list-decimal marker:text-[#BE185D]">
              {items.map((item, j) => (
                <li key={j} className="text-[13px] text-[#18181B] leading-relaxed">
                  <MathText text={item} />
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={i} className="text-[13px] text-[#18181B] leading-relaxed">
            <MathText text={trimmed} />
          </p>
        );
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                 */
/* -------------------------------------------------------------------------- */

export const FlashcardsView: React.FC<{ artifact: FlashcardArtifact }> = ({ artifact }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
    {artifact.cards.map((card, i) => (
      <div key={i} className="border border-[#18181B] bg-white flex flex-col">
        <div className="px-3 py-2 border-b border-[#D4D4D8] bg-[#F4F4F6] space-y-1">
          {card.topic && (
            <span className="font-mono-code text-[9px] font-bold text-[#BE185D] uppercase">
              {card.topic}
            </span>
          )}
          <div className="text-[13px] font-semibold text-[#18181B] leading-snug">
            <MathText text={card.front} />
          </div>
        </div>
        <div className="px-3 py-2 flex-1">
          <div className="text-[12px] text-[#3F3F46] leading-relaxed">
            <MathText text={card.back} />
          </div>
        </div>
      </div>
    ))}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Infographic                                                                */
/* -------------------------------------------------------------------------- */

export const InfographicView: React.FC<{ artifact: InfographicArtifact }> = ({ artifact }) => (
  <div className="space-y-3">
    {artifact.stats.length > 0 && (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {artifact.stats.map((stat, i) => (
          <div key={i} className="border border-[#BE185D] bg-[#FDF2F8] p-3 space-y-1">
            <div className="font-mono-code text-[10px] font-bold text-[#9D174D] uppercase leading-tight">
              {stat.label}
            </div>
            <div className="font-serif-exam text-lg font-bold text-[#18181B] leading-tight break-words">
              <MathText text={stat.value} />
            </div>
            {stat.detail && (
              <div className="text-[11px] text-[#52525B] leading-snug">
                <MathText text={stat.detail} />
              </div>
            )}
          </div>
        ))}
      </div>
    )}

    {artifact.sections.length > 0 && (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {artifact.sections.map((sec, i) => (
          <div key={i} className="border border-[#18181B] bg-white p-3 space-y-1">
            <div className="font-serif-exam text-sm font-bold text-[#18181B]">
              <MathText text={sec.heading} />
            </div>
            <div className="text-[12px] text-[#3F3F46] leading-relaxed">
              <MathText text={sec.body} />
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Dispatcher                                                                 */
/* -------------------------------------------------------------------------- */

export const ForgeArtifactView: React.FC<{ artifact: ForgeArtifact }> = ({ artifact }) => {
  switch (artifact.kind) {
    case 'slide_deck':
      return <SlideDeckView artifact={artifact} />;
    case 'mind_map':
      return <MindMapView artifact={artifact} />;
    // A study guide is a report with a different prompt, so it shares the Markdown renderer.
    case 'report':
    case 'study_guide':
      return <ReportView artifact={artifact} />;
    case 'flashcards':
      return <FlashcardsView artifact={artifact} />;
    case 'infographic':
      return <InfographicView artifact={artifact} />;
    case 'important_notes':
      return <InfographicView artifact={{ ...artifact, kind: 'infographic' }} />;
    default:
      return null;
  }
};
