import { describe, expect, it } from 'vitest';
import { GLYPH_H, glyphFor, measureGrid } from '../src/render/strokefont';

describe('stroke font', () => {
  it('has real glyphs for all letters, digits and common punctuation', () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:!?-+/()<>[]%*=\'"';
    const fallback = JSON.stringify(glyphFor('©')); // unknown char → box
    for (const ch of chars) {
      const g = glyphFor(ch);
      expect(g.length, `missing glyph for ${ch}`).toBeGreaterThan(0);
      expect(JSON.stringify(g), `fallback used for ${ch}`).not.toBe(fallback);
    }
  });

  it('lowercase maps to uppercase', () => {
    expect(glyphFor('a')).toBe(glyphFor('A'));
  });

  it('glyph coordinates stay within the cell', () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    for (const ch of chars) {
      for (const stroke of glyphFor(ch)) {
        for (const [x, y] of stroke) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(4.5);
          expect(y).toBeGreaterThanOrEqual(-1.5);
          expect(y).toBeLessThanOrEqual(GLYPH_H + 0.6);
        }
      }
    }
  });

  it('measures string widths monotonically', () => {
    expect(measureGrid('')).toBe(0);
    expect(measureGrid('AB')).toBeGreaterThan(measureGrid('A'));
  });
});
