import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { run, scratch } from './helpers.mjs';

const pkg = JSON.parse(readFileSync(new URL('../../packages/core/package.json', import.meta.url)));

// The release matrix runs this test against the extracted executable on each
// platform. It needs only Node and the archive, with no database drivers.
test('the distribution runs native analysis and serves the matching web build', async (t) => {
  const { dir, server } = scratch(t);
  assert.equal(run(dir, ['--version']).stdout.trim(), 'flowscope ' + pkg.version);
  const sql = 'SELECT id FROM customers';
  const report = JSON.parse(run(dir, ['-q', '-f', 'json'], sql).stdout);
  assert.ok(report.nodes.some((n) => n.type === 'table' && n.label === 'customers'));
  const { request, get } = await server([], sql);
  assert.equal((await get('health')).version, pkg.version);
  assert.equal((await get('files'))[0].content, sql);
  const notices = await (await request('/NOTICE.txt')).text();
  assert.match(notices, /Copyright \(c\) 2026 Anomaly/);
  assert.match(notices, /UNICODE LICENSE V3/);
  assert.match(notices, /Copyright \(c\) 2026 Toby Mao/);
  assert.match(notices, /Copyright \(c\) 2018-2026 Alan Cruickshank/);
  assert.equal(
    await (await request('/LICENSE-app.txt')).text(),
    readFileSync(new URL('../../app/LICENSE', import.meta.url), 'utf8')
  );
  const html = await (await request('/')).text();
  const entry = html.match(/<script[^>]+src="([^"]+)"/)?.[1];
  assert.ok(entry, 'Missing embedded application entry');
  const js = await (await request(entry)).text();
  const loader = js.match(/flowscope_wasm-[\w-]+\.js/)?.[0];
  assert.ok(loader, 'Missing WebAssembly loader');
  const adapter = await (await request('/assets/' + loader)).text();
  const binary = adapter.match(/\/assets\/flowscope_wasm_bg-[\w-]+\.wasm/)?.[0];
  assert.ok(binary, 'Missing WebAssembly URL');
  const response = await request(binary);
  assert.equal(response.headers.get('content-type'), 'application/wasm');
  const bytes = Buffer.from(await response.arrayBuffer());
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  assert.ok(WebAssembly.Module.exports(module).some((e) => e.name === 'flowscope_request'));
  if (!process.env.FLOWSCOPE_BIN) {
    // Catch incremental native builds that accidentally kept yesterday's UI.
    assert.equal(html, readFileSync(new URL('../../app/dist/index.html', import.meta.url), 'utf8'));
    const original = readFileSync(
      new URL('../../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url)
    );
    assert.ok(bytes.equals(original), 'Embedded module differs from the public npm module');
  }
});
