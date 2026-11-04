import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Structural guards for the four study-loop features (progress dashboard, review drill,
 * mock paper export, manual question editor). Like the other wiring tests in this repo,
 * these assert on component source so a refactor that silently disconnects an integration
 * point fails loudly here.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8');

describe('BankView wiring', () => {
  const source = read('src/components/BankView.tsx');

  it('renders the progress panel wired to the drill and topic callbacks', () => {
    expect(source).toContain('<BankProgressPanel');
    expect(source).toContain('onDrillReview={onDrillReview}');
    expect(source).toContain('onDrillTopic={onDrillTopic}');
  });

  it('offers the mock paper print in the Bank Actions menu', () => {
    expect(source).toContain("'Print mock paper'");
    // Prettier wraps the awaited call; assert the wiring by tolerant match.
    expect(source).toMatch(
      /await\s+openMockPaperPrint\(currentBank, items,\s*\{\s*includeMarkingScheme: includeAnswers\s*\}\)/
    );
    // The marking scheme is opt-in: printing goes through a confirm step with a checkbox.
    expect(source).toContain('setPrintDialogOpen(true)');
  });

  it('hosts the full question editor with an add-new entry point', () => {
    expect(source).toContain('<QuestionEditorModal');
    expect(source).toContain("setEditorTarget('new')");
    expect(source).toContain('> Add question');
  });

  it('edits the exam date in the bank details modal', () => {
    expect(source).toContain('id="bank-exam-date"');
    expect(source).toContain('examDate: editExamDate');
  });
});

describe('review drill wiring', () => {
  it('updates the review queue in the same transaction as grading', () => {
    const source = read('src/components/ExamSessionView.tsx');
    expect(source).toContain('db.reviewItems');
    expect(source).toContain('updateReviewQueueAfterExam(session.bankId, gradedItems)');
  });

  it('creates practice-mode sessions flagged with the review strategy', () => {
    const source = read('src/components/ReviewDrillLauncher.tsx');
    expect(source).toContain("selectionStrategy: 'review'");
    expect(source).toContain("mode: 'practice'");
    expect(source).toContain('buildDrillItems(questions, reviewItems, now, count)');
  });

  it('registers both new routes', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('path="/banks/:bankId/review"');
    expect(app).toContain('path="/progress"');
  });
});

describe('progress surface wiring', () => {
  it('surfaces the suggestion card and progress link on the home page', () => {
    const source = read('src/components/HomeView.tsx');
    expect(source).toContain('<TodaySuggestionCard />');
    expect(source).toContain('onOpenProgress');
  });

  it('drives drill navigation from the progress view through topic-scoped setup', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('setup?topics=${encodeURIComponent(topic)}');
  });
});

describe('full-page chat wiring', () => {
  it('registers the fullscreen chat route', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('path="/banks/:bankId/chat"');
    expect(app).toContain('ChatFullscreenRoute');
  });

  it('mounts the rail + panel shell that syncs over the thread events', () => {
    const source = read('src/components/ChatFullscreenView.tsx');
    expect(source).toContain('<StudyChatThreadsRail');
    expect(source).toContain('<StudyChatPanel');
    expect(source).toContain('variant="fullscreen"');
    expect(source).toContain('study-chat-mastery-updated');
  });

  it('offers the switch from the study workspace tutor pane', () => {
    const source = read('src/components/StudyWorkspaceView.tsx');
    expect(source).toContain('`/banks/${bank.id}/chat`');
    expect(source).toContain('Full chat');
  });
});
