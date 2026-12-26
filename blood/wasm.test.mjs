import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import init, {
  initSync,
  get_version,
  analyze_sql,
  analyze_sql_json,
  completion_context_json,
  completion_items_json,
  split_statements_json,
} from './wasm.mjs';

const bytes = readFileSync(new URL('./flowscope.wasm', import.meta.url));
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

test('responses larger than the first buffer survive retries and memory growth', () => {
  const api = initSync({ module });
  const request = JSON.stringify({
    dialect: 'generic',
    sql: 'SELECT ' + Array.from({ length: 500 }, (_, i) => 'col_' + i).join(', ') + ' FROM t',
  });
  const response = analyze_sql_json(request);
  assert.ok(response.length > 65536);
  assert.equal(JSON.parse(response).summary.columnCount, 1000);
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
  const adapter = new URL('./wasm.mjs', import.meta.url).href;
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
  const valid = analyze({ sql: 'SELECT id FROM users' });
  assert.equal(valid.summary.hasErrors, false);
  assert.equal(valid.summary.tableCount, 1);
});
