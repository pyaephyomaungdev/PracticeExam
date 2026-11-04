import { describe, expect, it } from 'vitest';
import {
  latexToUnicode,
  plainSlideText,
  slideDeckFileBase,
  slideDeckToPptx,
  slideTitleText
} from './slideExport';
import type { SlideDeckArtifact } from '../../worker/tools/studyForge';

const deck: SlideDeckArtifact = {
  kind: 'slide_deck',
  title: 'Circuits **Review**',
  slides: [
    {
      title: 'Ohm’s law',
      bullets: ['$V = IR$ across a resistor', '**Key** point with `code`'],
      notes: 'Say it slowly'
    },
    { title: 'မြန်မာ စာသား', bullets: ['Series circuits'] }
  ]
} as SlideDeckArtifact;

describe('plainSlideText', () => {
  it('strips markdown emphasis, code ticks and inline LaTeX', () => {
    expect(plainSlideText('**Key** point with `code`')).toBe('Key point with code');
    expect(plainSlideText('$V = IR$ across')).toBe('V = IR across');
  });
  it('keeps Myanmar text intact', () => {
    expect(plainSlideText('မြန်မာ စာသား')).toBe('မြန်မာ စာသား');
  });
});

describe('latexToUnicode', () => {
  it('renders inverse-function notation without raw braces or backslashes', () => {
    expect(latexToUnicode('To find f^{-1}(x), swap x and y')).toBe('To find f⁻¹(x), swap x and y');
    expect(latexToUnicode('(f \\circ f^{-1})(x) = x')).toBe('(f ∘ f⁻¹)(x) = x');
    expect(latexToUnicode('(f^{-1} \\circ f)(x) = x')).toBe('(f⁻¹ ∘ f)(x) = x');
  });
  it('handles fractions, roots, subscripts and Greek letters', () => {
    expect(latexToUnicode('\\frac{a+b}{2}')).toBe('(a+b)/(2)');
    expect(latexToUnicode('\\sqrt{x}')).toBe('√(x)');
    expect(latexToUnicode('x_{n} + x_1')).toBe('xₙ + x₁');
    expect(latexToUnicode('\\Delta = b^2 - 4ac')).toBe('Δ = b² - 4ac');
    expect(latexToUnicode('\\theta \\leq \\pi')).toBe('θ ≤ π');
  });
  it('falls back to readable notation for unmappable scripts', () => {
    expect(latexToUnicode('x^{2k+1}')).toBe('x^(2k+1)');
  });
  it('leaves ordinary Myanmar and English text unchanged', () => {
    expect(latexToUnicode('မြန်မာ စာသား and plain text')).toBe('မြန်မာ စာသား and plain text');
  });
});

describe('slideTitleText', () => {
  it('drops the redundant leading "Slide N:" prefix', () => {
    expect(slideTitleText('Slide 9: Inverse Functions')).toBe('Inverse Functions');
    expect(slideTitleText('Ohm’s law')).toBe('Ohm’s law');
  });
});

describe('slideDeckFileBase', () => {
  it('produces a safe filename, keeping letters from any script', () => {
    expect(slideDeckFileBase('Circuits: Review / 2026!')).toBe('Circuits-Review-2026');
    expect(slideDeckFileBase('!!!')).toBe('slide-deck');
  });
});

describe('slideDeckToPptx', () => {
  it('builds a PPTX package with a cover plus one slide per artifact slide', async () => {
    const blob = await slideDeckToPptx(deck);
    expect(blob.size).toBeGreaterThan(1000);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // PPTX is a zip archive: starts with "PK".
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
    const text = new TextDecoder('latin1').decode(bytes);
    // Cover + 2 content slides = 3 slide parts.
    expect(text).toContain('ppt/slides/slide3.xml');
    expect(text).not.toContain('ppt/slides/slide4.xml');
  }, 20000);
});
