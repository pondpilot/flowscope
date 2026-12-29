import { describe, expect, it } from 'vitest';
import { byteOffsetToLineColumn, createSourcePositionIndex } from '../utils';

describe('source position index', () => {
  it('resolves ASCII offsets and line boundaries', () => {
    const content = 'SELECT 1\nFROM table';
    const index = createSourcePositionIndex(content);

    expect(index.lineColumn(0)).toEqual({ line: 1, column: 1 });
    expect(index.lineColumn(7)).toEqual({ line: 1, column: 8 });
    expect(index.lineColumn(9)).toEqual({ line: 2, column: 1 });
    expect(index.lineColumn(content.length)).toEqual({ line: 2, column: 11 });
  });

  it('accounts for multibyte characters and UTF-16 surrogate pairs', () => {
    const content = 'é😀\nSELECT';
    const index = createSourcePositionIndex(content);

    // é is two UTF-8 bytes and 😀 is four UTF-8 bytes / two UTF-16 units.
    expect(index.charOffset(0)).toBe(0);
    expect(index.charOffset(2)).toBe(1);
    expect(index.charOffset(6)).toBe(3);
    expect(index.lineColumn(6)).toEqual({ line: 1, column: 4 });
    expect(index.lineColumn(7)).toEqual({ line: 2, column: 1 });
  });

  it('preserves best-effort clamping for invalid offsets', () => {
    const content = 'SELECT\n1';

    expect(byteOffsetToLineColumn('', 0)).toEqual({ line: 1, column: 1 });
    expect(byteOffsetToLineColumn(content, -1)).toEqual({ line: 1, column: 1 });
    expect(byteOffsetToLineColumn(content, 99)).toEqual({ line: 2, column: 2 });
    expect(byteOffsetToLineColumn(content, 1.5)).toEqual({ line: 2, column: 2 });
  });
});
