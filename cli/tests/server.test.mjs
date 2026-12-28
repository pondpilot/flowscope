import assert from 'node:assert/strict';
import { rmSync, symlinkSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { run, scratch, write } from './helpers.mjs';

test('embedded UI, REST analysis, schema, templates, completions and exports', async (t) => {
  const { dir, server } = scratch(t);
  const source = 'SELECT id FROM orders';
  write(dir, 'orders.sql', source);
  write(dir, 'tables.sql', 'CREATE TABLE orders (id INT PRIMARY KEY, total NUMERIC);');
  const { get, post, request, url } = await server([
    '--dialect',
    'postgres',
    '--schema',
    'tables.sql',
    '--template',
    'jinja',
    '--template-var',
    'table=orders',
    'orders.sql',
  ]);
  const health = await get('health');
  assert.equal(health.status, 'ok');
  assert.equal(health.version, run(dir, ['--version']).stdout.trim().split(' ')[1]);
  assert.deepEqual(await get('config'), {
    dialect: 'Postgres',
    has_schema: true,
    watch_dirs: [],
    template_mode: 'jinja',
  });
  assert.deepEqual(await get('files'), [{ name: 'orders.sql', content: source }]);
  assert.equal((await get('schema')).tables[0].columns[0].isPrimaryKey, true);

  const html = await (await request('/')).text();
  assert.match(html, /<!doctype html>/i);
  assert.equal(await (await request('/project')).text(), html);
  const entry = html.match(/<script[^>]+src="([^"]+)"/)[1];
  const script = await request(new URL(entry, url).pathname);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.ok((await script.text()).length > 1000);
  await request('/assets/missing.js', {}, 404);
  await request('/api/unknown', {}, 404);
  await request('/api/files', { headers: { origin: 'https://example.org' } }, 403);
  const options = await request('/api/files', { method: 'OPTIONS', headers: { origin: url } }, 204);
  assert.equal(options.headers.get('access-control-allow-origin'), url);
  await request('/api/analyze', { method: 'POST', body: '{}' }, 415);
  await post('analyze', {}, 400);
  await post('completion', { sql: '' }, 400);
  const analyze = async (payload) => (await post('analyze', payload)).json();
  const templated = await analyze({ sql: 'SELECT * FROM {{table}}' });
  assert.equal(templated.summary.hasErrors, false);
  assert.ok(templated.nodes.some((n) => n.label === 'orders'));
  assert.ok(templated.nodes.some((n) => n.label === 'total'));
  const conditional =
    '{% if table %}SELECT COUNT(1) AS n{% else %}SELECT COUNT(1) AS m{% endif %}\n';
  const branches = { sql: conditional, enabled_rules: ['CV04'] };
  const checked = await analyze(branches);
  assert.equal(checked.statements.length, 1);
  assert.equal(checked.statements[0].resolvedSql, 'SELECT COUNT(1) AS n');
  const counts = checked.issues.filter((issue) => issue.code === 'LINT_CV_004');
  assert.deepEqual(
    counts.map((issue) => Boolean(issue.autofix)),
    [true, false]
  );
  const primary = await analyze({
    ...branches,
    rule_configs: { core: { render_variant_limit: 1 } },
  });
  assert.deepEqual(
    primary.issues.filter((issue) => issue.code === 'LINT_CV_004'),
    [counts[0]]
  );
  const fixed = await (await post('lint-fix', { sql: conditional })).json();
  assert.equal(fixed.sql, conditional.replace('COUNT(1) AS n', 'COUNT(*) AS n'));
  const unbound = conditional.replace('if table', 'if missing');
  const strict = await analyze({ sql: unbound, enable_linting: true });
  assert.ok(strict.issues.some((issue) => issue.code === 'TEMPLATE_ERROR'));
  const inferred = await (await post('lint-fix', { sql: unbound })).json();
  assert.equal(inferred.sql, unbound.replace('COUNT(1) AS n', 'COUNT(*) AS n'));
  const tags = { sql: "SELECT '{{1}}{{1}}'\n", enabled_rules: ['JJ01'] };
  const tagged = await analyze(tags);
  const spacing = tagged.issues.filter((issue) => issue.code === 'LINT_JJ_001');
  assert.deepEqual(
    spacing.map((issue) => issue.autofix.edits[0].span.start),
    [8, 13]
  );
  const padded = await (await post('lint-fix', { ...tags, unsafe_fixes: true })).json();
  assert.equal(padded.sql, "SELECT '{{ 1 }}{{ 1 }}'\n");
  const literal = await (
    await post('lint-fix', { ...tags, unsafe_fixes: true, template_mode: 'raw' })
  ).json();
  assert.equal(literal.sql, tags.sql);
  const rawSource = conditional.toLowerCase();
  const rawFix = await (await post('lint-fix', { sql: rawSource, template_mode: 'raw' })).json();
  assert.equal(rawFix.sql, rawSource);
  const raw = await analyze({ sql: 'SELECT * FROM {{table}}', template_mode: 'raw' });
  assert.ok(raw.summary.hasErrors);
  const files = [{ name: 'count.sql', content: 'SELECT COUNT(1) FROM orders\n' }];
  for (const enabled of [undefined, false, true]) {
    const result = await analyze({ sql: '', files, enable_linting: enabled });
    assert.equal(
      result.issues.some((issue) => issue.code === 'LINT_CV_004'),
      enabled === true
    );
  }
  const split = await (await post('split', { sql: "SELECT ';'; SELECT 2; SELECT 3;" })).json();
  assert.equal(split.statements.length, 3);
  for (const key of ['position', 'cursor_offset']) {
    const completion = await (
      await post('completion', { sql: 'SELECT * FROM ', [key]: 14 })
    ).json();
    assert.ok(completion.items.some((item) => item.label === 'orders'));
  }
  for (const [format, mime] of Object.entries({
    json: 'application/json',
    mermaid: 'text/plain',
    html: 'text/html',
    csv: 'application/zip',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sql: 'application/sql',
  })) {
    const response = await post('export/' + format, { sql: source });
    assert.equal(response.headers.get('content-type'), mime);
    if (format === 'csv' || format === 'xlsx') {
      const entries = unzipSync(new Uint8Array(await response.arrayBuffer()));
      if (format === 'csv') assert.equal(Object.keys(entries).length, 7);
      else assert.match(strFromU8(entries['xl/workbook.xml']), /sheet name=/);
    } else {
      assert.match(await response.text(), /orders/i);
    }
  }
  await post('export/unknown', { sql: source }, 400);
  const responses = await Promise.all(
    Array.from({ length: 12 }, (_, i) => analyze({ sql: `SELECT * FROM table_${i}` }))
  );
  responses.forEach((result, i) => assert.ok(result.nodes.some((n) => n.label === `table_${i}`)));
});

test('watch roots disambiguate paths and reflect creates, edits and removals', async (t) => {
  const { dir, server } = scratch(t);
  const first = write(dir, 'a/sql/main.sql', 'SELECT 1');
  write(dir, 'b/sql/main.sql', 'SELECT 2');
  write(dir, 'a/sql/README.md', 'ignored');
  const large = write(dir, 'a/sql/large.sql', '');
  truncateSync(large, 10 * 1024 * 1024 + 1);
  if (process.platform !== 'win32') {
    symlinkSync(write(dir, 'outside.sql', 'private'), join(dir, 'a/sql/symlink.sql'));
    symlinkSync(dir, join(dir, 'a/sql/loop'));
  }
  const { get } = await server(['--watch', 'a/sql', '--watch', 'b/sql']);
  assert.equal(await get('schema'), null);
  assert.deepEqual((await get('files')).map((f) => f.name).sort(), [
    'sql#2/main.sql',
    'sql/main.sql',
  ]);
  write(dir, 'a/sql/sub/new.sql', 'SELECT 3');
  write(dir, 'b/sql/main.sql', 'SELECT 4');
  rmSync(first);
  assert.deepEqual(await get('files'), [
    { name: 'sql#2/main.sql', content: 'SELECT 4' },
    { name: 'sql/sub/new.sql', content: 'SELECT 3' },
  ]);
});

test('stdin and lint fixes use the same rules as the native file path', async (t) => {
  const { dir, server } = scratch(t);
  const sql = 'SELECT 1 UNION SELECT 2';
  const { post, get } = await server([], sql);
  assert.deepEqual(await get('files'), [{ name: '<stdin>.sql', content: sql }]);
  const result = await (
    await post('analyze', { sql: '', files: await get('files'), enable_linting: true })
  ).json();
  assert.ok(result.issues.some((issue) => issue.code === 'LINT_AM_002'));
  const fix = async (input) => (await post('lint-fix', input)).json();
  const parameterized = {
    sql: 'SELECT COUNT(1) AS n FROM :tbl\n',
    enabled_rules: ['CV04'],
    rule_configs: {
      core: { templater: 'placeholder' },
      templater: { placeholder: { param_style: 'colon', tbl: 'orders' } },
    },
  };
  const bound = await (await post('analyze', parameterized)).json();
  assert.equal(bound.statements[0].resolvedSql, 'SELECT COUNT(1) AS n FROM orders');
  assert.equal((await fix(parameterized)).sql, 'SELECT COUNT(*) AS n FROM :tbl\n');
  const simple = await fix({ sql: 'SELECT COUNT (1) FROM t' });
  assert.equal(simple.sql, 'SELECT COUNT(*) FROM t\n');
  assert.ok(simple.changed && simple.fix_counts.total > 0);
  assert.equal(simple.skipped_due_to_regression, false);
  const comment = '-- head\nSELECT COUNT(1) AS n /* keep */ FROM t -- tail\n';
  assert.equal((await fix({ sql: comment })).sql, comment.replace('COUNT(1)', 'COUNT(*)'));
  for (const name of ['disabled_rules', 'exclude_rules']) {
    assert.equal((await fix({ sql: comment, [name]: ['CV04'] })).sql, comment);
  }
  const configured = await fix({
    sql: 'SELECT 1',
    rule_configs: { 'convention.terminator': { require_final_semicolon: true } },
  });
  assert.equal(configured.sql.trimEnd(), 'SELECT 1;');
  const invalid = await post(
    'lint-fix',
    { sql, rule_configs: { 'structure.subquery': 'both' } },
    400
  );
  assert.match(
    await invalid.text(),
    /'rule_configs' entry for 'structure.subquery' must be a JSON object/
  );
  const template = "SELECT '{{foo}}' AS templated\n";
  const safe = await fix({ sql: template });
  assert.equal(safe.sql, template);
  assert.equal(safe.skipped_counts.protected_range_blocked, 1);
  assert.equal(safe.skipped_counts.unsafe_skipped, 0);
  for (const flag of ['unsafe_fixes', 'include_unsafe_fixes']) {
    assert.equal(
      (await fix({ sql: template, [flag]: true })).sql,
      "SELECT '{{ foo }}' AS templated\n"
    );
  }
  const join = 'SELECT a.id FROM a RIGHT JOIN b ON a.id = b.id\n';
  for (const flag of ['legacy_ast_fixes', 'legacyAstFixes']) {
    assert.match((await fix({ sql: join, [flag]: true })).sql, /b\s+LEFT JOIN a ON b\.id = a\.id/);
  }
  const cascading = 'SELECT a +\n b FROM t';
  assert.equal(
    (await fix({ sql: cascading })).sql,
    run(dir, ['--lint', '--fix', '--fix-only', '-q'], cascading).stdout
  );
});
