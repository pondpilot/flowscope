import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import init, {
  initSync,
  export_json,
  export_html,
  export_mermaid,
  export_filename,
  export_to_duckdb_sql,
  export_csv_bundle,
  export_xlsx,
  analyze_and_export_sql,
  cleanup,
  get_version,
  analysis_buffer_size,
  analyze_sql,
  analyze_sql_json,
  completion_context_json,
  completion_items_json,
  split_statements_json,
} from '../packages/core/wasm/flowscope_wasm.js';

const bytes = readFileSync(
  new URL('../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url)
);
const module = new WebAssembly.Module(bytes);

test('the adapter targets the current core API and accepts compiled modules or bytes', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../packages/core/package.json', import.meta.url)));
  assert.equal(get_version(), pkg.version);
  initSync(module);
  assert.ok(JSON.parse(analyze_sql('SELECT 1')).tables);
  await init({ module_or_path: Promise.resolve(bytes) });
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM t')), { tables: ['t'] });
  await assert.rejects(init(new Response(null, { status: 404 })), /HTTP 404/);
  assert.throws(
    () => initSync(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)),
    /Expected the FlowScope/
  );
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM t')), { tables: ['t'] });
});

test('the portable module needs no imports and can load from an HTTP response', async () => {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const api = await init(new Response(bytes));
  assert.ok(api.memory instanceof WebAssembly.Memory);
  const sql = 'SELECT id, SUM(amount) AS total FROM orders GROUP BY id';
  const result = JSON.parse(analyze_sql_json(JSON.stringify({ sql, dialect: 'postgres' })));
  assert.equal(result.summary.hasErrors, false);
  assert.equal(result.summary.columnCount, 4);
  assert.equal(result.nodes.find((node) => node.label === 'total').aggregation.function, 'SUM');
  assert.deepEqual(JSON.parse(analyze_sql(sql)), { tables: ['orders'] });
  assert.throws(
    () => analyze_sql('SELECT * FROM'),
    (err) => /^Parse error:/.test(err)
  );
});

test('UTF-16 editor requests use code units for cursors and spans', () => {
  initSync({ module });
  const sql = "SELECT '😀'; SELECT a FROM users";
  const request = JSON.stringify({
    dialect: 'generic',
    sql,
    cursorOffset: sql.indexOf(' FROM'),
    encoding: 'utf16',
    schema: { tables: [{ name: 'users', columns: [{ name: 'age' }] }] },
  });
  const context = JSON.parse(completion_context_json(request));
  const items = JSON.parse(completion_items_json(request));
  const split = JSON.parse(split_statements_json(request));
  assert.deepEqual(split.statements, [
    { start: 0, end: 11 },
    { start: 13, end: sql.length },
  ]);
  assert.deepEqual(context.statementSpan, split.statements[1]);
  assert.equal(context.statementIndex, 1);
  assert.deepEqual(context.token.span, { start: 20, end: 21 });
  assert.deepEqual(items.token, context.token);
  assert.ok(items.items.some((item) => item.label === 'age'));
});

test('request errors are structured and do not poison subsequent calls', () => {
  initSync({ module: bytes });
  const invalid = JSON.parse(analyze_sql_json('{"sql":'));
  assert.equal(invalid.issues[0].code, 'INVALID_REQUEST');
  assert.equal(invalid.summary.hasErrors, true);
  assert.ok(JSON.parse(completion_context_json('{}')).error);
  assert.ok(JSON.parse(completion_items_json('{}')).error);
  assert.ok(JSON.parse(split_statements_json('{}')).error);
  const recovered = JSON.parse(
    analyze_sql_json(
      JSON.stringify({
        sql: 'SELECT 1; SELECT * FROM; SELECT 2',
        dialect: 'generic',
      })
    )
  );
  assert.equal(recovered.statements.length, 2);
  assert.equal(recovered.issues[0].code, 'PARSE_ERROR');
});

test('analysis buffers scale with projects and columns, with bounded speculation', () => {
  const project = { files: Array(98).fill({ content: 'SELECT 1' }) };
  assert.equal(analysis_buffer_size(140000, project), 2800000);
  assert.equal(analysis_buffer_size(140000, JSON.stringify(project)), 2800000);
  const wide = { schema: { tables: [{ columns: Array(1024).fill({}) }] } };
  assert.equal(analysis_buffer_size(80000, wide), 1024 * 1024);
  assert.equal(analysis_buffer_size(300000, { files: Array(200) }), 4 * 1024 * 1024);
  assert.equal(analysis_buffer_size(6000000, project), 6000000);
  assert.equal(analysis_buffer_size(300000, { sql: '/* long comment */' }), 512 * 1024);
  assert.equal(analysis_buffer_size(300000, '{'), 512 * 1024);
  assert.equal(analysis_buffer_size(120, {}), 65536);
});

test('failed speculative allocations fall back, retry exactly and free both buffers', async (t) => {
  const memory = new WebAssembly.Memory({ initial: 32 });
  const allocations = [];
  const frees = [];
  const calls = [];
  const exports = {
    memory,
    blood_alloc(size) {
      allocations.push(size);
      if (size > 1000000) return 0;
      return allocations.length === 1 ? 16 : 200000;
    },
    blood_free(ptr, size) {
      frees.push([ptr, size]);
    },
    flowscope_request(op, now, input, length, output, capacity) {
      calls.push([now, capacity]);
      return 700000n;
    },
    flowscope_export() {
      throw new Error('unexpected export');
    },
  };
  t.mock.method(WebAssembly, 'instantiate', async () => ({ instance: { exports } }));
  t.after(cleanup);
  await init(bytes);
  const json = JSON.stringify({ files: Array(80).fill({ content: 'x'.repeat(1000) }) });
  assert.equal(analyze_sql_json(json).length, 700000);
  assert.deepEqual(allocations, [json.length, json.length * 20, json.length, 700000]);
  assert.deepEqual(calls, [
    [calls[0][0], json.length],
    [calls[0][0], 700000],
  ]);
  assert.deepEqual(frees, [
    [200000, json.length],
    [200000, 700000],
    [16, json.length],
  ]);
});

test('only expanding exports reserve more than the input length', async (t) => {
  const sizes = [];
  const exports = {
    memory: new WebAssembly.Memory({ initial: 8 }),
    blood_alloc: () => 16,
    blood_free() {},
    flowscope_request() {
      throw new Error('unexpected analysis');
    },
    flowscope_export(op, now, input, length, output, capacity) {
      sizes.push(capacity);
      return 1n;
    },
  };
  t.mock.method(WebAssembly, 'instantiate', async () => ({ instance: { exports } }));
  t.after(cleanup);
  await init(bytes);
  const json = ' '.repeat(100000);
  export_json(json, { compact: true });
  export_json(json);
  export_to_duckdb_sql(json);
  export_mermaid(json);
  assert.deepEqual(sizes, [100000, 200000, 225000, 100000]);
});

test('responses larger than the first buffer survive retries and memory growth', () => {
  const api = initSync({ module });
  const request = JSON.stringify({
    dialect: 'generic',
    sql: 'SELECT ' + Array.from({ length: 1000 }, (_, i) => 'col_' + i).join(', ') + ' FROM t',
  });
  const response = analyze_sql_json(request);
  assert.ok(response.length > 512 * 1024);
  assert.equal(JSON.parse(response).summary.columnCount, 2000);
  const grown = api.memory.buffer.byteLength;
  for (let i = 0; i < 6; ++i) {
    assert.equal(analyze_sql_json(request), response);
  }
  assert.equal(api.memory.buffer.byteLength, grown);
});

test('a compiled module can be shared across workers without sharing engine state', async () => {
  const api = initSync(module);
  const before = api.memory.buffer.byteLength;
  const source = `
    import { parentPort, workerData } from 'node:worker_threads';
    const engine = await import(workerData.adapter);
    engine.initSync({ module: workerData.module });
    const sql = 'SELECT id FROM ' + workerData.name;
    parentPort.postMessage(JSON.parse(engine.analyze_sql(sql)));
  `;
  const url = new URL('data:text/javascript,' + encodeURIComponent(source));
  const adapter = new URL('../packages/core/wasm/flowscope_wasm.js', import.meta.url).href;
  await Promise.all(
    ['customer', 'orders'].map(async (name) => {
      const worker = new Worker(url, { workerData: { adapter, module, name } });
      const messages = [];
      worker.on('message', (value) => messages.push(value));
      const [code] = await once(worker, 'exit');
      assert.equal(code, 0);
      assert.deepEqual(messages, [{ tables: [name] }]);
    })
  );
  assert.equal(api.memory.buffer.byteLength, before);
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM parent')), { tables: ['parent'] });
});

test('source byte and recursion limits return diagnostics and leave the instance usable', () => {
  initSync(module);
  const analyze = (input) =>
    JSON.parse(analyze_sql_json(JSON.stringify({ dialect: 'generic', ...input })));
  // One multibyte character takes the file over the byte limit while keeping
  // its UTF-16 length below the same threshold.
  const content = ' '.repeat(10 * 1024 * 1024 - 2) + '葉';
  const large = analyze({ sql: '', files: [{ name: 'large.sql', content }] });
  assert.equal(large.issues[0].code, 'INVALID_REQUEST');
  assert.equal(large.issues[0].sourceName, 'large.sql');
  assert.match(large.issues[0].message, /10485761 bytes/);
  assert.equal(large.statements.length, 0);
  const deep = analyze({ sql: 'SELECT ' + '('.repeat(2000) + 'x' + ')'.repeat(2000) + ' FROM t' });
  assert.equal(deep.issues[0].code, 'PARSE_ERROR');
  assert.match(deep.issues[0].message, /recursion limit exceeded/);
  const nestedCalls = (depth) =>
    analyze({ sql: 'SELECT ' + 'abs('.repeat(depth) + '1' + ')'.repeat(depth), dialect: 'duckdb' });
  assert.equal(nestedCalls(40).summary.hasErrors, false);
  const calls = nestedCalls(1100);
  assert.equal(calls.issues[0].code, 'PARSE_ERROR');
  assert.match(calls.issues[0].message, /recursion limit exceeded/);
  // Statement dispatch and expression parsing have different stack costs.
  // Exercise both paths in the same instance used by the editor.
  for (const [dialect, outer, open, inner, close] of [
    ['trino', 'SELECT ', 'CASE 1 WHEN > ', '1', ' THEN 1 END'],
    ['postgres', 'SELECT ', 'CASE WHEN true THEN ', '1', ' ELSE 0 END'],
    ['sqlite', 'SELECT ', 'max(x) OVER (ORDER BY ', '1', ')'],
    ['mssql', '', 'BEGIN ', 'SELECT 1', '; END'],
  ]) {
    const nested = (depth) => outer + open.repeat(depth) + inner + close.repeat(depth);
    assert.equal(analyze({ dialect, sql: nested(45) }).summary.hasErrors, false, dialect);
    const limit = analyze({ dialect, sql: nested(150) });
    assert.equal(limit.issues[0].code, 'PARSE_ERROR', dialect);
    assert.match(limit.issues[0].message, /recursion limit exceeded/, dialect);
    const request = JSON.stringify({ dialect, sql: 'SELECT * FR', cursorOffset: 11 });
    assert.ok(
      JSON.parse(completion_items_json(request)).items.some((item) => item.label === 'FROM')
    );
  }
  const valid = analyze({ sql: 'SELECT id FROM users' });
  assert.equal(valid.summary.hasErrors, false);
  assert.equal(valid.summary.tableCount, 1);
});

test('reporting uses the same graph as analysis, including merged statement memberships', () => {
  initSync(module);
  const query = JSON.stringify({
    sql: "SELECT id FROM orders WHERE state='O''Hare'; SELECT amount FROM orders WHERE state='done'",
    dialect: 'postgres',
  });
  const result = JSON.parse(analyze_sql_json(query));
  const input = JSON.stringify({
    result,
    schema: 'audit',
    projectName: '<R&D>',
    exportedAt: '2026-09-10T12:13:14+02:00',
  });
  assert.deepEqual(JSON.parse(export_json(input)), result);
  assert.ok(export_json(input).includes('\n'));
  assert.ok(!export_json(JSON.stringify({ result, compact: true })).includes('\n'));
  const sql = export_to_duckdb_sql(input);
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS audit;/);
  assert.match(sql, /, 0, 'state = ''O''''Hare'''/);
  assert.match(sql, /, 1, 'state = ''done'''/);
  assert.doesNotMatch(sql, /, 0, 'state = ''done'''/);
  assert.match(analyze_and_export_sql(query), /INSERT INTO statements/);
  assert.throws(
    () => analyze_and_export_sql('{"sql":"SELECT * FROM","dialect":"generic"}'),
    /Analysis failed/
  );
  assert.match(export_html(input), /&lt;R&amp;D&gt;/);
  assert.match(export_mermaid(JSON.stringify({ result, view: 'all' })), /## Column View/);
  assert.throws(
    () => export_mermaid(JSON.stringify({ result, view: 'invalid' })),
    /Unknown export/
  );
});

test('both timestamp spellings produce UTC filenames with a safe project name', () => {
  const exportedAt = '2026-09-10T12:13:14+02:00';
  const format = { type: 'mermaid', view: 'hybrid' };
  for (const options of [
    { projectName: 'Customer Reports', exportedAt },
    { project_name: 'Customer Reports', exported_at: exportedAt },
  ]) {
    assert.equal(
      export_filename(JSON.stringify({ ...options, format })),
      'customer-reports-20260910-101314-mermaid-hybrid.md'
    );
  }
  assert.throws(
    () => export_filename(JSON.stringify({ exportedAt: 'invalid', format })),
    /Invalid exported_at/
  );
  assert.throws(() => export_json('{'), /Invalid request JSON/);
  assert.throws(() => export_to_duckdb_sql('{"result":{},"schema":"select"}'), /reserved keyword/);
});

test('ZIP output is copied out of WASM memory before the next call or cleanup', () => {
  initSync(module);
  const result = JSON.parse(analyze_sql_json('{"sql":"SELECT id FROM users","dialect":"generic"}'));
  const input = JSON.stringify({ result });
  const csv = export_csv_bundle(input);
  const saved = csv.slice();
  const sheet = export_xlsx(input);
  assert.deepEqual([...sheet.slice(0, 4)], [80, 75, 3, 4]);
  assert.deepEqual([...csv.slice(0, 4)], [80, 75, 3, 4]);
  for (let i = 0; i < 5; i++) export_xlsx(input);
  cleanup();
  assert.deepEqual(csv, saved);
  assert.throws(() => export_xlsx(input), /Initialize/);
  initSync(module);
});

test('late network responses cannot replace a newer WASM instance', async () => {
  let finish;
  const deferred = new Promise((resolve) => {
    finish = resolve;
  });
  const previous = init(deferred);
  initSync(module);
  finish(bytes);
  await assert.rejects(previous, /superseded/);
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM fresh')), { tables: ['fresh'] });
});

test('async initialization accepts a compiled module and streams a WASM response', async () => {
  const initial = await init(module);
  const response = new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } });
  const streamed = await init(response);
  assert.ok(streamed.memory instanceof WebAssembly.Memory);
  assert.notEqual(streamed.memory, initial.memory);
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM streamed')), { tables: ['streamed'] });
});

test('cleanup during asynchronous instantiation prevents stale activation', async () => {
  const pending = init(bytes);
  // Let init resolve its input and enter WebAssembly.instantiate().
  await Promise.resolve();
  cleanup();
  await assert.rejects(pending, /superseded/);
  assert.throws(() => analyze_sql('SELECT 1'), /Initialize/);
  await init(module);
  assert.deepEqual(JSON.parse(analyze_sql('SELECT * FROM retry')), { tables: ['retry'] });
});
