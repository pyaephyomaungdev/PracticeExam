import type { ToolId } from '../db/database';

export interface ToolCatalogEntry {
  id: ToolId;
  name: string;
  badge: string;
  category: 'research_ingestion' | 'visual_interactive' | 'pedagogy_intuition';
  description: string;
  defaultEnabled: boolean;
}

export const TOOL_REGISTRY: ToolCatalogEntry[] = [
  {
    id: 'web_search',
    name: 'Past Exam & Academic Web Search',
    badge: 'GITHUB + STACKEXCHANGE + WIKI',
    category: 'research_ingestion',
    description:
      'Resolves university course codes (e.g. MATH 1201, CS 1101) and blends real past-paper archetypes with verified solutions.',
    defaultEnabled: true
  },
  {
    id: 'youtube_transcribe',
    name: 'YouTube Lecture Transcriber',
    badge: 'INNERTUBE TIMED CAPTIONS',
    category: 'research_ingestion',
    description:
      'Automatically detects embedded YouTube links in HTML/PDF/DOCX files or direct URLs and extracts timestamped lecture captions.',
    defaultEnabled: true
  },
  {
    id: 'document_ingestor',
    name: 'Multi-Format Document Ingestor',
    badge: 'PDF • DOCX • HTML • OCR',
    category: 'research_ingestion',
    description:
      'Parses PDFs, Word docs, course HTML files (with safe DOM sanitization), Markdown, and quiz screenshots locally.',
    defaultEnabled: true
  },
  {
    id: 'url_webpage_reader',
    name: 'Direct Webpage & Syllabus Reader',
    badge: 'LIVE URL SCRAPER',
    category: 'research_ingestion',
    description:
      'Fetches and extracts clean academic text + embedded YouTube lectures from any public course webpage, OpenStax chapter, or blog link.',
    defaultEnabled: true
  },
  {
    id: 'diagram_generator',
    name: 'Dynamic Parametric Diagram Generator',
    badge: 'SVG PLOTS & FIGURES',
    category: 'visual_interactive',
    description:
      'Attaches crisp SVG function curves, geometry triangles, free-body force diagrams, and CS state graphs that update when numbers mutate.',
    defaultEnabled: true
  },
  {
    id: 'interactive_playground',
    name: 'Gemini Canvas Interactive Playground',
    badge: 'LIVE SLIDER SANDBOX',
    category: 'visual_interactive',
    description:
      'Embeds an interactive parameter slider canvas inside explanations so students can drag variables and watch the curve & answer react live.',
    defaultEnabled: true
  },
  {
    id: 'eli5_intuition',
    name: 'Zero-to-Hero ELI5 Analogy & Trap Alert',
    badge: 'BEGINNER INTUITION',
    category: 'pedagogy_intuition',
    description:
      'Translates abstract formulas into everyday real-world analogies and highlights the #1 Common Exam Trap so any student understands immediately.',
    defaultEnabled: true
  },
  {
    id: 'formula_cheat_sheet',
    name: 'Pocket Formula & Variable Cheat Sheet',
    badge: 'BANK REFERENCE SHEET',
    category: 'pedagogy_intuition',
    description:
      'Synthesizes a high-yield formula pocket sheet for the entire question bank showing when to use each equation and what every symbol means.',
    defaultEnabled: true
  }
];

export const ALL_TOOL_IDS: ToolId[] = TOOL_REGISTRY.map((t) => t.id);

/**
 * Auto-recommends which tools should be active based on the course title, code, and uploaded content.
 */
export function autoRecommendTools(params: {
  subjectCode: string;
  subjectTitle: string;
  hasYoutubeLinks: boolean;
  enableWebSearch: boolean;
}): ToolId[] {
  const active = new Set<ToolId>([
    'document_ingestor',
    'url_webpage_reader',
    'diagram_generator',
    'interactive_playground',
    'eli5_intuition',
    'formula_cheat_sheet'
  ]);

  if (params.enableWebSearch) {
    active.add('web_search');
  }
  if (params.hasYoutubeLinks) {
    active.add('youtube_transcribe');
  } else {
    active.add('youtube_transcribe');
  }

  return Array.from(active);
}
