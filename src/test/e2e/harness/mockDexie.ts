/**
 * In-memory Dexie-compatible Database Harness for PracticeExamBookletDB schema v5.
 * Supports multi-table transactions with atomic rollback on error, and mutation hooks.
 */

import type {
  QuestionBankRecord,
  QuestionRecord,
  ExamSessionRecord,
  ReviewItemRecord,
  LearnerMemoryRecord,
  FlashcardRecord,
  QuestionStats
} from '@/db/database';
import type { SerializedChatThread, SerializedArtifact } from '../types';

export const defaultQuestionStats: QuestionStats = {
  timesSeen: 0,
  timesCorrect: 0,
  timesWrong: 0,
  bookmarked: false
};

export class MockTable<T extends { id?: string; bankId?: string }> {
  public records = new Map<string, T>();
  public hooks = {
    creating: [] as Array<(key: string, item?: T) => void>,
    updating: [] as Array<(key: string, item?: T) => void>,
    deleting: [] as Array<(key: string, item?: T) => void>
  };

  constructor(
    public name: string,
    private keyPath: string = 'id'
  ) {}

  private getKey(item: T): string {
    const key = (item as any)[this.keyPath];
    if (key !== undefined) return String(key);
    return (item as any).id || (item as any).bankId || Math.random().toString();
  }

  async toArray(): Promise<T[]> {
    return Array.from(this.records.values()).map((r) => structuredClone(r));
  }

  async count(): Promise<number> {
    return this.records.size;
  }

  async get(key: string): Promise<T | undefined> {
    const item = this.records.get(key);
    return item ? structuredClone(item) : undefined;
  }

  async put(item: T): Promise<string> {
    const key = this.getKey(item);
    const isUpdate = this.records.has(key);
    this.records.set(key, structuredClone(item));
    const hookList = isUpdate ? this.hooks.updating : this.hooks.creating;
    for (const h of hookList) {
      try {
        h(key, item);
      } catch {}
    }
    return key;
  }

  async bulkPut(items: T[]): Promise<string[]> {
    const keys: string[] = [];
    for (const item of items) {
      keys.push(await this.put(item));
    }
    return keys;
  }

  async clear(): Promise<void> {
    this.records.clear();
  }

  async delete(key: string): Promise<void> {
    this.records.delete(key);
    for (const h of this.hooks.deleting) {
      try {
        h(key);
      } catch {}
    }
  }

  hook(
    event: 'creating' | 'updating' | 'deleting',
    subscriber: (key: string, item?: T) => void
  ): void {
    if (this.hooks[event]) {
      this.hooks[event].push(subscriber);
    }
  }

  snapshot(): Map<string, T> {
    const snap = new Map<string, T>();
    for (const [k, v] of this.records.entries()) {
      snap.set(k, structuredClone(v));
    }
    return snap;
  }

  restoreSnapshot(snap: Map<string, T>): void {
    this.records = snap;
  }
}

export class MockPracticeExamDB {
  public questionBanks = new MockTable<QuestionBankRecord>('questionBanks', 'id');
  public questions = new MockTable<QuestionRecord>('questions', 'id');
  public examSessions = new MockTable<ExamSessionRecord>('examSessions', 'id');
  public settings = new MockTable<any>('settings', 'id');
  public cryptoKeys = new MockTable<any>('cryptoKeys', 'id');
  public reviewItems = new MockTable<ReviewItemRecord>('reviewItems', 'id');
  public learnerMemory = new MockTable<LearnerMemoryRecord>('learnerMemory', 'bankId');
  public flashcards = new MockTable<FlashcardRecord>('flashcards', 'id');

  // Secondary stores
  public chatThreads = new MockTable<SerializedChatThread>('chatThreads', 'id');
  public artifacts = new MockTable<SerializedArtifact>('artifacts', 'id');

  async transaction(
    _mode: 'r' | 'rw',
    tables: MockTable<any>[],
    callback: () => Promise<any>
  ): Promise<any> {
    const snapshots = new Map<MockTable<any>, Map<string, any>>();
    for (const table of tables) {
      snapshots.set(table, table.snapshot());
    }

    try {
      return await callback();
    } catch (err) {
      // Rollback all tables to prior snapshot
      for (const [table, snap] of snapshots.entries()) {
        table.restoreSnapshot(snap);
      }
      throw err;
    }
  }

  async clearAll(): Promise<void> {
    await Promise.all([
      this.questionBanks.clear(),
      this.questions.clear(),
      this.examSessions.clear(),
      this.settings.clear(),
      this.cryptoKeys.clear(),
      this.reviewItems.clear(),
      this.learnerMemory.clear(),
      this.flashcards.clear(),
      this.chatThreads.clear(),
      this.artifacts.clear()
    ]);
  }

  async seedRealisticDataset(): Promise<{
    bankId: string;
    questionCount: number;
    sessionId: string;
  }> {
    await this.clearAll();

    const bankId = 'bank_physics_101';
    await this.questionBanks.put({
      id: bankId,
      code: 'PHYS-101',
      title: 'General Physics & Thermodynamics',
      subject: 'Physics',
      description: 'Introductory physics covering mechanics and thermodynamics',
      outputLanguage: 'bilingual',
      sourceSummary: 'Intro Physics Textbook & Past Exams',
      questionCount: 3,
      parametricCount: 0,
      createdAt: 1700000000000,
      updatedAt: 1700005000000
    });

    const questions: QuestionRecord[] = [
      {
        id: 'q_latex_1',
        bankId,
        serialCode: 'Q-001',
        type: 'mcq_single',
        topic: 'Thermodynamics',
        difficulty: 'exam_level',
        questionText:
          'Calculate the total work done by gas expanding from $V_1$ to $V_2$ under isothermal condition: $W = nRT \\ln(V_2/V_1)$. If $V_2 = 2V_1$, what is $W$?',
        options: ['nRT \\ln(2)', 'nRT \\ln(0.5)', '0 J', '2nRT'],
        correctAnswer: 'nRT \\ln(2)',
        steps: [
          {
            title: 'Isothermal Formula',
            formula: 'W = nRT \\ln(V_2 / V_1)',
            explanation: 'For reversible isothermal expansion, work done is integral of PdV.'
          },
          {
            title: 'Substitution',
            formula: 'W = nRT \\ln(2)',
            explanation: 'Substitute $V_2 = 2V_1$.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000100000
      },
      {
        id: 'q_unicode_myanmar_2',
        bankId,
        serialCode: 'Q-002',
        type: 'mcq_single',
        topic: 'Newtonian Mechanics',
        difficulty: 'foundation',
        questionText: 'နယူတန်၏ ဒုတိယနိယာမအရ အင်အား (F) ညီမျှခြင်းသည် မည်သည်နည်း။',
        options: ['F = ma', 'F = m/a', 'F = mv', 'F = 0.5mv^2'],
        correctAnswer: 'F = ma',
        steps: [
          {
            title: 'သတ်မှတ်ချက်ကို ရေးပါ',
            formula: 'F = m \\times a',
            explanation:
              'နယူတန်၏ ဒုတိယရွေ့လျားမှုနိယာမအရ အင်အားသည် ဒြပ်ထုနှင့် အရှိန်တို့၏ မြှောက်လဒ်ဖြစ်သည် (F = ma)။'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000200000
      },
      {
        id: 'q_multi_3',
        bankId,
        serialCode: 'Q-003',
        type: 'mcq_multi',
        topic: 'Thermodynamics',
        difficulty: 'challenging',
        questionText: 'Which of the following are state functions in thermodynamics?',
        options: ['Internal Energy (U)', 'Enthalpy (H)', 'Heat (Q)', 'Work (W)'],
        correctAnswer: ['Internal Energy (U)', 'Enthalpy (H)'],
        steps: [
          {
            title: 'Definition of State Function',
            explanation: 'Internal Energy and Enthalpy depend only on current state.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000300000
      }
    ];

    await this.questions.bulkPut(questions);

    const sessionId = 'exam_session_alpha';
    await this.examSessions.put({
      id: sessionId,
      bankId,
      bankTitle: 'General Physics & Thermodynamics',
      mode: 'timed',
      selectionStrategy: 'random',
      timeLimitSec: 1800,
      elapsedSec: 600,
      startedAt: 1700010000000,
      completedAt: 1700011800000,
      status: 'completed',
      score: 3,
      totalQuestions: 3,
      items: questions.map((q) => ({
        questionId: q.id,
        serialCode: q.serialCode,
        type: q.type,
        topic: q.topic,
        difficulty: q.difficulty,
        renderedQuestionText: q.questionText,
        shuffledOptions: [...q.options],
        resolvedCorrectAnswer: q.correctAnswer,
        renderedSteps: [...q.steps],
        userAnswer: q.correctAnswer,
        isCorrect: true,
        flagged: false
      }))
    });

    await this.reviewItems.put({
      id: `${bankId}:q_latex_1`,
      bankId,
      questionId: 'q_latex_1',
      ease: 2.5,
      intervalDays: 1,
      repetitions: 1,
      dueAt: 1700096400000,
      lastResult: 'correct',
      createdAt: 1700012000000
    });

    await this.learnerMemory.put({
      bankId,
      summary:
        'Student exhibits mastery in isothermal expansion calculations and Burmese science terminology.',
      misconceptions: [
        {
          topic: 'Thermodynamics',
          note: 'Occasional sign error in work done on system vs by system',
          questionId: 'q_latex_1',
          updatedAt: 1700012000000
        }
      ],
      updatedAt: 1700012000000
    });

    await this.flashcards.put({
      id: 'fc_1',
      bankId,
      front: 'What is the formula for isothermal gas expansion work?',
      back: '$W = nRT \\ln(V_2 / V_1)$',
      source: 'bank',
      ease: 2.5,
      intervalDays: 1,
      repetitions: 1,
      dueAt: 1700096400000,
      lastResult: 'correct',
      createdAt: 1700012000000
    });

    await this.settings.put({
      id: 'default',
      preferredModel: 'google/gemini-2.5-flash',
      defaultOutputLanguage: 'bilingual',
      defaultExamDurationMinutes: 30,
      encryptedOpenRouterKey: {
        algorithm: 'AES-256-GCM-NonExtractable',
        ivBase64: '1234567890abcdef',
        ciphertextBase64: 'fedcba0987654321',
        maskedPreview: 'sk-or-...1234',
        updatedAt: 1700000000000
      }
    });

    // Add mock non-extractable CryptoKey to cryptoKeys
    await this.cryptoKeys.put({
      id: 'openrouter-master-aes-256-gcm',
      key: {} as CryptoKey,
      algorithm: 'AES-256-GCM (extractable: false)',
      createdAt: 1700000000000
    });

    // Secondary DBs
    await this.chatThreads.put({
      id: 'thread_1',
      bankId,
      title: 'Thermodynamics Discussion',
      messages: [
        { id: 'm1', role: 'user', content: 'Why is work zero in free expansion?' },
        {
          id: 'm2',
          role: 'assistant',
          content: 'Because external pressure $P_{ext} = 0$, so $\\int P_{ext} dV = 0$.'
        }
      ],
      createdAt: 1700002000000,
      updatedAt: 1700002500000
    });

    await this.artifacts.put({
      id: 'art_1',
      bankId,
      title: 'Thermodynamics Formula Sheet',
      type: 'study_guide',
      content: '# Formulas\n- $W = nRT \\ln(V_2/V_1)$\n- $\\Delta U = Q - W$',
      createdAt: 1700003000000
    });

    return { bankId, questionCount: questions.length, sessionId };
  }
}
