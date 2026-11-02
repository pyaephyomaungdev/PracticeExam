import { describe, expect, it } from 'vitest';
import {
  buildForgeSystemPrompt,
  buildForgeUserPrompt,
  sanitizeForgeRequest,
  validateForgeArtifact,
  FORGE_KINDS,
  FORGE_LIMITS
} from './studyForge';
import { HttpError } from './guards';

const baseReq = {
  kind: 'slide_deck',
  bankTitle: 'Mechanics Final',
  outputLanguage: 'en',
  questions: [
    {
      topic: 'Work-Energy',
      questionText: 'A sled accelerates from 6 to 20 m/s. Find net work.',
      correctAnswer: '1820',
      steps: [{ title: 'Theorem', explanation: 'W = ΔKE' }]
    }
  ]
};

describe('sanitizeForgeRequest', () => {
  it('accepts each supported artefact kind', () => {
    for (const kind of FORGE_KINDS) {
      const out = sanitizeForgeRequest({ ...baseReq, kind });
      expect(out.kind).toBe(kind);
    }
  });

  it('rejects an unknown artefact kind', () => {
    expect(() => sanitizeForgeRequest({ ...baseReq, kind: 'podcast' })).toThrow(HttpError);
  });

  it('requires at least one question', () => {
    expect(() => sanitizeForgeRequest({ ...baseReq, questions: [] })).toThrow(HttpError);
  });

  it('drops questions with no text', () => {
    const out = sanitizeForgeRequest({
      ...baseReq,
      questions: [{ topic: 'x', questionText: '   ' }, baseReq.questions[0]]
    });
    expect(out.questions).toHaveLength(1);
  });

  it('caps the number of source questions', () => {
    const many = Array.from({ length: 100 }, (_, i) => ({
      topic: 't',
      questionText: `q${i}`
    }));
    const out = sanitizeForgeRequest({ ...baseReq, questions: many });
    expect(out.questions.length).toBe(FORGE_LIMITS.maxQuestions);
  });

  it('clamps long focus instructions', () => {
    const out = sanitizeForgeRequest({ ...baseReq, focus: 'x'.repeat(5000) });
    expect(out.focus!.length).toBe(FORGE_LIMITS.maxFocusChars);
  });
});

describe('buildForgeSystemPrompt', () => {
  it('requests strict JSON and forbids HTML for every kind', () => {
    for (const kind of FORGE_KINDS) {
      const prompt = buildForgeSystemPrompt(
        sanitizeForgeRequest({ ...baseReq, kind })
      );
      expect(prompt).toContain('STRICT JSON');
      expect(prompt.toLowerCase()).toContain('html');
    }
  });

  it('asks for Burmese when the output language is Burmese', () => {
    const prompt = buildForgeSystemPrompt(
      sanitizeForgeRequest({ ...baseReq, outputLanguage: 'my' })
    );
    expect(prompt).toContain('Burmese');
  });

  it('honours every supported language, not only en/my/both', () => {
    // These used to be silently rewritten to English, so a student reading the app in Japanese got
    // English study guides with no warning.
    const cases: Array<[string, string]> = [
      ['ja', 'Japanese'],
      ['zh', 'Simplified Chinese'],
      ['ko', 'Korean'],
      ['th', 'Thai'],
      ['es', 'Spanish'],
      ['fr', 'French'],
      ['ar', 'Arabic'],
      ['ru', 'Russian']
    ];
    for (const [code, name] of cases) {
      const prompt = buildForgeSystemPrompt(
        sanitizeForgeRequest({ ...baseReq, outputLanguage: code })
      );
      expect(prompt, code).toContain(name);
    }
  });

  it('falls back to English for an unknown language code rather than a wrong one', () => {
    const req = sanitizeForgeRequest({ ...baseReq, outputLanguage: 'klingon' });
    expect(req.outputLanguage).toBe('en');
    expect(buildForgeSystemPrompt(req)).toContain('English');
  });

  it('includes the source questions in the user prompt', () => {
    const req = sanitizeForgeRequest(baseReq);
    const prompt = buildForgeUserPrompt(req);
    expect(prompt).toContain('sled accelerates');
    expect(prompt).toContain('1820');
  });
});

describe('validateForgeArtifact', () => {
  it('validates a slide deck', () => {
    const art = validateForgeArtifact('slide_deck', {
      title: 'Deck',
      slides: [
        { title: 'Intro', bullets: ['a', 'b'], notes: 'say hi' },
        { title: 'Summary', bullets: ['c'] }
      ]
    });
    expect(art.kind).toBe('slide_deck');
    if (art.kind === 'slide_deck') {
      expect(art.slides).toHaveLength(2);
      expect(art.slides[0].bullets).toEqual(['a', 'b']);
    }
  });

  it('rejects an empty slide deck', () => {
    expect(() => validateForgeArtifact('slide_deck', { slides: [] })).toThrow(HttpError);
  });

  it('drops edges pointing at missing nodes and synthesises a star if none remain', () => {
    const art = validateForgeArtifact('mind_map', {
      title: 'Map',
      nodes: [
        { id: 'root', label: 'Physics', level: 0 },
        { id: 'a', label: 'Work', level: 1 },
        { id: 'b', label: 'Energy', level: 1 }
      ],
      edges: [{ from: 'root', to: 'ghost' }]
    });
    expect(art.kind).toBe('mind_map');
    if (art.kind === 'mind_map') {
      for (const e of art.edges) {
        const ids = art.nodes.map((n) => n.id);
        expect(ids).toContain(e.from);
        expect(ids).toContain(e.to);
      }
      expect(art.edges.length).toBeGreaterThan(0);
    }
  });

  it('replaces unsafe node ids with generated ones', () => {
    const art = validateForgeArtifact('mind_map', {
      nodes: [
        { id: 'root', label: 'R', level: 0 },
        { id: '<script>x</script>', label: 'Bad', level: 1 }
      ],
      edges: []
    });
    if (art.kind === 'mind_map') {
      expect(art.nodes.every((n) => /^[A-Za-z0-9_-]+$/.test(n.id))).toBe(true);
    }
  });

  it('rejects a mind map with fewer than two nodes', () => {
    expect(() =>
      validateForgeArtifact('mind_map', { nodes: [{ id: 'a', label: 'A', level: 0 }] })
    ).toThrow(HttpError);
  });

  it('strips script tags from report markdown', () => {
    const art = validateForgeArtifact('report', {
      title: 'R',
      markdown: '## Section\n\nSome content here that is long enough.<script>alert(1)</script>'
    });
    if (art.kind === 'report') {
      expect(art.markdown).not.toContain('<script>');
      expect(art.markdown).toContain('## Section');
    }
  });

  it('rejects an empty report', () => {
    expect(() => validateForgeArtifact('report', { markdown: 'short' })).toThrow(HttpError);
  });

  it('filters incomplete flashcards', () => {
    const art = validateForgeArtifact('flashcards', {
      cards: [
        { front: 'Q1', back: 'A1' },
        { front: 'Q2', back: '' },
        { front: '', back: 'A3' }
      ]
    });
    if (art.kind === 'flashcards') {
      expect(art.cards).toHaveLength(1);
      expect(art.cards[0].front).toBe('Q1');
    }
  });

  it('rejects a flashcard set with no usable cards', () => {
    expect(() => validateForgeArtifact('flashcards', { cards: [] })).toThrow(HttpError);
  });

  it('keeps infographic stats and sections', () => {
    const art = validateForgeArtifact('infographic', {
      stats: [{ label: 'Net work', value: '1820 J' }],
      sections: [{ heading: 'Why', body: 'Because KE changed.' }]
    });
    if (art.kind === 'infographic') {
      expect(art.stats).toHaveLength(1);
      expect(art.sections).toHaveLength(1);
    }
  });

  it('rejects an empty infographic', () => {
    expect(() => validateForgeArtifact('infographic', { stats: [], sections: [] })).toThrow(
      HttpError
    );
  });

  it('rejects non-object payloads for every kind', () => {
    for (const kind of FORGE_KINDS) {
      expect(() => validateForgeArtifact(kind, null)).toThrow(HttpError);
      expect(() => validateForgeArtifact(kind, 'nope')).toThrow(HttpError);
      expect(() => validateForgeArtifact(kind, [])).toThrow(HttpError);
    }
  });
});

describe('lesson artefacts', () => {
  const QUIZ_FENCE = [
    'Read this carefully.',
    '```pe:quiz',
    '{"title":"Check","questions":[{"prompt":"P?","options":["a","b"],"correctIndex":0,"serialCode":"Q-01"}]}',
    '```'
  ].join('\n');

  it('validates a lesson with sections and numbers unnamed ones', () => {
    const art = validateForgeArtifact('lesson', {
      title: 'Quadratics lesson',
      sections: [
        { title: 'Standard form', markdown: QUIZ_FENCE },
        { markdown: 'A body-only section that carries enough prose to stand alone in the reader.' }
      ]
    });
    expect(art.kind).toBe('lesson');
    if (art.kind === 'lesson') {
      expect(art.sections).toHaveLength(2);
      expect(art.sections[0].title).toBe('Standard form');
      expect(art.sections[1].title).toBe('Section 2');
      expect(art.sections[0].markdown).toContain('pe:quiz');
    }
  });

  it('rejects a lesson with no readable sections', () => {
    expect(() => validateForgeArtifact('lesson', { sections: [{ title: 'x', markdown: 'tiny' }] })).toThrow(
      HttpError
    );
    expect(() => validateForgeArtifact('lesson', { sections: [] })).toThrow(HttpError);
  });

  it('strips unsafe tags from lesson markdown while keeping pe: fences', () => {
    const art = validateForgeArtifact('lesson', {
      title: 'Safe',
      sections: [
        {
          markdown:
            'Intro <script>alert(1)</script> body text that is long enough to survive validation without any trouble at all.',
          title: 'S'
        }
      ]
    });
    if (art.kind === 'lesson') {
      expect(art.sections[0].markdown).not.toContain('<script>');
      expect(art.sections[0].markdown).toContain('body text');
    }
  });

  it('carries serial codes into the forge request and user prompt', () => {
    const req = sanitizeForgeRequest({
      kind: 'lesson',
      bankTitle: 'Bank',
      outputLanguage: 'en',
      questions: [{ serialCode: 'Q-07', topic: 'T', questionText: 'What is 2+2?' }]
    });
    expect(req.questions[0].serialCode).toBe('Q-07');
    const userPrompt = buildForgeUserPrompt(req);
    expect(userPrompt).toContain('Q-07');
    expect(buildForgeSystemPrompt(req)).toContain('pe:quiz');
  });
});
