/**
 * Exam paper templates: section mix, marks, and negative marking.
 *
 * Presets are starting points the student can edit. `deriveBlueprint` builds a paper
 * from whatever types the bank actually has when they have no preference.
 */

import type { ExamBlueprint, ExamSectionSpec, QuestionRecord, QuestionType } from '../db/database';

export const ALL_QUESTION_TYPES: QuestionType[] = [
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric',
  'fill_blank',
  'matching',
  'short_answer'
];

const MCQ_TYPES: QuestionType[] = ['mcq_single', 'mcq_multi'];
const SHORT_TYPES: QuestionType[] = ['true_false', 'fill_blank', 'matching', 'short_answer'];
const CALC_TYPES: QuestionType[] = ['numerical', 'parametric'];

export function blueprintTotalMarks(sections: ExamSectionSpec[]): number {
  return sections.reduce((sum, s) => sum + s.questionCount * s.marksPerQuestion, 0);
}

export function withTotalMarks(
  blueprint: Omit<ExamBlueprint, 'totalMarks'> & { totalMarks?: number }
): ExamBlueprint {
  return {
    ...blueprint,
    totalMarks: blueprintTotalMarks(blueprint.sections)
  };
}

export const BLUEPRINT_PRESETS: ExamBlueprint[] = [
  withTotalMarks({
    id: 'standard_100',
    name: 'Standard 100',
    negativeMarking: false,
    partialCredit: true,
    sections: [
      {
        id: 'A',
        label: 'Section A',
        title: 'Multiple Choice',
        questionTypes: [...MCQ_TYPES],
        questionCount: 20,
        marksPerQuestion: 1
      },
      {
        id: 'B',
        label: 'Section B',
        title: 'Short response',
        questionTypes: [...SHORT_TYPES],
        questionCount: 15,
        marksPerQuestion: 2
      },
      {
        id: 'C',
        label: 'Section C',
        title: 'Calculation',
        questionTypes: [...CALC_TYPES],
        questionCount: 5,
        marksPerQuestion: 10
      }
    ]
  }),
  withTotalMarks({
    id: 'quick_30',
    name: 'Quick 30',
    negativeMarking: false,
    partialCredit: true,
    sections: [
      {
        id: 'A',
        label: 'Paper',
        title: 'Mixed questions',
        questionTypes: [...ALL_QUESTION_TYPES],
        questionCount: 30,
        marksPerQuestion: 1
      }
    ]
  }),
  withTotalMarks({
    id: 'full_mock',
    name: 'Full Mock',
    negativeMarking: true,
    partialCredit: true,
    sections: [
      {
        id: 'A',
        label: 'Section A',
        title: 'Multiple Choice',
        instructions:
          'Choose the best answer. A wrong attempt deducts 0.25 marks. Unanswered is 0.',
        questionTypes: [...MCQ_TYPES],
        questionCount: 20,
        marksPerQuestion: 1,
        negativeMarks: 0.25,
        timeLimitMin: 30
      },
      {
        id: 'B',
        label: 'Section B',
        title: 'Short response',
        questionTypes: [...SHORT_TYPES],
        questionCount: 10,
        marksPerQuestion: 3,
        timeLimitMin: 40
      },
      {
        id: 'C',
        label: 'Section C',
        title: 'Calculation',
        questionTypes: [...CALC_TYPES],
        questionCount: 5,
        marksPerQuestion: 10,
        timeLimitMin: 50
      }
    ]
  })
];

export function getBlueprintPreset(id: string): ExamBlueprint | undefined {
  return BLUEPRINT_PRESETS.find((p) => p.id === id);
}

export function countAvailableByTypes(
  questions: Array<Pick<QuestionRecord, 'type'>>,
  types: QuestionType[]
): number {
  if (types.length === 0) return questions.length;
  const set = new Set(types);
  return questions.filter((q) => set.has(q.type)).length;
}

export interface BlueprintFillGap {
  sectionId: string;
  label: string;
  needed: number;
  have: number;
}

export function blueprintFillGaps(
  questions: Array<Pick<QuestionRecord, 'type'>>,
  blueprint: ExamBlueprint
): BlueprintFillGap[] {
  const remaining = questions.map((q) => q.type);
  const gaps: BlueprintFillGap[] = [];
  for (const section of blueprint.sections) {
    const typeSet = new Set(section.questionTypes);
    const matchingIdx: number[] = [];
    remaining.forEach((type, i) => {
      if (typeSet.has(type)) matchingIdx.push(i);
    });
    const have = matchingIdx.length;
    if (have < section.questionCount) {
      gaps.push({
        sectionId: section.id,
        label: section.label,
        needed: section.questionCount,
        have
      });
    }
    const take = Math.min(section.questionCount, have);
    for (let k = take - 1; k >= 0; k--) {
      remaining.splice(matchingIdx[k], 1);
    }
  }
  return gaps;
}

export function canFillBlueprint(
  questions: Array<Pick<QuestionRecord, 'type'>>,
  blueprint: ExamBlueprint
): boolean {
  return blueprintFillGaps(questions, blueprint).length === 0;
}

/**
 * Auto-build sections from the bank's type mix. Empty families are omitted.
 * A bank of a single family becomes one section at 1 mark each.
 */
export function deriveBlueprint(questions: Array<Pick<QuestionRecord, 'type'>>): ExamBlueprint {
  const mcq = countAvailableByTypes(questions, MCQ_TYPES);
  const short = countAvailableByTypes(questions, SHORT_TYPES);
  const calc = countAvailableByTypes(questions, CALC_TYPES);
  const families: ExamSectionSpec[] = [];

  if (mcq > 0) {
    families.push({
      id: 'A',
      label: 'Section A',
      title: 'Multiple Choice',
      questionTypes: [...MCQ_TYPES],
      questionCount: mcq,
      marksPerQuestion: 1
    });
  }
  if (short > 0) {
    families.push({
      id: families.length === 0 ? 'A' : 'B',
      label: families.length === 0 ? 'Section A' : 'Section B',
      title: 'Short response',
      questionTypes: [...SHORT_TYPES],
      questionCount: short,
      marksPerQuestion: 2
    });
  }
  if (calc > 0) {
    const letter = families.length === 0 ? 'A' : families.length === 1 ? 'B' : 'C';
    families.push({
      id: letter,
      label: `Section ${letter}`,
      title: 'Calculation',
      questionTypes: [...CALC_TYPES],
      questionCount: calc,
      marksPerQuestion: families.length === 0 ? 1 : 5
    });
  }

  if (families.length === 0) {
    return withTotalMarks({
      id: 'auto',
      name: 'From this bank',
      negativeMarking: false,
      partialCredit: true,
      sections: [
        {
          id: 'A',
          label: 'Paper',
          title: 'All questions',
          questionTypes: [...ALL_QUESTION_TYPES],
          questionCount: Math.max(questions.length, 1),
          marksPerQuestion: 1
        }
      ]
    });
  }

  if (families.length === 1) {
    families[0].marksPerQuestion = 1;
    families[0].label = 'Paper';
  }

  return withTotalMarks({
    id: 'auto',
    name: 'From this bank',
    negativeMarking: false,
    partialCredit: true,
    sections: families
  });
}

/** Scale a single-section blueprint (Quick 30 / auto) down to what the bank can supply. */
export function clampBlueprintToBank(
  blueprint: ExamBlueprint,
  questions: Array<Pick<QuestionRecord, 'type'>>
): ExamBlueprint {
  const sections = blueprint.sections.map((section) => {
    const have = countAvailableByTypes(questions, section.questionTypes);
    return { ...section, questionCount: Math.max(0, Math.min(section.questionCount, have)) };
  });
  return withTotalMarks({
    ...blueprint,
    sections: sections.filter((s) => s.questionCount > 0)
  });
}

export function cloneBlueprint(blueprint: ExamBlueprint): ExamBlueprint {
  return {
    ...blueprint,
    sections: blueprint.sections.map((s) => ({ ...s, questionTypes: [...s.questionTypes] }))
  };
}
