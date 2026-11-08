import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as clientRoomCode from '../lib/roomCode';
import * as workerStudyRoom from '../../worker/tools/studyRoom';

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
    expect(source).toMatch(/await\s+openMockPaperPrint\(currentBank, items,/);
    expect(source).toContain('includeMarkingScheme: includeAnswers');
    expect(source).toContain('includeOmr');
    expect(source).toContain('columns: printColumns');
    expect(source).toContain('blueprint');
    expect(source).toContain('setPrintDialogOpen(true)');
  });

  it('hosts the full question editor with an add-new entry point', () => {
    expect(source).toContain('<QuestionEditorModal');
    expect(source).toContain("setEditorTarget('new')");
    // A ui/Button now, so the label follows the click handler instead of an inline icon.
    expect(source).toMatch(/onClick=\{\(\) => setEditorTarget\('new'\)\}[\s\S]{0,200}Add question/);
  });

  it('edits the exam date in the bank details modal', () => {
    expect(source).toContain('id="bank-exam-date"');
    expect(source).toContain('examDate: editExamDate');
  });

  it('asks before Escape, ✕ or a backdrop tap throws away typed bank details', () => {
    expect(source).toContain('onClose={requestCloseEdit}');
    expect(source).toContain('title="Discard your changes?"');
  });

  it('loads the exporters, the editor, Study Forge and the study room only when used', () => {
    for (const mod of [
      'ankiExporter',
      'qtiExporter',
      'giftExporter',
      'paperExport',
      'formulaCheatSheet',
      'QuestionEditorModal',
      'ForgeStudioPanel',
      'StudyRoomPanel',
      'chatStore',
      'artifactStore'
    ]) {
      expect(source, mod).not.toMatch(new RegExp(`^import [^;]*/${mod}';`, 'm'));
      expect(source, mod).toMatch(new RegExp(`import\\('[./]+(tools/|lib/)?${mod}'\\)`));
    }
  });

  it('groups every export format behind one "Export…" menu item', () => {
    expect(source).toContain("label: 'Export…'");
    for (const id of ['json', 'anki', 'qti', 'gift', 'print']) {
      expect(source).toContain(`id: '${id}'`);
    }
  });

  it('lists questions 50 at a time instead of rendering the whole bank', () => {
    expect(source).toContain('QUESTION_PAGE_SIZE = 50');
    expect(source).toContain('questions.slice(0, visibleQuestionCount)');
  });

  it('never flashes "0 questions" or "No attempts yet" before the first read', () => {
    expect(source).toContain('questionsLoaded ? questions.length : currentBank.questionCount');
    expect(source).toContain('useState<ExamSessionRecord[] | undefined>(undefined)');
  });
});

describe('home page wiring', () => {
  const home = read('src/components/HomeView.tsx');

  it('reads invite room codes with the client copy, not worker code', () => {
    expect(home).not.toContain('worker/tools/studyRoom');
    expect(home).toContain("from '../lib/roomCode'");
  });

  it('writes an import once on a double tap, and Escape on "Replace?" just closes', () => {
    expect(home).toContain('if (committing) return;');
    expect(home.match(/loading=\{committing\}/g)?.length).toBe(2);
    expect(home).toMatch(/onDismiss=\{\(\) => \{\s*if \(!committing\) setPendingImport\(null\);/);
  });

  it('loads the restore dialog, the study room and the chat clean-up on demand', () => {
    expect(home).not.toMatch(/^import [^;]*\/RestoreModal';/m);
    expect(home).not.toMatch(/^import [^;]*\/StudyRoomPanel';/m);
    expect(home).toContain("import('../lib/chatStore')");
    expect(home).toContain("import('../lib/artifactStore')");
  });

  it('keeps one magenta action: "Create question bank" is secondary once banks exist', () => {
    const listView = home.slice(home.indexOf('Your question banks'));
    expect(listView.slice(0, 600)).toContain('variant="secondary"');
    expect(listView.slice(0, 900)).toContain('Create question bank');
  });
});

describe('room code helpers', () => {
  it('the client copy follows the worker rules exactly', () => {
    expect(clientRoomCode.ROOM_CODE_ALPHABET).toBe(workerStudyRoom.ROOM_CODE_ALPHABET);
    expect(clientRoomCode.ROOM_CODE_LENGTH).toBe(workerStudyRoom.ROOM_CODE_LENGTH);
    for (const input of ['abc-234', ' ab c2 34 ', 'ABC23O', 'hjk789', '2345678', '', 'h7k9-mp']) {
      const normalized = workerStudyRoom.normalizeRoomCode(input);
      expect(clientRoomCode.normalizeRoomCode(input)).toBe(normalized);
      expect(clientRoomCode.isValidRoomCode(normalized)).toBe(
        workerStudyRoom.isValidRoomCode(normalized)
      );
    }
  });
});

describe('progress reads stay per bank', () => {
  it('never loads every question or review entry of every bank', () => {
    for (const file of [
      'src/components/TodaySuggestionCard.tsx',
      'src/components/ProgressView.tsx',
      'src/components/BankProgressPanel.tsx'
    ]) {
      const src = read(file);
      expect(src, file).not.toContain('db.questions.toArray()');
      expect(src, file).not.toContain('db.reviewItems.toArray()');
    }
  });

  it('uses the same name for the review drill everywhere', () => {
    for (const file of [
      'src/components/TodaySuggestionCard.tsx',
      'src/components/ProgressView.tsx',
      'src/components/BankProgressPanel.tsx'
    ]) {
      const src = read(file);
      expect(src, file).toMatch(/Review \S*dueCount\} due question/);
      expect(src, file).not.toContain('Start drill');
      expect(src, file).not.toContain('ready for retry');
    }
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

  it('an empty drill queue offers Take an exam, wired to exam setup', () => {
    const source = read('src/components/ReviewDrillLauncher.tsx');
    expect(source).toContain('due.length === 0 && onTakeExam');
    const app = read('src/App.tsx');
    expect(app).toMatch(
      /<ReviewDrillLauncher[\s\S]{0,600}?onTakeExam=\{\(\) => navigate\(`\/banks\/\$\{bank\.id\}\/setup`\)\}/
    );
  });

  it('registers both new routes', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('path="/banks/:bankId/review"');
    expect(app).toContain('path="/progress"');
  });

  it('loads the example bank on demand and ends failed route loads on an error card', () => {
    const app = read('src/App.tsx');
    expect(app).not.toContain("import { loadExampleBank } from './lib/seedBanks';");
    expect(app).toContain("await import('./lib/seedBanks')");
    expect(app).toMatch(/function HomeRoute\(\)[\s\S]*?<ErrorCard/);
    expect(app).toMatch(/function BankDetailRoute\(\)[\s\S]*?<ErrorCard/);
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
