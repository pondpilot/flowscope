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
