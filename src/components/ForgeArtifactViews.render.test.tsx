import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForgeArtifactView } from './ForgeArtifactViews';
import type { ForgeArtifact } from '../../worker/tools/studyForge';

/**
 * Regression test for a real failure: the API returned a complete `study_guide` artefact but the
 * screen rendered blank, because the renderer switch had no case for that kind and fell through to
 * `default: return null`. This renders the exact payload shape the server produces.
 */
const studyGuide: ForgeArtifact = {
  kind: 'study_guide',
  title: 'MATH 1201 - နောက်ဆုံးစာမေးပွဲအတွက် လေ့လာမှုလမ်းညွှန်',
  markdown: [
    '## ဤစာမေးပွဲက ဘာကိုစစ်ဆေးမလဲ',
    '',
    'ဤစာမေးပွဲသည် ဖန်ရှင်များ၏ domain နှင့် range ကို စစ်ဆေးမည်။',
    '',
    '## မှတ်ထားရမည့်ဖော်မြူလာများ',
    '',
    '*   **Quadratic Vertex:** $x_v = -\\frac{b}{2a}$',
    '*   **Slope:** $m = \\frac{y_2 - y_1}{x_2 - x_1}$',
    '',
    '### ဖြေရှင်းပြီးသားဥပမာ',
    '',
    '1.  Square root ကန့်သတ်ချက်: $x \\ge -4$',
    '2.  ပိုင်းခြေ $x \\ne 2$'
  ].join('\n')
};

describe('ForgeArtifactView renders a study guide', () => {
  const html = renderToStaticMarkup(<ForgeArtifactView artifact={studyGuide} />);

  it('renders content instead of returning null', () => {
    expect(html.length).toBeGreaterThan(200);
  });

  it('renders the Burmese body text', () => {
    expect(html).toContain('ဤစာမေးပွဲသည်');
    expect(html).toContain('မှတ်ထားရမည့်ဖော်မြူလာများ');
  });

  it('does not leak raw markdown heading markers', () => {
    expect(html).not.toContain('## ');
    expect(html).not.toContain('### ');
  });

  it('renders bullets as list items', () => {
    expect(html).toContain('<ul');
    expect(html).toContain('<li');
  });

  it('renders numbered steps as an ordered list', () => {
    expect(html).toContain('<ol');
  });

  it('renders KaTeX for the dollar-delimited maths', () => {
    expect(html).toContain('katex');
  });
});

describe('ForgeArtifactView covers every kind', () => {
  const minimal: Record<string, ForgeArtifact> = {
    slide_deck: { kind: 'slide_deck', title: 'D', slides: [{ title: 'S', bullets: ['b'] }] },
    mind_map: {
      kind: 'mind_map',
      title: 'M',
      nodes: [
        { id: 'root', label: 'R', level: 0 },
        { id: 'a', label: 'A', level: 1 }
      ],
      edges: [{ from: 'root', to: 'a' }]
    },
    report: { kind: 'report', title: 'R', markdown: '## Heading\n\nBody text that is long enough.' },
    study_guide: studyGuide,
    flashcards: { kind: 'flashcards', title: 'F', cards: [{ front: 'Q', back: 'A' }] },
    infographic: {
      kind: 'infographic',
      title: 'I',
      stats: [{ label: 'L', value: 'V' }],
      sections: [{ heading: 'H', body: 'B' }]
    },
    important_notes: {
      kind: 'important_notes',
      title: 'N',
      stats: [{ label: 'L', value: 'V' }],
      sections: [{ heading: 'H', body: 'B' }]
    }
  };

  it.each(Object.keys(minimal))('renders "%s" with visible output', (kind) => {
    const out = renderToStaticMarkup(<ForgeArtifactView artifact={minimal[kind]} />);
    expect(out.length).toBeGreaterThan(10);
  });
});

/* -------------------------------------------------------------------------- */
/* Per-kind content assertions                                                */
/* -------------------------------------------------------------------------- */

/**
 * The blank `study_guide` bug produced *some* markup — it returned null, so a length check alone
 * would not have caught a regression in a renderer that draws a frame but no content. These tests
 * assert the actual words and structures a student must see, per artefact kind.
 */
describe('each artefact renders its own content', () => {
  it('slide deck shows slide titles, bullets and notes', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'slide_deck',
          title: 'Deck',
          slides: [
            { title: 'Faraday Law', bullets: ['Flux changes', 'EMF induced'], notes: 'Say this slowly.' },
            { title: 'Summary', bullets: ['Revise Lenz'] }
          ]
        }}
      />
    );
    expect(html).toContain('Faraday Law');
    expect(html).toContain('Flux changes');
    expect(html).toContain('Say this slowly.');
    expect(html).toContain('SLIDE 1');
    expect(html).toContain('SLIDE 2');
  });

  it('mind map draws an SVG with every node label and an edge', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'mind_map',
          title: 'Physics',
          nodes: [
            { id: 'root', label: 'Mechanics', level: 0 },
            { id: 'a', label: 'Work-Energy', level: 1 },
            { id: 'b', label: 'Momentum', level: 1 }
          ],
          edges: [
            { from: 'root', to: 'a' },
            { from: 'root', to: 'b' }
          ]
        }}
      />
    );
    expect(html).toContain('<svg');
    expect(html).toContain('Mechanics');
    expect(html).toContain('Work-Energy');
    expect(html).toContain('Momentum');
    expect((html.match(/<line/g) || []).length).toBe(2);
    expect((html.match(/<rect/g) || []).length).toBe(3);
  });

  it('report renders headings, bullets and ordered steps', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'report',
          title: 'Report',
          markdown:
            '## Overview\n\nIntro paragraph.\n\n### Detail\n\n* alpha\n* beta\n\n1. first\n2. second'
        }}
      />
    );
    expect(html).toContain('Overview');
    expect(html).toContain('alpha');
    expect(html).toContain('second');
    expect(html).toContain('<ul');
    expect(html).toContain('<ol');
  });

  it('flashcards render front and back text', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'flashcards',
          title: 'Cards',
          cards: [
            { front: 'What is EMF?', back: 'Induced voltage', topic: 'Induction' },
            { front: 'State Lenz law', back: 'Opposes change' }
          ]
        }}
      />
    );
    expect(html).toContain('What is EMF?');
    expect(html).toContain('Induced voltage');
    expect(html).toContain('State Lenz law');
    expect(html).toContain('Induction');
  });

  it('infographic renders stats and sections', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'infographic',
          title: 'Info',
          stats: [{ label: 'Net work', value: '1820 J', detail: 'from 6 to 20 m/s' }],
          sections: [{ heading: 'Why zero', body: 'Isothermal means dT = 0.' }]
        }}
      />
    );
    expect(html).toContain('Net work');
    expect(html).toContain('1820 J');
    expect(html).toContain('Why zero');
    expect(html).toContain('Isothermal means');
  });

  it('important notes renders through the same block layout', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'important_notes',
          title: 'Notes',
          stats: [{ label: 'x_v', value: '-b/2a' }],
          sections: [{ heading: 'Watch out', body: 'Do not cancel before factoring.' }]
        }}
      />
    );
    expect(html).toContain('x_v');
    expect(html).toContain('Watch out');
    expect(html).toContain('Do not cancel');
  });

  it('renders nothing (null) only for an unknown kind', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView artifact={{ kind: 'unknown_kind' as any, title: 'x' } as any} />
    );
    expect(html).toBe('');
  });
});
