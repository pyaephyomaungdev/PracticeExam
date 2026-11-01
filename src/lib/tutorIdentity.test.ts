import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatContext, formatPrice } from '../components/ui/ModelPicker';

/**
 * The model list used to spell capabilities out in words ("1.0M ctx", "$0.30 in / $2.50 out",
 * "VISION"), which pushed three badges' worth of text into every row. They are now icon-led with a
 * short label, so these formatters are what the student actually reads.
 */
describe('formatContext', () => {
  it('renders millions with a single decimal, dropping a trailing zero', () => {
    expect(formatContext(1_048_576)).toBe('1M');
    expect(formatContext(2_000_000)).toBe('2M');
    expect(formatContext(1_500_000)).toBe('1.5M');
  });

  it('renders thousands with a k suffix', () => {
    expect(formatContext(128_000)).toBe('128k');
    expect(formatContext(32_768)).toBe('33k');
  });

  it('leaves tiny windows as a plain number rather than showing "0k"', () => {
    expect(formatContext(512)).toBe('512');
  });
});

describe('formatPrice', () => {
  it('says Free for a zero price', () => {
    expect(formatPrice(0)).toBe('Free');
  });

  it('uses two decimals for normal prices', () => {
    expect(formatPrice(0.3)).toBe('$0.30');
    expect(formatPrice(2.5)).toBe('$2.50');
    expect(formatPrice(15)).toBe('$15.00');
  });

  it('keeps four decimals for sub-cent prices so they do not read as $0.00', () => {
    // A cheap model rendered as "$0.00" looks free and misleads the student.
    expect(formatPrice(0.001)).toBe('$0.0010');
    expect(formatPrice(0.009)).toBe('$0.0090');
  });
});

/* -------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* -------------------------------------------------------------------------- */

const read = (relative: string) => readFileSync(join(process.cwd(), relative), 'utf8');
const picker = read('src/components/ui/ModelPicker.tsx');
const panel = read('src/components/StudyChatPanel.tsx');

describe('model capability badges', () => {
  it('renders capabilities through the icon component, not raw text badges', () => {
    expect(picker).toContain('CapabilityBadge');
    expect(picker).toContain('ModelCapabilities');
  });

  it('no longer prints the old text-only labels in the list', () => {
    expect(picker).not.toContain('M ctx');
    expect(picker).not.toContain('k ctx');
    expect(picker).not.toContain(' in / $');
  });

  it('explains each badge in a tooltip', () => {
    expect(picker).toContain('title="Vision: can read images you paste or attach"');
    expect(picker).toMatch(/Context window:/);
  });

  it('offers a Vision filter so image-capable models are easy to find', () => {
    expect(picker).toContain("{ id: 'vision', label: 'Vision' }");
    expect(picker).toContain("if (tab === 'vision') return m.supportsVision;");
  });
});

describe('vision gating in the composer', () => {
  it('resolves vision support from the catalog when the model changes', () => {
    expect(panel).toContain('resolveModelInfoAsync');
    expect(panel).toContain('modelSupportsVision');
    expect(panel).toMatch(/\[model\]/);
  });

  it('refuses images but still accepts documents on a text-only model', () => {
    expect(panel).toContain('const hasImages = files.some((f) => isImageFile(f));');
    expect(panel).toContain('files.filter((f) => !isImageFile(f))');
  });

  it('explains the refusal instead of failing silently', () => {
    expect(panel).toContain('This model cannot read images.');
  });

  it('drops a pending image when the model stops supporting vision', () => {
    expect(panel).toContain('if (visionEnabled !== false) return;');
    expect(panel).toContain("prev.filter((a) => a.kind !== 'image')");
  });

  it('tells the file picker to offer documents only', () => {
    expect(panel).toContain('acceptsImages={visionEnabled !== false}');
  });
});

describe('tutor identity', () => {
  const identity = read('src/lib/tutorIdentity.ts');

  it('defines the name once', () => {
    expect(identity).toContain("export const TUTOR_NAME = 'Tutor Q';");
    expect(identity).toContain("export const TUTOR_SPEAKER = 'TUTOR Q';");
  });

  it('the panel labels replies with the shared name', () => {
    expect(panel).toContain('TUTOR_SPEAKER');
    expect(panel).toContain('STUDENT_SPEAKER');
  });

  it('the system prompt introduces the model by that name', () => {
    const worker = read('worker/tools/studyChat.ts');
    expect(worker).toContain('You are **Tutor Q**');
    expect(worker).toContain('Your name is Tutor Q.');
  });

  it('the rail entry names the tutor', () => {
    const workspace = read('src/components/StudyWorkspaceView.tsx');
    // Renamed from "Ask Tutor Q" — the "Q" was unexplained jargon to a first-timer.
    expect(workspace).toContain("label: 'Tutor'");
  });
});
