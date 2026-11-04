import { describe, expect, it } from 'vitest';
import type { QuestionRecord, QuestionType } from '../db/database';
import {
  BLUEPRINT_PRESETS,
  blueprintFillGaps,
  blueprintTotalMarks,
  canFillBlueprint,
  clampBlueprintToBank,
  deriveBlueprint,
  getBlueprintPreset
} from './examBlueprints';

function q(type: QuestionType, id?: string): Pick<QuestionRecord, 'type' | 'id'> {
  return { type, id: id ?? type } as Pick<QuestionRecord, 'type' | 'id'>;
}

describe('presets', () => {
  it('Standard 100 totals 100 marks across three sections', () => {
    const preset = getBlueprintPreset('standard_100');
    expect(preset).toBeDefined();
    expect(preset!.sections).toHaveLength(3);
    expect(blueprintTotalMarks(preset!.sections)).toBe(100);
    expect(preset!.totalMarks).toBe(100);
    expect(preset!.negativeMarking).toBe(false);
  });

  it('Quick 30 is a single 30-mark section', () => {
    const preset = getBlueprintPreset('quick_30');
    expect(preset!.sections).toHaveLength(1);
    expect(preset!.totalMarks).toBe(30);
  });

  it('Full Mock turns on negative marking on section A', () => {
    const preset = getBlueprintPreset('full_mock')!;
    expect(preset.negativeMarking).toBe(true);
    expect(preset.sections[0].negativeMarks).toBe(0.25);
    expect(preset.totalMarks).toBe(100);
    expect(BLUEPRINT_PRESETS).toHaveLength(3);
  });
});

describe('deriveBlueprint', () => {
  it('builds one section per populated type family', () => {
    const questions = [
      ...Array.from({ length: 4 }, (_, i) => q('mcq_single', `m${i}`)),
      ...Array.from({ length: 2 }, (_, i) => q('true_false', `t${i}`)),
      q('numerical', 'n1')
    ];
    const blueprint = deriveBlueprint(questions);
    expect(blueprint.sections).toHaveLength(3);
    expect(blueprint.sections[0].questionCount).toBe(4);
    expect(blueprint.sections[1].questionCount).toBe(2);
    expect(blueprint.sections[2].questionCount).toBe(1);
  });

  it('collapses a single family to one 1-mark section', () => {
    const blueprint = deriveBlueprint([q('mcq_single', 'a'), q('mcq_multi', 'b')]);
    expect(blueprint.sections).toHaveLength(1);
    expect(blueprint.sections[0].marksPerQuestion).toBe(1);
    expect(blueprint.sections[0].questionCount).toBe(2);
  });
});

describe('fill validation', () => {
  it('blocks a Standard 100 paper the bank cannot fill', () => {
    const questions = [q('mcq_single', 'a'), q('numerical', 'n')];
    const preset = getBlueprintPreset('standard_100')!;
    expect(canFillBlueprint(questions, preset)).toBe(false);
    const gaps = blueprintFillGaps(questions, preset);
    expect(gaps.length).toBeGreaterThan(0);
  });

  it('clamps a Quick 30 paper to the bank size', () => {
    const questions = Array.from({ length: 8 }, (_, i) => q('mcq_single', `q${i}`));
    const clamped = clampBlueprintToBank(getBlueprintPreset('quick_30')!, questions);
    expect(clamped.sections[0].questionCount).toBe(8);
    expect(clamped.totalMarks).toBe(8);
  });
});
