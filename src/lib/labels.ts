/** Human labels for internal enum values, so screens never show raw identifiers like `mcq_single`. */

const LABELS: Record<string, string> = {
  mcq_single: 'MCQ (single)',
  mcq_multi: 'MCQ (multi-select)',
  numerical: 'Numerical',
  true_false: 'True / False',
  parametric: 'Parametric',
  fill_blank: 'Fill in the blank',
  matching: 'Matching pairs',
  short_answer: 'Short answer',
  random: 'Random mix',
  unseen_wrong: 'New and missed first',
  weak_topics: 'Weakest topics first',
  bookmarked: 'Flagged only',
  review: 'Review drill',
  retry_missed: 'Questions you missed',
  slide_deck: 'Slide deck',
  mind_map: 'Mind map',
  study_guide: 'Study guide',
  flashcards: 'Flashcards',
  report: 'Report',
  infographic: 'Infographic'
};

/** Known values get a proper label; anything unknown is humanised rather than shown raw. */
export function enumLabel(value: string): string {
  return LABELS[value] ?? value.replace(/_/g, ' ');
}
