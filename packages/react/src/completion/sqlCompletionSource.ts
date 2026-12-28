import type {
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from '@codemirror/autocomplete';
import {
  completionItems,
  type CompletionToken,
  type Dialect,
  type SchemaMetadata,
} from '@pondpilot/flowscope-core';

import { mapCompletionItem } from './mapCompletionItem';

export interface SqlCompletionSourceOptions {
  /** SQL dialect driving keyword/function filtering. Defaults to 'generic'. */
  getDialect?: () => Dialect;
  /** Optional schema catalog passed through to the engine for column resolution. */
  getSchema?: () => SchemaMetadata | undefined;
  /** Hook to surface engine errors without crashing the editor. */
  onError?: (error: unknown) => void;
}

function reportCompletionError(error: unknown, onError?: (error: unknown) => void): void {
  if (onError) {
    onError(error);
    return;
  }

  // Log only the message to avoid dumping the full error (which may embed
  // SQL/schema fragments) into shared consoles.
  console.warn(
    '[FlowScope] SQL completion failed:',
    error instanceof Error ? error.message : String(error)
  );
}

const IDENTIFIER_CONTINUATION = /^[\p{L}\p{N}_$]*$/u;
const REPLACEABLE_TOKEN_KINDS = new Set(['identifier', 'keyword']);

function resolveCompletionRange(
  token: CompletionToken | undefined,
  cursorOffset: number,
  docLength: number
): { from: number; to: number } {
  const clamp = (offset: number) => Math.max(0, Math.min(docLength, offset));
  const cursor = clamp(cursorOffset);

  if (!token || !REPLACEABLE_TOKEN_KINDS.has(token.kind ?? '')) {
    return { from: cursor, to: cursor };
  }

  const from = clamp(token.span.start);
  const to = Math.max(from, clamp(token.span.end));
  return { from, to };
}

/**
 * CodeMirror `CompletionSource` backed by flowscope's engine.
 *
 * The engine is multi-statement aware and handles clause detection itself, so
 * we pass the full document plus the UTF-16 cursor offset (CodeMirror positions
 * are UTF-16 code units, which matches `encoding: 'utf16'` on the request).
 */
export function createSqlCompletionSource(
  options: SqlCompletionSourceOptions = {}
): CompletionSource {
  const { getDialect, getSchema, onError } = options;
  let requestCounter = 0;

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const requestId = ++requestCounter;
    const sql = context.state.doc.toString();
    const cursorOffset = context.pos;
    const dialect = getDialect?.() ?? 'generic';
    const schema = getSchema?.();

    try {
      const result = await completionItems({
        sql,
        dialect,
        cursorOffset,
        schema,
        encoding: 'utf16',
      });

      if (context.aborted || requestId !== requestCounter) {
        return null;
      }

      if (result.error) {
        reportCompletionError(new Error(result.error), onError);
        return null;
      }

      if (!result.shouldShow || result.items.length === 0) {
        return null;
      }

      // Only replace the current token when the engine says the cursor is
      // inside an identifier/keyword. Trigger characters like `.`, `(`, and
      // `,` should stay in the document so qualified refs and function calls
      // remain intact.
      const { from, to } = resolveCompletionRange(
        result.token,
        cursorOffset,
        context.state.doc.length
      );

      const options = result.items.map(mapCompletionItem);
      // The engine matches only the prefix before the caret. CodeMirror
      // would filter on the entire replacement span, including a stale suffix.
      if (cursorOffset < to) return { from, to, options, filter: false };

      // Backspacing past the original prefix can expose candidates that the
      // engine omitted from this result. Ask it again for the shorter prefix.
      const prefix = sql.slice(from, cursorOffset);
      return {
        from,
        to,
        options,
        validFor: (text) => text.startsWith(prefix) && IDENTIFIER_CONTINUATION.test(text),
      };
    } catch (error) {
      if (requestId !== requestCounter) {
        return null;
      }
      reportCompletionError(error, onError);
      return null;
    }
  };
}
