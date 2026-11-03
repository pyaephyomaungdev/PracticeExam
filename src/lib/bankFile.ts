import type { QuestionBankRecord, QuestionRecord } from '../db/database';

/** Downloads a bank and its questions as the schema-versioned JSON file that Import reads back. */
export function downloadBankJson(bank: QuestionBankRecord, questions: QuestionRecord[]): void {
  const blob = new Blob([JSON.stringify({ schemaVersion: 1, bank, questions }, null, 2)], {
    type: 'application/json'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${bank.code.toLowerCase()}-question-bank.json`;
  a.click();
  URL.revokeObjectURL(url);
}
