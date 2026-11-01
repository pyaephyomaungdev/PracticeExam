import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_KINDS } from '../../worker/tools/studyForge';

/**
 * Structural guard for the Study rail.
 *
 * Each rail label must post the artefact kind its wording promises. A copy-paste slip here would
 * send `kind: 'report'` when the student clicked "Mind Map" — the button would look right and the
 * output would be wrong, which is the hardest kind of bug to notice in review.
 */
const source = readFileSync(
  join(process.cwd(), 'src/components/StudyWorkspaceView.tsx'),
  'utf8'
);

/** Every `<GeneratedPane ... kind="x"` block, with the tool id that renders it. */
function extractKindBindings(): Array<{ tool: string; kind: string }> {
  const bindings: Array<{ tool: string; kind: string }> = [];
  // Match: {tool === 'x' && ( <GeneratedPane ... kind="y" ... />
  const re = /\{tool === '([a-z_]+)' && \(\s*<GeneratedPane[\s\S]*?kind="([a-z_]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    bindings.push({ tool: m[1], kind: m[2] });
  }
  return bindings;
}

const EXPECTED: Record<string, string> = {
  guide: 'study_guide',
  notes: 'important_notes',
  slide_deck: 'slide_deck',
  mind_map: 'mind_map',
  report: 'report',
  infographic: 'infographic'
};

describe('Study rail → artefact kind mapping', () => {
  const bindings = extractKindBindings();

  it('finds a binding for every generated tool', () => {
    expect(bindings.length).toBe(Object.keys(EXPECTED).length);
  });

  it.each(Object.entries(EXPECTED))('tool "%s" posts kind "%s"', (tool, kind) => {
    const found = bindings.find((b) => b.tool === tool);
    expect(found, `no GeneratedPane bound to tool "${tool}"`).toBeTruthy();
    expect(found!.kind).toBe(kind);
  });

  it('never posts a kind the server does not understand', () => {
    for (const b of bindings) {
      expect(FORGE_KINDS).toContain(b.kind);
    }
  });

  it('binds each tool exactly once (no duplicate panels)', () => {
    const tools = bindings.map((b) => b.tool);
    expect(new Set(tools).size).toBe(tools.length);
  });
});

describe('Study rail labels', () => {
  /** Label/blurb pairs the rail actually renders. */
  const expectedLabels: Array<[string, string]> = [
    ['Study Guide', 'A structured revision guide for this bank.'],
    ['Important Notes', 'The formulas and traps that cost marks.'],
    ['Slide Deck', 'A presentable deck with speaker notes.'],
    ['Mind Map', 'The topic graph, from the centre outward.'],
    ['Report', 'A written study report with a checklist.'],
    ['Infographic', 'Key numbers on a one-pager.'],
    ['Ask Tutor Q', 'Ask about this bank in your own words.']
  ];

  it.each(expectedLabels)('renders "%s" with its blurb', (label, blurb) => {
    expect(source).toContain(`label: '${label}'`);
    expect(source).toContain(`blurb: '${blurb}'`);
  });

  it('groups tools the way the rail headings promise', () => {
    // Revision / Make / Ask groupings must exist so the rail reads as sections, not a flat list.
    expect(source).toContain("guides: 'Revision'");
    expect(source).toContain("artefacts: 'Make'");
    expect(source).toContain("ask: 'Ask'");
  });
});
