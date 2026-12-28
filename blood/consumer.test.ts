import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  analyzeSimple,
  analyzeSql,
  applyEdits,
  completionItems,
  edgesInStatement,
  getEngineVersion,
  initWasm,
  isWasmInitialized,
  nodesInStatement,
  resetWasm,
  splitStatements,
} from '../packages/core/src/index';
import { analyze_sql_json, get_version } from '../packages/core/wasm/flowscope_wasm.js';

beforeAll(async () => {
  const bytes = readFileSync(
    new URL('../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url)
  );
  const wasmUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
  try {
    const [first, second] = await Promise.all([initWasm({ wasmUrl }), initWasm()]);
    expect(second).toBe(first);
    expect(first.analyze_sql_json).toBe(analyze_sql_json);
    expect(isWasmInitialized()).toBe(true);
    expect(getEngineVersion()).toBe(get_version());
  } finally {
    URL.revokeObjectURL(wasmUrl);
  }
});

afterAll(() => resetWasm());

it('exposes multi-file dbt results through the package graph helpers', async () => {
  const result = await analyzeSql({
    sql: '',
    dialect: 'postgres',
    files: [
      { name: 'models/orders.sql', content: 'SELECT id FROM raw_orders' },
      { name: 'models/revenue.sql', content: "SELECT id FROM {{ ref('orders') }}" },
    ],
    templateConfig: { mode: 'dbt' },
  });
  expect(result.summary.hasErrors).toBe(false);
  expect(result.statements[1].resolvedSql).toBe('SELECT id FROM orders');
  expect(nodesInStatement(result, 1)).toContainEqual(
    expect.objectContaining({ label: 'orders', statementIds: [0, 1] })
  );
  expect(edgesInStatement(result, 0)).toContainEqual(
    expect.objectContaining({ type: 'cross_statement', statementIds: [0, 1] })
  );
});

it('applies byte-based lint edits and reparses the output', async () => {
  const sql = "select '☕' AS sample, ID from users";
  const result = await analyzeSql({ sql, dialect: 'generic', options: { lint: {} } });
  const fix = result.issues.find((issue) => issue.code === 'LINT_CP_002')?.autofix;
  expect(fix?.applicability).toBe('safe');
  const edited = applyEdits(sql, fix!.edits);
  expect(edited).toBe("select '☕' AS sample, id from users");
  expect((await analyzeSimple(edited)).summary.hasErrors).toBe(false);
});

it('rebases statement-relative AL01 and AL02 edits after Unicode and comments', async () => {
  const prefix = "SELECT '🚀'; /* leading ☕ */ ";
  const sql = prefix + 'SELECT u.id ident FROM users u';
  const result = await analyzeSql({ sql, dialect: 'generic', options: { lint: {} } });
  const start = result.statements[1].span!.start;
  expect(start).toBe(new TextEncoder().encode(prefix).length);
  const aliases = result.issues.filter(
    (issue) => issue.code === 'LINT_AL_001' || issue.code === 'LINT_AL_002'
  );
  expect(aliases).toHaveLength(2);
  const edits = aliases.flatMap((issue) => {
    expect(issue.statementIndex).toBe(1);
    return issue.autofix!.edits.map(({ span, replacement }) => {
      expect(issue.span!.start).toBe(start + span.start);
      return { span: { start: start + span.start, end: start + span.end }, replacement };
    });
  });
  const edited = applyEdits(sql, edits);
  expect(edited).toBe(prefix + 'SELECT u.id AS ident FROM users AS u');
  expect((await analyzeSimple(edited)).summary.hasErrors).toBe(false);
});

it('preserves UTF-16 ranges between editor splitting and completion', async () => {
  const sql = "SELECT '🚀'; SELECT u.na FROM users u";
  const request = { sql, encoding: 'utf16', dialect: 'postgres' } as const;
  const cursorOffset = sql.indexOf(' FROM');
  const { statements } = await splitStatements(request);
  expect(sql.slice(statements[1].start, statements[1].end)).toBe('SELECT u.na FROM users u');
  const result = await completionItems({
    ...request,
    cursorOffset,
    schema: { tables: [{ name: 'users', columns: [{ name: 'name' }] }] },
  });
  expect(result.token?.span).toEqual({ start: cursorOffset - 2, end: cursorOffset });
  expect(result.items).toContainEqual(expect.objectContaining({ label: 'name' }));
});

it('recovers a DuckDB CASE gap without inventing an alias or replacement span', async () => {
  const sql = "SELECT '🚀' AS prev, CASE WHEN d.id > 0 THEN  END FROM (SELECT 1 AS id) d";
  const cursorOffset = sql.indexOf(' END');
  const request = { dialect: 'duckdb', encoding: 'utf16' } as const;
  const result = await completionItems({ ...request, sql, cursorOffset });
  const columns = result.items.filter((item) => item.kind === 'column');
  expect(columns.map((item) => item.insertText)).toEqual(['id', 'prev']);
  expect(result.token?.span).toBeUndefined();

  const edited = sql.slice(0, cursorOffset) + columns[1].insertText + sql.slice(cursorOffset);
  const inside = await completionItems({ ...request, sql: edited, cursorOffset: cursorOffset + 2 });
  expect(inside.token?.span).toEqual({ start: cursorOffset, end: cursorOffset + 4 });
  expect(inside.items[0].insertText).toBe('prev');
});

it('replaces the physical identifier inside an executable MySQL comment', async () => {
  const sql = "SELECT '🚀', /*!50000 u.email */ FROM users u";
  for (const cursorOffset of [sql.indexOf('email'), sql.indexOf('ail')]) {
    const result = await completionItems({
      dialect: 'mysql',
      sql,
      encoding: 'utf16',
      cursorOffset,
      schema: { tables: [{ name: 'users', columns: [{ name: 'employee' }] }] },
    });
    const span = result.token!.span;
    expect(sql.slice(span.start, span.end)).toBe('email');
    const edited = sql.slice(0, span.start) + result.items[0].insertText + sql.slice(span.end);
    expect(edited).toBe("SELECT '🚀', /*!50000 u.employee */ FROM users u");
  }
});

it('keeps a dialect-specific function replacement within its UTF-16 token', async () => {
  const sql = "SELECT '🚀', DATE_FOO(ts, '%Y')";
  const result = await completionItems({
    dialect: 'mysql',
    sql,
    encoding: 'utf16',
    cursorOffset: sql.indexOf('OO('),
  });
  const span = result.token!.span;
  expect(sql.slice(span.start, span.end)).toBe('DATE_FOO');
  const replacement = result.items[0].insertText;
  expect(sql.slice(0, span.start) + replacement + sql.slice(span.end)).toBe(
    "SELECT '🚀', DATE_FORMAT(ts, '%Y')"
  );
});

it('resolves the current batch and escapes Fabric column names in the editor', async () => {
  const sql = "SELECT '🚀' FROM stale u\nGO\nSELECT u. FROM users u";
  const result = await completionItems({
    dialect: 'fabric',
    sql,
    encoding: 'utf16',
    cursorOffset: sql.indexOf('u.') + 2,
    schema: {
      tables: [
        { name: 'stale', columns: [{ name: 'old' }] },
        { name: 'users', columns: [{ name: 'user id' }] },
      ],
    },
  });
  expect(result.items.map((item) => item.insertText)).toEqual(['[user id]']);
});
