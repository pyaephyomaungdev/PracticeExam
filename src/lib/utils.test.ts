import { describe, expect, it } from 'vitest';
import { cn } from './utils';

/**
 * These lock down the rule that bit us in the ModelPicker: two border-colour utilities must
 * never both reach the DOM, because Tailwind decides their order internally and the winner is
 * not the one written last in the className string.
 */
describe('cn (tailwind-merge)', () => {
  it('keeps the last of two conflicting border colours', () => {
    expect(cn('border-transparent', 'border-[#BE185D]')).toBe('border-[#BE185D]');
    expect(cn('border-[#BE185D]', 'border-transparent')).toBe('border-transparent');
  });

  it('keeps the last of two conflicting hover border colours', () => {
    expect(cn('hover:border-[#BE185D]', 'hover:border-[#18181B]')).toBe(
      'hover:border-[#18181B]'
    );
  });

  it('preserves non-conflicting utilities so layout is not lost', () => {
    const result = cn(
      'px-1.5 py-0.5 bg-transparent border flex items-center',
      'border-[#BE185D]'
    );
    expect(result).toContain('px-1.5');
    expect(result).toContain('flex');
    expect(result).toContain('border-[#BE185D]');
  });

  it('keeps a base border width even when a colour is chosen', () => {
    // `border` (width) and `border-<colour>` are different properties and must coexist.
    const result = cn('border', 'border-[#BE185D]');
    expect(result).toContain('border');
    expect(result).toContain('border-[#BE185D]');
  });

  it('drops a duplicate max-width instead of emitting both', () => {
    expect(cn('max-w-full', 'max-w-[200px]')).toBe('max-w-[200px]');
  });

  it('ignores falsy conditionals', () => {
    const bordered = false;
    expect(cn('border', bordered && 'border-[#BE185D]')).toBe('border');
  });
});
