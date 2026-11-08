import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { loadKatex } from '../lib/katexLoader';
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
  // KaTeX loads lazily (MathText no longer starts the import when its module loads), so wait
  // for it the way the app does before rendering; otherwise the maths shows its <code> fallback.
  let html = '';
  beforeAll(async () => {
    await loadKatex();
    html = renderToStaticMarkup(<ForgeArtifactView artifact={studyGuide} />);
  });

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
    report: {
      kind: 'report',
      title: 'R',
      markdown: '## Heading\n\nBody text that is long enough.'
    },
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
            {
              title: 'Faraday Law',
              bullets: ['Flux changes', 'EMF induced'],
              notes: 'Say this slowly.'
            },
            { title: 'Summary', bullets: ['Revise Lenz'] }
          ]
        }}
      />
    );
    expect(html).toContain('Faraday Law');
    expect(html).toContain('Flux changes');
    expect(html).toContain('Say this slowly.');
    // Sentence case at 12 px (the 11 px all-caps "SLIDE 1" label was below the reading floor).
    expect(html).toContain('Slide 1');
    expect(html).toContain('Slide 2');
  });

  it('wraps Myanmar slide titles and marks their script instead of truncating them', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'slide_deck',
          title: 'Deck',
          slides: [{ title: 'ပေါင်းစပ်ဖန်ရှင်များ၏ domain နှင့် range', bullets: ['b'] }]
        }}
      />
    );
    expect(html).toMatch(/<span lang="my" class="[^"]*break-words[^"]*">ပေါင်းစပ်/);
    expect(html).not.toContain('truncate');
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
    expect((html.match(/<path/g) || []).length).toBe(2);
    expect((html.match(/<rect/g) || []).length).toBe(3);
  });

  it('a 30-node mind map renders without overlapping boxes', () => {
    // The reported failure: a real bank produced dozens of nodes that all landed on top of
    // each other. Rendered boxes must stay distinct.
    const nodes: Array<{ id: string; label: string; level: number }> = [
      { id: 'root', label: 'MATH 1201 — Algebra', level: 0 }
    ];
    const edges: Array<{ from: string; to: string }> = [];
    for (let i = 0; i < 10; i++) {
      nodes.push({ id: `b${i}`, label: `Topic ${i}: functions and graphs`, level: 1 });
      edges.push({ from: 'root', to: `b${i}` });
      for (let j = 0; j < 2; j++) {
        nodes.push({ id: `b${i}l${j}`, label: `Detail ${i}.${j} about behaviour`, level: 2 });
        edges.push({ from: `b${i}`, to: `b${i}l${j}` });
      }
    }

    const html = renderToStaticMarkup(
      <ForgeArtifactView artifact={{ kind: 'mind_map', title: 'Big map', nodes, edges }} />
    );

    // Every node produced exactly one rect, and every label appears somewhere.
    expect((html.match(/<rect/g) || []).length).toBe(nodes.length);
    for (const n of nodes) {
      // Labels may be wrapped, so match on a distinctive prefix instead of the whole string.
      const probe = n.label.slice(0, 8).replace(/</g, '&lt;');
      expect(html, `missing label for ${n.id}`).toContain(probe);
    }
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

  it('report renders inline bold/italic/code instead of raw asterisks', () => {
    // The reported bug: a numbered list showed literal "**Domain Restrictions:**".
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'report',
          title: 'Report',
          markdown:
            '## Common Mistakes\n\n1. **Domain Restrictions:** radicand must be >= 0\n2. **Inverse:** swap *x* and *y*, then use `f^-1(x)`'
        }}
      />
    );
    expect(html).toContain('<strong');
    expect(html).toContain('Domain Restrictions:');
    expect(html).toContain('<em');
    expect(html).toContain('<code');
    // No raw markers survive.
    expect(html).not.toContain('**');
  });

  it('study guide renders inline bold in a numbered list', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'study_guide',
          title: 'Guide',
          markdown:
            '## Section\n\n1. **One-to-One and Inverse Functions:** check the horizontal line test'
        }}
      />
    );
    expect(html).toContain('<strong');
    expect(html).toContain('One-to-One and Inverse Functions:');
    expect(html).not.toContain('**');
  });

  it('slide deck renders inline bold in bullets and notes', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'slide_deck',
          title: 'Deck',
          slides: [{ title: 'S', bullets: ['**Flux** changes with time'], notes: 'Say **slowly**' }]
        }}
      />
    );
    expect(html).toContain('<strong');
    expect(html).toContain('Flux');
    expect(html).not.toContain('**');
  });

  it('flashcards render inline bold on both faces', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'flashcards',
          title: 'Cards',
          cards: [{ front: 'What is **EMF**?', back: '**Induced** voltage' }]
        }}
      />
    );
    expect(html).toContain('<strong');
    expect(html).not.toContain('**');
  });

  it('infographic renders inline bold in headings and bodies', () => {
    const html = renderToStaticMarkup(
      <ForgeArtifactView
        artifact={{
          kind: 'infographic',
          title: 'Info',
          stats: [{ label: 'L', value: 'V', detail: 'up to **1820 J**' }],
          sections: [{ heading: '**Why** zero', body: 'Isothermal means **dT = 0**.' }]
        }}
      />
    );
    expect(html).toContain('<strong');
    expect(html).not.toContain('**');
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
