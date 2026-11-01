import { describe, expect, it } from 'vitest';
import { autoRecommendTools, TOOL_REGISTRY, ALL_TOOL_IDS } from './registry';

const BASE = {
  subjectCode: 'MATH 1201',
  subjectTitle: 'College Algebra',
  hasYoutubeLinks: false,
  enableWebSearch: false,
  questionTypes: ['mcq_single', 'numerical']
};

describe('autoRecommendTools', () => {
  it('never returns an empty toolbelt', () => {
    const tools = autoRecommendTools({
      subjectCode: '',
      subjectTitle: '',
      hasYoutubeLinks: false,
      enableWebSearch: false
    });
    expect(tools.length).toBeGreaterThan(0);
  });

  it('only enables web search when the student asked for it', () => {
    expect(autoRecommendTools(BASE)).not.toContain('web_search');
    expect(autoRecommendTools({ ...BASE, enableWebSearch: true })).toContain('web_search');
  });

  it('only enables the YouTube transcriber when transcripts are actually loaded', () => {
    expect(autoRecommendTools(BASE)).not.toContain('youtube_transcribe');
    expect(autoRecommendTools({ ...BASE, hasYoutubeLinks: true })).toContain(
      'youtube_transcribe'
    );
  });

  it('does not enable the code sandbox for a non-programming subject', () => {
    expect(autoRecommendTools(BASE)).not.toContain('code_runner_sandbox');
  });

  it('enables the code sandbox for a programming subject', () => {
    const tools = autoRecommendTools({
      ...BASE,
      subjectCode: 'CS 1101',
      subjectTitle: 'Programming Fundamentals in Python'
    });
    expect(tools).toContain('code_runner_sandbox');
  });

  it('enables unit analysis for physics but not for pure algebra', () => {
    const physics = autoRecommendTools({
      subjectCode: 'PHYS 101',
      subjectTitle: 'Physics: Mechanics and Thermodynamics',
      hasYoutubeLinks: false,
      enableWebSearch: false,
      questionTypes: ['numerical']
    });
    expect(physics).toContain('unit_dimension_checker');
    expect(autoRecommendTools(BASE)).not.toContain('unit_dimension_checker');
  });

  it('skips distractor analysis when no MCQ types are selected', () => {
    const tools = autoRecommendTools({ ...BASE, questionTypes: ['numerical', 'parametric'] });
    expect(tools).not.toContain('distractor_trap_analyzer');
  });

  it('enables distractor analysis when MCQs are selected', () => {
    expect(autoRecommendTools(BASE)).toContain('distractor_trap_analyzer');
  });

  it('always keeps the free export tool available', () => {
    expect(autoRecommendTools(BASE)).toContain('anki_deck_exporter');
  });

  it('recommends fewer tools than the full belt so auto mode stays cheaper', () => {
    expect(autoRecommendTools(BASE).length).toBeLessThan(ALL_TOOL_IDS.length);
  });
});

describe('TOOL_REGISTRY', () => {
  it('declares a kind for every tool so the UI can label token cost', () => {
    for (const tool of TOOL_REGISTRY) {
      expect(['prompt', 'ingest', 'export']).toContain(tool.kind);
    }
  });

  it('covers every ToolId', () => {
    expect(ALL_TOOL_IDS.length).toBe(TOOL_REGISTRY.length);
    expect(new Set(ALL_TOOL_IDS).size).toBe(TOOL_REGISTRY.length);
  });
});

describe('study-aid tools', () => {
  it('registers the memory mnemonic and exam strategy tools as opt-in prompt tools', () => {
    for (const id of ['memory_mnemonic', 'exam_strategy'] as const) {
      const entry = TOOL_REGISTRY.find((t) => t.id === id);
      expect(entry?.kind).toBe('prompt');
      expect(entry?.defaultEnabled).toBe(false);
    }
  });
});
