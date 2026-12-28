import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface SourcePositionIndexData {
  /** UTF-8 byte offsets for each UTF-16 character boundary, including EOF. */
  byteOffsets: number[];
  /** UTF-16 offsets corresponding to `byteOffsets`. */
  charOffsets: number[];
  /** UTF-16 offsets immediately after each line feed, including the first line. */
  lineStartCharOffsets: number[];
  totalBytes: number;
  contentLength: number;
}

/**
 * An immutable lookup index for converting source byte offsets to editor
 * positions. Building the index is linear in the file size and is shared by
 * every issue in that file.
 */
export class SourcePositionIndex {
  private readonly data: SourcePositionIndexData;

  constructor(content: string) {
    const byteOffsets = [0];
    const charOffsets = [0];
    const lineStartCharOffsets = [0];
    let byteOffset = 0;
    let charOffset = 0;

    // Match the UTF-8 rules used by the core conversion helper while avoiding
    // a full-file encode for every lookup. Lone UTF-16 surrogates are treated
    // as three-byte code units, just like the core helper.
    for (let index = 0; index < content.length; index += 1) {
      const charCode = content.charCodeAt(index);
      let codeUnits = 1;
      let byteLength = charCode < 0x80 ? 1 : charCode < 0x800 ? 2 : 3;

      if (charCode >= 0xd800 && charCode <= 0xdbff && index + 1 < content.length) {
        const nextCode = content.charCodeAt(index + 1);
        if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
          codeUnits = 2;
          byteLength = 4;
          index += 1;
        }
      }

      byteOffset += byteLength;
      charOffset += codeUnits;
      byteOffsets.push(byteOffset);
      charOffsets.push(charOffset);

      if (content.charCodeAt(index) === 0x0a) {
        lineStartCharOffsets.push(charOffset);
      }
    }

    this.data = {
      byteOffsets,
      charOffsets,
      lineStartCharOffsets,
      totalBytes: byteOffset,
      contentLength: content.length,
    };
  }

  /** Return the UTF-16 offset for an exact UTF-8 character boundary. */
  charOffset(byteOffset: number): number | null {
    if (byteOffset < 0 || byteOffset > this.data.totalBytes) {
      return null;
    }

    let low = 0;
    let high = this.data.byteOffsets.length - 1;
    while (low <= high) {
      const middle = (low + high) >>> 1;
      const candidate = this.data.byteOffsets[middle];
      if (candidate === byteOffset) {
        return this.data.charOffsets[middle];
      }
      if (candidate < byteOffset) {
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    return null;
  }

  /**
   * Resolve a byte offset using the same best-effort behavior as the previous
   * utility. Invalid or non-boundary offsets clamp to EOF.
   */
  lineColumn(byteOffset: number): { line: number; column: number } {
    const charOffset = this.charOffset(byteOffset) ?? this.data.contentLength;
    let low = 0;
    let high = this.data.lineStartCharOffsets.length - 1;
    let lineStartIndex = 0;

    while (low <= high) {
      const middle = (low + high) >>> 1;
      if (this.data.lineStartCharOffsets[middle] <= charOffset) {
        lineStartIndex = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }

    return {
      line: lineStartIndex + 1,
      column: charOffset - this.data.lineStartCharOffsets[lineStartIndex] + 1,
    };
  }
}

export function createSourcePositionIndex(content: string): SourcePositionIndex {
  return new SourcePositionIndex(content);
}

/**
 * Convert a UTF-8 byte offset into a line:column position within a string.
 * Lines are 1-indexed, columns are 1-indexed.
 *
 * Handles UTF-8 to UTF-16 conversion internally since JavaScript strings
 * use UTF-16 encoding while FlowScope spans use UTF-8 byte offsets.
 *
 * @param content - The string content
 * @param byteOffset - UTF-8 byte offset from the start of the string
 * @returns Line and column (both 1-indexed), or { line: 1, column: 1 } if conversion fails
 */
export function byteOffsetToLineColumn(
  content: string,
  byteOffset: number
): { line: number; column: number } {
  // Handle edge cases - empty content or negative offset
  if (!content || byteOffset < 0) {
    return { line: 1, column: 1 };
  }

  return new SourcePositionIndex(content).lineColumn(byteOffset);
}
