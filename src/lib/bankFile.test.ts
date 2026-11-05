import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * deleteBankCascade tests (quality-round-8: the cascade had zero coverage while its contract —
 * "everything that belongs to it" — silently grew: learnerMemory in round 7, and the doc's
 * promise is exactly what a bank delete must uphold).
 *
 * A purpose-built fake stands in for Dexie: MockDexie (the e2e harness) has no where().equals()
 * chain, and the point here is the CASCADE, not the storage engine.
 */

type Row = Record<string, unknown>;

function makeTable() {
  const rows = new Map<string, Row>();
  return {
    rows,
    delete: async (id: string) => {
      rows.delete(id);
    },
    where: (field: string) => ({
      equals: (value: string) => ({
        delete: async () => {
          let removed = 0;
          for (const [id, row] of rows) {
            if (row[field] === value) {
              rows.delete(id);
              removed++;
            }
          }
          return removed;
        }
      })
    })
  };
}

const SEEDS: Record<string, Row[]> = {
  questionBanks: [
    { id: 'b1', code: 'PHY-101' },
    { id: 'b2', code: 'MATH-102' }
  ],
  questions: [
    { id: 'q1', bankId: 'b1' },
    { id: 'q2', bankId: 'b1' },
    { id: 'other', bankId: 'b2' }
  ],
  reviewItems: [
    { id: 'b1:q1', bankId: 'b1' },
    { id: 'other', bankId: 'b2' }
  ],
  flashcards: [
    { id: 'f1', bankId: 'b1' },
    { id: 'other', bankId: 'b2' }
  ],
  examSessions: [
    { id: 'e1', bankId: 'b1' },
    { id: 'other', bankId: 'b2' }
  ],
  learnerMemory: [
    { id: 'b1', bankId: 'b1' },
    { id: 'other', bankId: 'b2' }
  ]
};

// The factory closes over this so the tests can inspect the fake's internals.
const testState = {
  tables: {} as Record<string, ReturnType<typeof makeTable> & { name: string }>,
  deletedThrough: [] as string[]
};

vi.mock('../db/database', () => {
  for (const [name, rows] of Object.entries(SEEDS)) {
    const table = makeTable() as ReturnType<typeof makeTable> & { name: string };
    table.name = name;
    for (const row of rows) table.rows.set(String(row.id), row);
    testState.tables[name] = table;
  }
  return {
    db: { ...testState.tables, transaction: fakeTransaction }
  };

  async function fakeTransaction(
    _mode: string,
    tableList: { name: string }[],
    fn: () => Promise<void>
  ) {
    for (const t of tableList) testState.deletedThrough.push(t.name);
    await fn();
  }
});

const { deleteBankCascade } = await import('./bankFile');

beforeEach(() => {
  // Reset rows to the seed between tests.
  for (const [name, rows] of Object.entries(SEEDS)) {
    testState.tables[name].rows.clear();
    for (const row of rows) testState.tables[name].rows.set(String(row.id), row);
  }
  testState.deletedThrough.length = 0;
});

describe('deleteBankCascade', () => {
  it('removes every bank-owned row across all six tables', async () => {
    await deleteBankCascade('b1');

    expect(testState.tables.questionBanks.rows.has('b1')).toBe(false);
    for (const name of [
      'questions',
      'reviewItems',
      'flashcards',
      'examSessions',
      'learnerMemory'
    ]) {
      const surviving = [...testState.tables[name].rows.values()].filter((r) => r.bankId === 'b1');
      expect(surviving, `${name} must not retain bankId=b1 rows`).toHaveLength(0);
    }
  });

  it('never touches rows belonging to other banks', async () => {
    await deleteBankCascade('b1');

    // questionBanks is keyed by the bank's own id (no bankId field); the other five tables
    // carry bankId rows. b2 must survive in every table either way.
    expect(testState.tables.questionBanks.rows.has('b2')).toBe(true);
    for (const name of [
      'questions',
      'reviewItems',
      'flashcards',
      'examSessions',
      'learnerMemory'
    ]) {
      const others = [...testState.tables[name].rows.values()].filter((r) => r.bankId === 'b2');
      expect(others, `${name} b2 rows must survive`).toHaveLength(1);
    }
  });

  it('includes learnerMemory in the transaction table set (the doc promises everything)', async () => {
    await deleteBankCascade('b1');
    expect(testState.deletedThrough).toContain('learnerMemory');
  });
});
