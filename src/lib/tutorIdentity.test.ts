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

describe('composer control layout', () => {
  it('keeps attachments and cost estimate on the left and the model settings next to Send on the right', () => {
    const leftCluster = panel.slice(
      panel.indexOf('One row on a phone (attach, cost, model, Send)'),
      panel.indexOf('<ModelPicker')
    );
    expect(leftCluster).toContain('<AttachButton');
    expect(leftCluster).toContain('est.');
    expect(leftCluster).not.toContain('<ModelPicker');
    expect(leftCluster.indexOf('<AttachButton')).toBeLessThan(leftCluster.indexOf('est.'));

    const rightCluster = panel.slice(panel.indexOf('Task 2: the picker'));
    expect(rightCluster).toContain('<ModelPicker');
    /**
     * The trigger must name the selected model. Reported: an icon-only trigger left the student
     * guessing which model was answering, so the picker panel was the only place the choice was
     * visible — and it is closed most of the time.
     */
    expect(rightCluster).not.toContain('iconOnly');
    // Send is inside the right-hand cluster, after the picker.
    expect(rightCluster.indexOf('<ModelPicker')).toBeLessThan(rightCluster.lastIndexOf('Send'));
  });

  it('folds the spend cap into the model settings panel and keeps the cost on the bar', () => {
    // Task 2: spend cap lives inside the model settings menu.
    expect(panel).toContain('panelFooter={');
    expect(panel).toContain('Spend cap');
    expect(panel).toContain('aria-label="Chat spend cap"');
    // The estimate stays on the bar as a readout; the word "est." drops out on a phone to make
    // room for the model name (the sr-only text still says "estimated").
    expect(panel).toContain('estimatedNextTurnUsd.toFixed(3)');
    expect(panel).toContain('<span className="hidden sm:inline"> est.</span>');
    // The old standalone popup menu is gone.
    expect(panel).not.toContain('showSpendCapMenu');
  });

  it('fits attach, cost, model and Send on one row on a phone', () => {
    expect(panel).toContain('flex items-center gap-1.5 sm:justify-between');
    expect(panel).toContain('min-w-0 flex-1 sm:flex-none flex items-center justify-end gap-1.5');
  });

  it('hides the follow-up actions while the touch keyboard is up', () => {
    expect(panel).toContain('pointer-coarse:group-has-[textarea:focus]/composer:hidden');
    expect(panel).toContain('group/composer');
  });

  it('caps the picker panel height and scrolls inside it', () => {
    /**
     * The recommendation section used to render outside the ScrollArea, so a long recommended
     * list grew the panel past the composer and off the bottom of the window.
     */
    expect(picker).toContain('max-h-[min(65dvh,30rem)]');
    expect(picker).toContain('overflow-hidden');

    const scrolled = picker.slice(picker.indexOf('<ScrollArea className="flex-1 min-h-0"'));
    expect(scrolled).toContain('<ModelRecommendationList');
  });

  it('keeps the trigger at one fixed height so the bar never grows', () => {
    expect(picker).toContain("'h-7 px-2.5 bg-white hover:bg-magenta-tint border shadow-tack");
    // The width cap never exceeds the row it sits in, so on a phone the name truncates instead
    // of pushing Send off the edge.
    expect(picker).toContain(
      "iconOnly ? 'w-7 justify-center px-0' : 'w-auto max-w-[min(220px,100%)]'"
    );
  });

  it('keeps the panel inside the viewport instead of clipping it off the right edge', () => {
    /**
     * Reported: the panel hung off the right of the viewport, its border and the last spend-cap
     * chip clipped. A fixed left/right anchor cannot hold here — the trigger sits in a wrapping
     * composer row, so it lands on either side of the bar. The offset is measured instead.
     */
    expect(picker).toContain('setPanelShift');
    expect(picker).toContain('style={panelShift ? { left: panelShift } : undefined}');
    expect(picker).toContain('window.innerWidth - margin - width');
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
    // "Tutor Q" on every student screen: the bank page ("Ask Tutor Q about this bank"), the
    // full-page chat and the reply labels use the full name, so the rail does too (it was the
    // one place that said just "Tutor"). The "Ask" verb stays out of the label.
    expect(workspace).toContain("label: 'Tutor Q'");
    expect(workspace).not.toContain("label: 'Ask Tutor Q'");
  });
});
