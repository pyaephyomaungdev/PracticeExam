import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { instantiateQuestionItem } from '../lib/parametricEngine';
import { isQuestionHealthy } from '../lib/questionQuality';
import { downloadBlob } from '../lib/slideExport';

/**
 * QTI 2.1 export: turns the bank into a zip package (imsmanifest.xml + one XML file per
 * question) that Canvas, Moodle, Blackboard and friends import as a question bank.
 *
 * Client-side and free — the same policy as the Anki export. Type mapping:
 *   mcq_single  → choiceInteraction, single cardinality
 *   mcq_multi   → choiceInteraction, multiple cardinality (set-equality scoring)
 *   true_false  → two-choice interaction with the correct True/False identifier
 *   numerical   → float response scored with absolute tolerance
 *   parametric  → frozen to one instantiation (QTI templates are out of scope) and exported
 *                 as a numerical item
 */

export interface QtiExportResult {
  /** Number of items written into the package. */
  exported: number;
  /** Questions left out, and why — shown to the student after the download. */
  skipped: Array<{ serialCode: string; reason: string }>;
}

export const QTI_XMLNS = 'http://www.imsglobal.org/xsd/imsqti_v2p1';

/** XML text escaping for element content and attribute values. */
function xmlEscape(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** NCName-safe identifier fragment (QTI identifiers may not start with a digit or contain spaces). */
export function qtiIdentifierFragment(serialCode: string, fallbackIndex: number): string {
  const cleaned = String(serialCode ?? '')
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .replace(/^([^A-Za-z_])/, '_$1')
    .slice(0, 60);
  return cleaned || `Q${fallbackIndex + 1}`;
}

interface RenderedItem {
  questionText: string;
  options: string[];
  correctAnswer: string | string[];
  type: QuestionRecord['type'];
  tolerance?: number;
  unit?: string;
  decimals?: number;
}

/**
 * Normalises a question to its exportable form. Parametric questions are frozen to one
 * instantiation so the exported item has concrete numbers; everything else passes through.
 */
export function renderForQti(question: QuestionRecord): RenderedItem {
  if (question.type === 'parametric') {
    const instance = instantiateQuestionItem(question);
    return {
      questionText: instance.renderedQuestionText,
      options: instance.shuffledOptions,
      correctAnswer: instance.resolvedCorrectAnswer,
      type: 'numerical',
      tolerance: instance.tolerance ?? question.tolerance,
      unit: instance.unit ?? question.unit,
      decimals: instance.decimals ?? question.decimals
    };
  }
  return {
    questionText: question.questionText,
    options: question.options,
    correctAnswer: question.correctAnswer,
    type: question.type,
    tolerance: question.tolerance,
    unit: question.unit,
    decimals: question.decimals
  };
}

function matchCorrectProcessing(scoreId = 'SCORE'): string {
  return [
    '  <responseProcessing>',
    '    <responseCondition>',
    '      <responseIf>',
    '        <match>',
    `          <variable identifier="RESPONSE"/>`,
    `          <correct identifier="RESPONSE"/>`,
    '        </match>',
    `          <setOutcomeValue identifier="${scoreId}"><baseValue baseType="float">1</baseValue></setOutcomeValue>`,
    '      </responseIf>',
    '      <responseElse>',
    `          <setOutcomeValue identifier="${scoreId}"><baseValue baseType="float">0</baseValue></setOutcomeValue>`,
    '      </responseElse>',
    '    </responseCondition>',
    '  </responseProcessing>'
  ].join('\n');
}

function choiceInteraction(options: string[], maxChoices: number): string {
  const lines = options.map(
    (option, i) =>
      `        <simpleChoice identifier="CHOICE_${i + 1}">${xmlEscape(option)}</simpleChoice>`
  );
  return [
    `      <choiceInteraction responseIdentifier="RESPONSE" shuffle="false" maxChoices="${maxChoices}" orientation="vertical">`,
    ...lines,
    '      </choiceInteraction>'
  ].join('\n');
}

/** Builds one QTI 2.1 assessmentItem, or null when the question cannot be mapped. */
export function buildQtiItemXml(
  question: QuestionRecord,
  itemIndex: number
): { identifier: string; xml: string } | null {
  const item = renderForQti(question);
  const identifier = `ITEM-${qtiIdentifierFragment(question.serialCode, itemIndex)}`;

  const promptLines = [`    <p>${xmlEscape(item.questionText)}</p>`];
  if (item.unit && item.type === 'numerical') {
    promptLines.push(`    <p>(Give your answer in ${xmlEscape(item.unit)}.)</p>`);
  }

  let responseDeclaration: string;
  let interaction: string;

  if (item.type === 'numerical') {
    const answerText = Array.isArray(item.correctAnswer)
      ? item.correctAnswer[0]
      : item.correctAnswer;
    const answer = Number(String(answerText ?? '').replace(/[^\d.eE+-]/g, ''));
    if (!Number.isFinite(answer)) return null;
    const tolerance = item.tolerance ?? 0.01;
    responseDeclaration = [
      '  <responseDeclaration identifier="RESPONSE" cardinality="single" baseType="float">',
      `    <correct><value>${answer}</value></correct>`,
      '  </responseDeclaration>'
    ].join('\n');
    interaction = [
      '      <extendedTextInteraction responseIdentifier="RESPONSE" expectedLength="20"/>'
    ].join('\n');
    const processing = [
      '  <responseProcessing>',
      '    <responseCondition>',
      '      <responseIf>',
      `        <equal toleranceMode="absolute" tolerance="${tolerance} ${tolerance}">`,
      '          <variable identifier="RESPONSE"/>',
      `          <baseValue baseType="float">${answer}</baseValue>`,
      '        </equal>',
      '        <setOutcomeValue identifier="SCORE"><baseValue baseType="float">1</baseValue></setOutcomeValue>',
      '      </responseIf>',
      '      <responseElse>',
      '        <setOutcomeValue identifier="SCORE"><baseValue baseType="float">0</baseValue></setOutcomeValue>',
      '      </responseElse>',
      '    </responseCondition>',
      '  </responseProcessing>'
    ].join('\n');
    return {
      identifier,
      xml: [
        '<?xml version="1.0" encoding="UTF-8"?>',
        `<assessmentItem identifier="${identifier}" title="${xmlEscape(question.topic)}" adaptive="false" timeDependent="false" xmlns="${QTI_XMLNS}">`,
        responseDeclaration,
        '  <outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float">',
        '    <defaultValue><value>0</value></defaultValue>',
        '  </outcomeDeclaration>',
        '  <itemBody>',
        ...promptLines,
        interaction,
        '  </itemBody>',
        processing,
        '</assessmentItem>'
      ].join('\n')
    };
  }

  // Identifier-based types: every choice needs a correct-answer mapping.
  const answers = (Array.isArray(item.correctAnswer) ? item.correctAnswer : [item.correctAnswer])
    .map((a) =>
      String(a ?? '')
        .trim()
        .toLowerCase()
    )
    .filter(Boolean);
  const correctIndexes = item.options
    .map((option, i) => (answers.includes(option.trim().toLowerCase()) ? i : -1))
    .filter((i) => i >= 0);
  if (correctIndexes.length === 0) return null;
  if (item.type === 'mcq_multi' && correctIndexes.length < 2) return null;

  const multiple = item.type === 'mcq_multi';
  const correctValues = correctIndexes
    .map((i) => `      <value>CHOICE_${i + 1}</value>`)
    .join('\n');
  responseDeclaration = [
    `  <responseDeclaration identifier="RESPONSE" cardinality="${multiple ? 'multiple' : 'single'}" baseType="identifier">`,
    `    <correct>`,
    correctValues,
    `    </correct>`,
    `  </responseDeclaration>`
  ].join('\n');
  interaction = choiceInteraction(item.options, multiple ? 0 : 1);

  return {
    identifier,
    xml: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      `<assessmentItem identifier="${identifier}" title="${xmlEscape(question.topic)}" adaptive="false" timeDependent="false" xmlns="${QTI_XMLNS}">`,
      responseDeclaration,
      '  <outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float">',
      '    <defaultValue><value>0</value></defaultValue>',
      '  </outcomeDeclaration>',
      '  <itemBody>',
      ...promptLines,
      interaction,
      '  </itemBody>',
      matchCorrectProcessing(),
      '</assessmentItem>'
    ].join('\n')
  };
}

export function buildQtiManifest(bank: QuestionBankRecord, identifiers: string[]): string {
  const resources = identifiers
    .map(
      (id) =>
        `    <resource identifier="RES-${id.replace(/^ITEM-/, '')}" type="imsqti_item_xmlv2p1">\n` +
        `      <file href="items/${id.replace(/^ITEM-/, '')}.xml"/>\n` +
        `    </resource>`
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<manifest identifier="MANIFEST-PracticeExam" xmlns="http://www.imsglobal.org/xsd/imscp_v1p1"',
    '  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
    '  xsi:schemaLocation="http://www.imsglobal.org/xsd/imscp_v1p1 http://www.imsglobal.org/xsd/qti/qtiv2p1/imscp_v1p2.xsd">',
    '  <metadata>',
    '    <schema>QTI Package</schema>',
    '    <schemaversion>2.1</schemaversion>',
    `    <lom xmlns="http://www.imsglobal.org/xsd/imsmd_v1p2">`,
    `      <general><title><langstring>${xmlEscape(`${bank.code} — ${bank.title}`)}</langstring></title></general>`,
    '    </lom>',
    '  </metadata>',
    '  <organizations/>',
    '  <resources>',
    resources,
    '  </resources>',
    '</manifest>'
  ].join('\n');
}

/** Builds the whole QTI 2.1 package zip and downloads it. Reports skipped questions. */
export async function exportBankToQti(
  bank: QuestionBankRecord,
  questions: QuestionRecord[]
): Promise<QtiExportResult> {
  const skipped: QtiExportResult['skipped'] = [];
  const files: Array<{ identifier: string; xml: string }> = [];

  questions.forEach((question, index) => {
    const serial = question.serialCode || `Q${index + 1}`;
    if (question.reported || !isQuestionHealthy(question)) {
      skipped.push({
        serialCode: serial,
        reason: 'question is reported or failed the quality check'
      });
      return;
    }
    if (question.type === 'true_false' && (!question.options || question.options.length < 2)) {
      // True/false questions may leave options implicit; supply the canonical pair.
      question = { ...question, options: ['True', 'False'] };
    }
    const built = buildQtiItemXml(question, index);
    if (!built) {
      skipped.push({
        serialCode: serial,
        reason: 'answer does not match any option / not numeric'
      });
      return;
    }
    files.push(built);
  });

  // Lazy: JSZip only loads when a student actually exports (plan 017 — keeps ~95 kB off the entry chunk).
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  zip.file(
    'imsmanifest.xml',
    buildQtiManifest(
      bank,
      files.map((f) => f.identifier)
    )
  );
  for (const file of files) {
    zip.file(`items/${file.identifier.replace(/^ITEM-/, '')}.xml`, file.xml);
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  downloadBlob(`${bank.code.toLowerCase()}-qti21.zip`, blob);
  return { exported: files.length, skipped };
}
