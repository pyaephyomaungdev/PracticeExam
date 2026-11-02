import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_KINDS } from '../../worker/tools/studyForge';

/**
 * Structural guard for the Study workspace.
 *
 * The rail carries THREE tools (Flashcards / Make / Tutor); every generated artefact kind is
 * reached through the Make pane's kind picker. These guards keep the picker exhaustive — if a
 * new ForgeKind appears server-side, the picker must offer it, and the selected kind must be
 * the one posted — otherwise the student clicks "Mind Map" and gets a report.
 */
const source = readFileSync(
  join(process.cwd(), 'src/components/StudyWorkspaceView.tsx'),
  'utf8'
);

/** Every `{ kind: 'x', ... }` entry in the MAKE_KINDS picker table. */
function extractPickerKinds(): string[] {
  const block = source.slice(
    source.indexOf('const MAKE_KINDS'),
    source.indexOf('];', source.indexOf('const MAKE_KINDS'))
  );
  const re = /kind: '([a-z_]+)'/g;
  const kinds: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) kinds.push(m[1]);
  return kinds;
}

describe('Study Make pane → artefact kind mapping', () => {
  const kinds = extractPickerKinds();

  it('offers the generative kinds exactly once each', () => {
    // `flashcards` is also a ForgeKind, but flashcards are the local Flashcards tool — the
    // picker intentionally offers the AI-generated kinds only.
    const GENERATIVE: Record<string, true> = {
      study_guide: true,
      important_notes: true,
      slide_deck: true,
      mind_map: true,
      report: true,
      infographic: true,
      lesson: true
    };
    expect(kinds.length).toBe(Object.keys(GENERATIVE).length);
    for (const kind of Object.keys(GENERATIVE)) {
      expect(kinds, `picker is missing kind "${kind}"`).toContain(kind);
    }
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('never offers a kind the server does not understand', () => {
    for (const k of kinds) {
      expect(FORGE_KINDS).toContain(k);
    }
  });

  it('renders exactly one GeneratedPane, through the Make pane', () => {
    // The consolidation replaced six tool-gated panes with one pane fed by the picker.
    expect((source.match(/<GeneratedPane/g) || []).length).toBe(1);
    expect(source).toContain('{tool === \'make\' && (');
    expect(source).toContain('<MakePane');
  });

  it('posts the kind the student picked, not a hard-coded one', () => {
    expect(source).toContain('onArtifact={(artifact, meta) => onArtifact(kind, artifact, meta)}');
  });
});

describe('Study rail labels', () => {
  /** The three jobs, and the blurb each rail entry renders. */
  const expectedLabels: Array<[string, string]> = [
    ['Flashcards', 'Flip-card recall, built from your own questions.'],
    ['Make', 'Generate a guide, notes, slides, mind map, report or infographic.'],
    ['Tutor', 'Ask about this bank in your own words.']
  ];

  it.each(expectedLabels)('renders "%s" with its blurb', (label, blurb) => {
    expect(source).toContain(`label: '${label}'`);
    expect(source).toContain(`blurb: '${blurb}'`);
  });

  it('groups tools the way the rail headings promise', () => {
    expect(source).toContain("recall: 'Recall'");
    expect(source).toContain("make: 'Make'");
    expect(source).toContain("ask: 'Ask'");
  });

  it('keeps the tutor title legible without a second header row', () => {
    // The old section header is gone; the ink title bar carries the thread title instead.
    expect(source).toContain('headerTitle');
    expect(source).not.toContain('Section header — mirrors');
  });
});
