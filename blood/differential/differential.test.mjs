import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cases, requestCases, sqlfluffCases } from './cases.mjs';
import { compare, compareCall } from './compare.mjs';

test('external fixtures preserve whole documents and map supported dialects', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'flowscope-fixtures-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sql = '-- sample\r\nSELECT 1;\r\nGO\r\nSELECT * FROM;';
  for (const dialect of ['tsql', 'postgres', 'sparksql', 'databricks', 'unrecognized']) {
    const folder = join(root, 'test', 'fixtures', 'dialects', dialect);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'example.sql'), sql);
    writeFileSync(join(folder, 'example.yml'), 'ignored');
  }
  const results = [...sqlfluffCases(root)];
  assert.deepEqual(
    results.map(({ id, request }) => [id, request.dialect]),
    [
      ['analyze/sqlfluff/databricks/example.sql', 'databricks'],
      ['split/sqlfluff/databricks/example.sql', 'databricks'],
      ['analyze/sqlfluff/postgres/example.sql', 'postgres'],
      ['split/sqlfluff/postgres/example.sql', 'postgres'],
      ['analyze/sqlfluff/sparksql/example.sql', 'sparksql'],
      ['split/sqlfluff/sparksql/example.sql', 'sparksql'],
      ['analyze/sqlfluff/tsql/example.sql', 'mssql'],
      ['split/sqlfluff/tsql/example.sql', 'mssql'],
    ]
  );
  for (const { request } of results) assert.equal(request.sql, sql);
  const lint = [...sqlfluffCases(root, true)];
  assert.equal(lint.length, 4);
  for (const [i, { id, request }] of lint.entries()) {
    assert.equal(id, results[2 * i].id.replace('/sqlfluff/', '/sqlfluff-lint/'));
    assert.deepEqual(request, { ...results[2 * i].request, options: { lint: { enabled: true } } });
  }
});

test('exact compares JSON values, ignoring only volatile schema timestamps', () => {
  const table = (updatedAt) => ({ resolvedSchema: { tables: [{ name: 't', updatedAt }] } });
  const reference = table('2025-02-01T01:02:03.000+00:00');
  assert.equal(compare(reference, table('2026-05-03T01:00:00Z')).status, 'exact');
  assert.equal(compare(reference, table('')).status, 'different');
  assert.equal(
    compare(reference, { resolvedSchema: { tables: [{ name: 't' }] } }).status,
    'different'
  );
  assert.equal(compare({ updatedAt: 'a' }, { updatedAt: 'b' }).status, 'different');
  assert.equal(compare({ a: 1, b: 2 }, { b: 2, a: 1 }).status, 'exact');
});

test('semantic comparison is order-independent only for graph, issues and schema tables', () => {
  const a = { id: 'a', code: 'X', name: 't', schema: 'first', message: 'first' };
  const b = { id: 'b', code: 'X', name: 't', schema: 'second', message: 'second' };
  const unordered = (list) => ({
    nodes: list,
    edges: list,
    issues: list,
    resolvedSchema: { tables: list },
  });
  const result = compare(unordered([a, b]), unordered([b, a]));
  assert.equal(result.status, 'order');
  assert.equal(result.fields.length, 4);
  assert.equal(result.fields[0].diffs[0].path, '$.nodes[0].id');
  for (const field of ['statements', 'items', 'columnsInScope', 'tablesInScope']) {
    assert.equal(compare({ [field]: [a, b] }, { [field]: [b, a] }).status, 'different');
  }
  const columns = (columns) => ({ resolvedSchema: { tables: [{ name: 't', columns }] } });
  assert.equal(compare(columns([a, b]), columns([b, a])).status, 'different');
});

test('semantic comparison preserves duplicate counts, IDs, offsets and parallel arrays', () => {
  const a = { id: 'a', span: { start: 1, end: 2 }, metadata: { occurrenceStatementIds: [0, 1] } };
  const b = { id: 'b' };
  const graph = (...nodes) => ({ nodes });
  assert.equal(compare(graph(a, b), graph(b, b)).status, 'different');
  assert.equal(compare(graph(a, a), graph(a)).status, 'different');
  assert.equal(compare(graph(a), graph({ ...a, id: 'other' })).status, 'different');
  const changed = compare(graph(a, b), graph(b, { ...a, span: { start: 0, end: 2 } }));
  assert.equal(changed.status, 'different');
  assert.deepEqual(changed.fields[0].diffs, [
    { path: '$.nodes[0].span.start', bloodPath: '$.nodes[1].span.start', rust: 1, blood: 0 },
  ]);
  const reordered = graph({ ...a, metadata: { occurrenceStatementIds: [1, 0] } });
  assert.equal(compare(graph(a), reordered).status, 'different');
});

test('large differences in one field do not hide other fields or missing values', () => {
  const left = { statements: [1, 2, 3], summary: { hasErrors: false }, issues: [{ code: 'A' }] };
  const right = { statements: [], summary: { hasErrors: true }, 'extra.key': null };
  const result = compare(left, right, 1);
  assert.equal(result.status, 'different');
  assert.deepEqual(
    result.fields.flatMap((f) => f.diffs.map((d) => d.path)),
    ['$.statements.length', '$.summary.hasErrors', '$.issues', '$["extra.key"]']
  );
});

test('issue diagnostics identify the rule when only the span changed', () => {
  const response = (start) => ({ issues: [{ code: 'LINT_CV_002', span: { start, end: 20 } }] });
  const result = compare(response(5), response(6));
  const diff = result.fields[0].diffs[0];
  assert.equal(diff.path, '$.issues[0].span.start');
  assert.equal(diff.issueCode, 'LINT_CV_002');
});

test('invalid output and traps cannot count as a matching structured error', () => {
  for (const read of [
    () => null,
    () => 'null',
    () => '[]',
    () => '{',
    () => {
      throw new Error('trap');
    },
  ]) {
    assert.equal(compareCall({ read }, { read }, 'read', '{}').status, 'error');
  }
  const echo = { read: (s) => s };
  assert.equal(compareCall(echo, echo, 'read', { error: 'invalid' }).status, 'exact');
});

test('legacy parse exceptions compare by value, distinct from returned JSON and traps', () => {
  const parseError = (message) => ({
    analyze_sql() {
      throw 'Parse error: ' + message;
    },
  });
  const a = parseError('invalid');
  const b = { analyze_sql: () => '{"thrown":"Parse error: invalid"}' };
  assert.equal(compareCall(a, a, 'analyze_sql', 'SELECT FROM').status, 'exact');
  assert.equal(
    compareCall(a, parseError('different'), 'analyze_sql', 'SELECT FROM').status,
    'different'
  );
  assert.equal(compareCall(a, b, 'analyze_sql', 'SELECT FROM').status, 'different');
});

test('only a full observed variant can resolve a first-pass mismatch', () => {
  const run = (...values) => ({ read: () => JSON.stringify(values.shift()) });
  const first = { items: [{ label: 'price' }], clause: 'where' };
  const actual = { items: [{ label: 'price', detail: 'FLOAT' }], clause: 'select' };
  const different = compareCall(
    run(first),
    run(actual),
    'read',
    {},
    {
      repeats: 2,
      oracle: run({ ...first, items: actual.items }, { ...first, clause: actual.clause }),
    }
  );
  assert.equal(different.status, 'different');
  assert.deepEqual(different.oracle, {
    calls: 2,
    changes: { items: 'different', clause: 'different' },
  });
  const verified = compareCall(
    run(first),
    run(actual),
    'read',
    {},
    {
      repeats: 5,
      oracle: run(first, actual),
    }
  );
  assert.equal(verified.status, 'variant');
  assert.equal(verified.oracle.calls, 2);
  assert.equal(verified.oracle.match, 'exact');
  assert.equal(verified.fields[0].diffs[0].path, '$.items[0].detail');
  assert.equal(compareCall(run(first), run(first), 'read', {}, { repeats: 5 }).status, 'exact');
  assert.equal(compareCall(run(first), run(actual), 'read', {}, { repeats: 1 }).status, 'error');
});

test('parallel edge diagnostics retain IDs, endpoints, all properties and multiplicity', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }];
  const edge = { id: 'one', from: 'a', to: 'b', type: 'data_flow', statementIds: [0] };
  const other = { ...edge, id: 'two', expression: 'x + 1' };
  const alternate = [
    { ...edge, id: 'two' },
    { ...other, id: 'three' },
  ];
  const graph = (edges) => ({ read: () => JSON.stringify({ nodes, edges }) });
  const check = (edges, options) =>
    compareCall(graph([edge, other]), graph(edges), 'read', {}, options);
  const ids = check(alternate, { repeats: 1, oracle: graph([{ ...edge, id: 'four' }, other]) });
  assert.equal(ids.status, 'different');
  assert.equal(ids.edgeIdsOnly, true);
  assert.deepEqual(ids.oracle.edgeGroups, { total: 1, changed: 1, unseen: 1 });
  assert.deepEqual(ids.fields[0].diffs[0], { path: '$.edges[0].id', rust: 'one', blood: 'two' });
  const variant = check(alternate, { repeats: 1, oracle: graph([...alternate].reverse()) });
  assert.equal(variant.status, 'variant');
  assert.equal(variant.oracle.match, 'order');
  assert.deepEqual(variant.oracle.edgeGroups, { total: 1, changed: 1, unseen: 0 });
  for (const edges of [
    [edge],
    [edge, { ...other, id: 'one' }],
    [edge, { ...edge, id: 'three' }],
    [edge, { ...other, to: 'a' }],
    [edge, { ...other, from: 'b', to: 'a' }],
    [edge, { ...other, statementIds: [0, 1] }],
    [edge, { ...other, approximate: true }],
    [edge, { ...other, metadata: { source: 'test' } }],
  ]) {
    const result = check(edges);
    assert.equal(result.status, 'different');
    assert.equal(result.edgeIdsOnly, undefined);
  }
});

test('seeing every edge group separately never awards whole-response parity', () => {
  const graph = (x, y) =>
    JSON.stringify({
      nodes: [{ id: 'a' }, { id: 'b' }],
      edges: [
        { id: x, from: 'a', to: 'b' },
        { id: y, from: 'b', to: 'a' },
      ],
    });
  const probes = [graph('new-x', 'y'), graph('x', 'new-y')];
  const result = compareCall(
    { read: () => graph('x', 'y') },
    { read: () => graph('new-x', 'new-y') },
    'read',
    {},
    { repeats: 2, oracle: { read: () => probes.shift() } }
  );
  assert.deepEqual(result.oracle.edgeGroups, { total: 2, changed: 2, unseen: 0 });
  assert.equal(result.status, 'different');
});

test('request replay preserves repeated calls, order, input and suite metadata', () => {
  const row = {
    suite: 'completion_items',
    test: 'cursor',
    command: 'completion-items',
    request: { sql: 'SELECT\n', dialect: 'duckdb', cursorOffset: 7 },
  };
  const entries = [1, 2].map((i) => ({ ...row, id: 'items/completion_items/cursor/' + i }));
  const text = entries.map((entry) => JSON.stringify(entry)).join('\r\n') + '\r\n';
  assert.deepEqual([...requestCases(text)], entries);
  assert.throws(() => [...requestCases(text + text)], /line 3: Duplicate request ID/);
  assert.throws(() => [...requestCases(text + '{')], /line 3/);
  for (const invalid of [
    { command: 'completion-context' },
    { id: 'items/completion_items/cursor/0' },
    { suite: 'different' },
    { request: null },
    { request: [] },
  ]) {
    assert.throws(() => [...requestCases(JSON.stringify({ ...entries[0], ...invalid }))], /line 1/);
  }
});

test('fixture coverage is shared across APIs and option variants, with unique case IDs', () => {
  const entries = [...cases()];
  const ids = new Set(entries.map((entry) => entry.id));
  assert.equal(ids.size, entries.length);
  const fixtures = entries.filter((entry) => entry.id.startsWith('analyze/fixture/'));
  assert.ok(fixtures.length > 0);
  for (const entry of fixtures) {
    for (const prefix of [
      'context/fixture',
      'items/fixture',
      'split/fixture',
      'legacy/fixture',
      'analyze/tables',
      'analyze/lint',
    ]) {
      assert.ok(ids.has(entry.id.replace('analyze/fixture', prefix)), entry.id);
    }
  }
  const byId = new Map(entries.map(({ id, request }) => [id, request]));
  assert.equal(byId.get('analyze/fixture/templated/dbt_ref.sql').templateConfig.mode, 'dbt');
  assert.ok(byId.get('analyze/schema/oracle/insert_bare_star.sql').schema.tables.length);
  const utf8 = byId.get('context/encoding/utf8');
  const utf16 = byId.get('context/encoding/utf16');
  assert.notEqual(utf8.cursorOffset, utf16.cursorOffset);
  assert.equal(utf8.cursorOffset, Buffer.byteLength(utf16.sql.slice(0, utf16.cursorOffset)));
});
