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
const source = readFileSync(join(process.cwd(), 'src/components/StudyWorkspaceView.tsx'), 'utf8');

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
    expect(source).toContain("{tool === 'make' && (");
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
    // "Tutor Q" on every student screen: the bank page and the full-page chat already used it.
    ['Tutor Q', 'Ask about this bank in your own words.']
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

  it('keeps the tutor title legible: the conversation bar wraps it above the transcript', () => {
    // The title bar names the tool, so its height never depends on a (Myanmar) thread title.
    expect(source).toContain('const conversationTitle =');
    expect(source).not.toContain('headerTitle');
    expect(source).not.toContain('Section header — mirrors');
  });

  it('lists the tools the same way in every tool, so the rail never changes shape', () => {
    // One list: the tutor used to get one-line rows and the other tools icon cards.
    expect(source.match(/\{grouped\.map\(/g)).toHaveLength(1);
    expect(source).not.toContain('Tutor is open: the tools collapse');
  });

  it('puts the resize handle on the rail border instead of in a 6px gap beside it', () => {
    expect(source).toContain('hidden lg:block w-0 shrink-0 cursor-col-resize');
    expect(source).not.toMatch(/hidden lg:block w-1\.5 shrink-0 cursor-col-resize/);
  });
});

describe('flashcard flow: answer first, then grade', () => {
  const pane = source.slice(
    source.indexOf('const FlashcardsPane'),
    source.indexOf('const MAKE_KINDS')
  );

  it('shows "Show answer" until the card is flipped, and the grades only after', () => {
    // Reported at 390 px: "I knew this" sat under the card before the answer was visible.
    expect(pane).toContain('Show answer');
    expect(pane).toMatch(/\{flipped \? \(\s*<div className="flex items-stretch gap-2\.5">/);
    const gradeStart = pane.indexOf('{flipped ? (');
    const gradeBlock = pane.slice(gradeStart, pane.indexOf('Show answer', gradeStart));
    expect(gradeBlock).toContain('gradeCard(false)');
    expect(gradeBlock).toContain('gradeCard(true)');
    expect(gradeBlock).toContain('Not yet');
    expect(gradeBlock).toContain('I knew this');
  });

  it('gives touch screens a tap hint and keeps the Space hint for keyboards', () => {
    expect(pane).toContain('Tap the card to see the answer');
    expect(pane).toContain('pointer-coarse:hidden');
    expect(pane).not.toContain('Tap card or press');
  });

  it('keeps card labels at 12 px or more and in sentence case', () => {
    expect(pane).not.toContain('text-caption');
    expect(pane).not.toContain('text-micro');
    expect(pane).not.toContain('RECALL THE ANSWER');
    expect(pane).not.toContain('VERIFIED ANSWER');
  });

  it('does not replace the card text with an aria-label (label-content-name-mismatch)', () => {
    expect(pane).not.toContain("aria-label={flipped ? 'Show the prompt again'");
    // Visible "Previous" is part of the "Previous card" name.
    expect(pane).toContain('<span className="hidden sm:inline">Previous</span>');
  });

  it('wraps Myanmar topic names instead of truncating them', () => {
    expect(pane).toContain('{...scriptAttrs(current.topic)}');
    expect(pane).not.toContain('uppercase truncate max-w-[60%]');
  });
});

describe('study page landmarks and saved material', () => {
  it('gives the page one h1: the open tool, which wraps', () => {
    expect(source).toMatch(/<h1[^>]*>\s*\{activeTool\.label\}\s*<\/h1>/);
    expect(source).not.toContain('font-serif-exam font-bold text-base text-ink truncate');
  });

  it('is slim on a phone: a back arrow leads one row, the badge and tool icon wait for sm', () => {
    expect(source).toContain('aria-label="Back to bank"');
    expect(source).toContain('sm:hidden h-11 w-11');
    expect(source).toContain('hidden sm:inline-flex h-8 items-center');
  });

  it('reloads every kind the Make pane offers, interactive lessons included', () => {
    expect(source).toContain('const kinds: ForgeKind[] = MAKE_KINDS.map((k) => k.kind);');
  });

  it("the bank page's Study Forge saves and reloads its own artefacts", () => {
    // Bank-page generations used to live only in component state and vanished on close.
    const forge = readFileSync(join(process.cwd(), 'src/components/ForgeStudioPanel.tsx'), 'utf8');
    expect(forge).toContain("import { loadArtifact, saveArtifact } from '../lib/artifactStore';");
    expect(forge).toContain('await loadArtifact(bankId, id)');
    expect(forge).toMatch(/saveArtifact\(\{\s*bankId,\s*kind: requestedKind,/);
    // Props stay backward compatible for BankView's mount.
    expect(forge).toContain('export const ForgeStudioPanel: React.FC<ForgeStudioPanelProps>');
  });

  it('the Study Room host sees the memory-storage warning when the server reports it', () => {
    const room = readFileSync(join(process.cwd(), 'src/components/StudyRoomPanel.tsx'), 'utf8');
    expect(room).toContain("storage === 'memory'");
    // Whitespace-tolerant: Prettier rewraps JSX text.
    expect(room.replace(/\s+/g, ' ')).toContain(
      'On this server, some classmates may not be able to join. If someone can&apos;t, share the bank as a file instead.'
    );
    // Wrong code, password and full room each get a plain next step.
    expect(room).toContain('No open room has the code');
    expect(room).toContain('This room is full (');
    expect(room).toContain('This room needs a password. Ask the host for it');
  });
});
