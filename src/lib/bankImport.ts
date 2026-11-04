/**
 * Question Bank File Import & Sanitization Engine.
 *
 * Safely parses, validates, and normalizes imported JSON bank files:
 * - Supports single bank exports ({ bank, questions })
 * - Supports multi-bank backups ({ version, banks: [{ bank, questions }] })
 * - Supports legacy direct question arrays or bank objects
 * - Normalizes and validates each question via questionQuality engine
 * - Returns a comprehensive import audit report (accepted, repaired, dropped)
 */

import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { normalizeQuestionRecord, validateQuestionRecord } from './questionQuality';

export interface BankImportReport {
  totalBanks: number;
  totalQuestions: number;
  accepted: number;
  repaired: number;
  dropped: number;
  errors: string[];
}

export interface ParsedBankBundle {
  bank: QuestionBankRecord;
  questions: QuestionRecord[];
}

export interface BankImportResult {
  bundles: ParsedBankBundle[];
  report: BankImportReport;
}

/**
 * Parses and sanitizes a raw JSON string from an uploaded question bank or backup file.
 */
export function parseBankImportJson(rawJson: string): BankImportResult {
  const report: BankImportReport = {
    totalBanks: 0,
    totalQuestions: 0,
    accepted: 0,
    repaired: 0,
    dropped: 0,
    errors: []
  };

  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err: any) {
    report.errors.push(`Invalid JSON format: ${err?.message || 'Syntax error'}`);
    return { bundles: [], report };
  }

  if (!parsed || typeof parsed !== 'object') {
    report.errors.push('Uploaded file does not contain a valid JSON object or array.');
    return { bundles: [], report };
  }

  const rawBundles: Array<{ bankRaw: any; questionsRaw: any[] }> = [];

  // Case 1: Multi-bank backup format { version, banks: [...] }
  if (Array.isArray(parsed.banks)) {
    for (const b of parsed.banks) {
      if (b && typeof b === 'object') {
        rawBundles.push({
          bankRaw: b.bank || b,
          questionsRaw: Array.isArray(b.questions) ? b.questions : []
        });
      }
    }
  }
  // Case 2: Single bank bundle { bank, questions: [...] }
  else if (parsed.bank && typeof parsed.bank === 'object') {
    rawBundles.push({
      bankRaw: parsed.bank,
      questionsRaw: Array.isArray(parsed.questions) ? parsed.questions : []
    });
  }
  // Case 3: Flat bank object with questions array: { id, title, questions: [...] }
  else if (parsed.id && (parsed.title || parsed.subject) && Array.isArray(parsed.questions)) {
    rawBundles.push({
      bankRaw: parsed,
      questionsRaw: parsed.questions
    });
  }
  // Case 4: Array of questions or banks
  else if (Array.isArray(parsed)) {
    const isQuestionList =
      parsed.length > 0 &&
      parsed.every(
        (item) =>
          item && typeof item === 'object' && (item.questionText || item.prompt || item.stem)
      );
    if (isQuestionList) {
      const generatedBankId = `bank-import-${Date.now()}`;
      rawBundles.push({
        bankRaw: {
          id: generatedBankId,
          code: 'IMPORT',
          title: `Imported Question Set (${parsed.length} items)`,
          subject: 'Imported Course Study'
        },
        questionsRaw: parsed
      });
    } else if (parsed.length === 0) {
      // Empty JSON array: nothing to import
      report.errors.push('The file contains an empty question list.');
    } else {
      // Array of bank bundles
      for (const item of parsed) {
        if (item && typeof item === 'object') {
          rawBundles.push({
            bankRaw: item.bank || item,
            questionsRaw: Array.isArray(item.questions) ? item.questions : []
          });
        }
      }
    }
  } else {
    report.errors.push('Unrecognized question bank file structure.');
    return { bundles: [], report };
  }

  const bundles: ParsedBankBundle[] = [];

  for (const { bankRaw, questionsRaw } of rawBundles) {
    const bankId = String(
      bankRaw?.id || `bank-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    );
    const code = String(bankRaw?.code || 'IMPORT').toUpperCase();
    const title = String(bankRaw?.title || bankRaw?.subject || 'Imported Question Bank').trim();
    const subject = String(bankRaw?.subject || code).trim();
    const description = String(
      bankRaw?.description || `Imported bank with ${questionsRaw.length} questions.`
    ).trim();
    const outputLanguage = ['en', 'my', 'bilingual'].includes(bankRaw?.outputLanguage)
      ? bankRaw.outputLanguage
      : 'bilingual';

    const cleanQuestions: QuestionRecord[] = [];
    let parametricCount = 0;

    for (const qRaw of questionsRaw) {
      report.totalQuestions++;
      try {
        const normalized = normalizeQuestionRecord(qRaw, bankId);
        const validation = validateQuestionRecord(normalized);

        if (!validation.healthy) {
          report.dropped++;
          report.errors.push(
            `Question ${normalized.serialCode} in "${title}" dropped: ${validation.issues.join('; ')}`
          );
          continue;
        }

        if (validation.issues.length > 0) {
          report.repaired++;
        } else {
          report.accepted++;
        }

        if (normalized.type === 'parametric') {
          parametricCount++;
        }
        cleanQuestions.push(normalized);
      } catch (err: any) {
        report.dropped++;
        report.errors.push(
          `Failed to parse question in "${title}": ${err?.message || 'Corrupt data'}`
        );
      }
    }

    if (cleanQuestions.length === 0 && questionsRaw.length > 0) {
      report.errors.push(`All questions in bank "${title}" failed validation checks.`);
      continue;
    }

    const bankRecord: QuestionBankRecord = {
      id: bankId,
      code,
      title,
      subject,
      description,
      outputLanguage,
      languages: Array.isArray(bankRaw?.languages) ? bankRaw.languages : undefined,
      sourceSummary: String(bankRaw?.sourceSummary || 'Imported File Backup'),
      questionCount: cleanQuestions.length,
      parametricCount,
      webSearchEnabled: Boolean(bankRaw?.webSearchEnabled),
      webSources: Array.isArray(bankRaw?.webSources) ? bankRaw.webSources : undefined,
      enabledTools: Array.isArray(bankRaw?.enabledTools) ? bankRaw.enabledTools : undefined,
      formulaSheet: Array.isArray(bankRaw?.formulaSheet) ? bankRaw.formulaSheet : undefined,
      estimatedCostUsd:
        typeof bankRaw?.estimatedCostUsd === 'number' && !isNaN(bankRaw.estimatedCostUsd)
          ? bankRaw.estimatedCostUsd
          : undefined,
      actualCostUsd:
        typeof bankRaw?.actualCostUsd === 'number' && !isNaN(bankRaw.actualCostUsd)
          ? bankRaw.actualCostUsd
          : undefined,
      studentFamiliarity:
        bankRaw?.studentFamiliarity === 'beginner' ||
        bankRaw?.studentFamiliarity === 'intermediate' ||
        bankRaw?.studentFamiliarity === 'advanced'
          ? bankRaw.studentFamiliarity
          : undefined,
      studentHobby:
        typeof bankRaw?.studentHobby === 'string'
          ? bankRaw.studentHobby.replace(/\s+/g, ' ').trim().slice(0, 100) || undefined
          : undefined,
      createdAt: typeof bankRaw?.createdAt === 'number' ? bankRaw.createdAt : Date.now(),
      updatedAt: Date.now()
    };

    bundles.push({
      bank: bankRecord,
      questions: cleanQuestions
    });
    report.totalBanks++;
  }

  return { bundles, report };
}

/**
 * Gives a parsed bank a new id, and re-keys its questions to it, so it can be stored next to an
 * existing bank with the same id instead of replacing it.
 */
export function withFreshBankId(bundle: ParsedBankBundle): ParsedBankBundle {
  const id = `bank-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    bank: { ...bundle.bank, id },
    questions: bundle.questions.map((q, i) => ({ ...q, id: `${id}-q${i + 1}`, bankId: id }))
  };
}
