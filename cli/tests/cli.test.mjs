import assert from 'node:assert/strict';
import { readFileSync, statSync, chmodSync, symlinkSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { run, scratch, write } from './helpers.mjs';

test('SQL Server batches keep file boundaries and original source names', (t) => {
  const { dir } = scratch(t);
  write(dir, 'one.sql', 'SELECT 1\nGO\nSELECT 2\nGO\n');
  write(dir, 'two.sql', 'SELECT 3\nGO\n');
  const result = JSON.parse(run(dir, ['-cfjson', '-d', 'mssql', 'one.sql', 'two.sql']).stdout);
  assert.deepEqual(
    result.statements.map((stmt) => stmt.sourceName),
    ['one.sql', 'one.sql', 'two.sql']
  );
  assert.equal(result.summary.statementCount, 3);
  assert.equal(result.summary.hasErrors, false);
});

test('stdin, DDL, templating, reports, binary outputs and exit codes', (t) => {
  const { dir } = scratch(t);
  write(dir, 'schema.sql', 'CREATE TABLE events (id INT PRIMARY KEY, name VARCHAR);');
  const sql = 'SELECT * FROM {{table}}';
  const args = ['--schema', 'schema.sql', '--template', 'jinja', '--template-var', 'table=events'];
  const result = JSON.parse(run(dir, [...args, '-f', 'json'], sql).stdout);
  assert.equal(result.statements[0].sourceName, '<stdin>.sql');
  assert.ok(result.nodes.some((n) => n.label === 'name'));
  const dbt = run(dir, ['--template', 'dbt', '-f', 'json'], "SELECT * FROM {{ ref('events') }}");
  assert.ok(JSON.parse(dbt.stdout).nodes.some((n) => n.label === 'events'));
  const invalid = run(dir, ['-f', 'json'], 'SELECT (', 1);
  assert.ok(JSON.parse(invalid.stdout).summary.hasErrors);
  // Neither failure reads stdin. Writing SQL can race the CLI's exit and cause EPIPE.
  const badDialect = run(dir, ['--dialect', 'unavailable'], '', 2);
  assert.match(badDialect.stderr, /Invalid SQL dialect 'unavailable'/);
  const missing = run(dir, ['missing.sql'], '', 66);
  assert.match(missing.stderr, /Failed to read file: missing\.sql/);
  assert.match(
    run(dir, [...args, '--format', 'sql', '--export-schema', 'report'], sql).stdout,
    /CREATE TABLE report\.nodes/
  );
  run(dir, [...args, '-f', 'sql', '--export-schema', 'select'], sql, 66);
  for (const format of ['csv', 'xlsx']) {
    assert.equal(run(dir, [...args, '-f', format, '-o', 'report.' + format], sql).stdout, '');
    const files = unzipSync(readFileSync(join(dir, 'report.' + format)));
    if (format === 'csv') {
      assert.equal(Object.keys(files).length, 7);
      assert.match(strFromU8(files['tables.csv']), /events/);
    } else {
      assert.equal(
        Object.keys(files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length,
        5
      );
    }
  }
  const dali = JSON.parse(run(dir, ['-f', 'dali'], 'INSERT INTO dst SELECT * FROM src').stdout);
  assert.equal(dali.package, 'INSERT INTO dst SELECT * FROM src');
  assert.ok(dali.table_lineage.length);
});

test('lint validates options before file edits and keeps parallel output deterministic', (t) => {
  const { dir: cwd } = scratch(t);
  const sql = 'SELECT u.id FROM users u\n';
  const path = write(cwd, 'src/b.sql', sql);
  write(cwd, 'src/a.sql', 'SELECT 1 AS c\nUNION\nSELECT 2 AS c\n');
  write(cwd, 'src/.gitignore', 'generated/\n');
  write(cwd, 'src/generated/query.sql', sql);
  write(cwd, 'src/readme.txt', sql);
  run(cwd, ['--lint', '--fix', '-f', 'csv', 'src'], '', 66);
  run(cwd, ['--lint', '--fix', '--rule-configs', '{"AL01":false}', 'src'], '', 66);
  run(cwd, ['--lint', '--jobs', '0', 'src'], '', 2);
  assert.equal(readFileSync(path, 'utf8'), sql);
  const args = ['--lint', '-f', 'json', '-q', 'src'];
  const serial = run(cwd, [...args, '--jobs', '1'], '', 1);
  assert.equal(serial.stderr, '');
  assert.equal(run(cwd, [...args, '--jobs', '3'], '', 1).stdout, serial.stdout);
  const report = JSON.parse(serial.stdout);
  assert.equal(report.length, 2);
  assert.equal(report[0].violations[0].code, 'AM02');
  assert.equal(report[0].violations[0].line, 2);
  const all = JSON.parse(run(cwd, [...args, '--no-respect-gitignore'], '', 1).stdout);
  assert.equal(all.length, 3);
  run(cwd, ['--lint', '--fix', '--fix-only', '--jobs', '2', 'src']);
  assert.equal(readFileSync(path, 'utf8'), 'SELECT u.id FROM users AS u\n');
  assert.equal(readFileSync(join(cwd, 'src/generated/query.sql'), 'utf8'), sql);
  const stdin = run(cwd, ['--lint', '--fix', '--fix-only', '-q'], 'SELECT COUNT(1) FROM t\n');
  assert.equal(stdin.stdout, 'SELECT COUNT(*) FROM t\n');
});

test('template-aware lint reports both branches and file fixes preserve inactive SQL', (t) => {
  const { dir } = scratch(t);
  const sql = '{% if enabled %}SELECT COUNT(1) AS a{% else %}SELECT COUNT(1) AS b{% endif %}\n';
  const file = write(dir, 'count.sql', sql);
  const args = ['--lint', '--template', 'jinja', '--template-var', 'enabled=false', '-q'];
  const before = JSON.parse(run(dir, [...args, '-f', 'json', 'count.sql'], '', 1).stdout);
  const counts = before[0].violations.filter((issue) => issue.code === 'CV04');
  assert.deepEqual(
    counts.map((issue) => issue.column),
    [sql.indexOf('COUNT(1)') + 1, sql.lastIndexOf('COUNT(1)') + 1]
  );
  const primary = JSON.stringify({ core: { render_variant_limit: 1 } });
  const single = [...args, '--rules', 'CV04', '--rule-configs', primary, '-f', 'json', 'count.sql'];
  const selected = JSON.parse(run(dir, single, '', 1).stdout);
  assert.deepEqual(selected[0].violations, [counts[1]]);
  run(dir, [...args, '--fix', '--fix-only', 'count.sql']);
  assert.equal(readFileSync(file, 'utf8'), sql.replace('COUNT(1) AS b', 'COUNT(*) AS b'));
  const defaults = JSON.stringify({ templater: { jinja: { context: { enabled: false } } } });
  const configured = [
    '--lint',
    '--rules',
    'CV04',
    '--rule-configs',
    defaults,
    '--fix',
    '--fix-only',
    '-q',
  ];
  assert.equal(run(dir, configured, sql).stdout, readFileSync(file, 'utf8'));
  const override = [...configured, '--template', 'jinja', '--template-var', 'enabled=true'];
  assert.equal(run(dir, override, sql).stdout, sql.replace('COUNT(1) AS a', 'COUNT(*) AS a'));
  const macros = { relations: '{% macro tables() %}orders{% endmacro %}' };
  const options = JSON.stringify({ templater: { jinja: { macros } } });
  const query = 'SELECT COUNT(1) AS n FROM {{ tables() }}\n';
  const fixed = run(dir, [...args, '--rule-configs', options, '--fix', '--fix-only'], query);
  assert.equal(fixed.stdout, query.replace('COUNT(1)', 'COUNT(*)'));
  assert.deepEqual(
    JSON.parse(run(dir, ['--lint', '-q', '-f', 'json'], '').stdout)[0].violations,
    []
  );
});

test('parameter templaters preserve marker bytes during lint fixes', (t) => {
  const { dir } = scratch(t);
  for (const [mode, settings, marker] of [
    ['placeholder', { param_style: 'colon', tbl: 'orders' }, ':tbl'],
    ['python', { context: { tbl: 'orders' } }, '{tbl}'],
  ]) {
    const options = JSON.stringify({ core: { templater: mode }, templater: { [mode]: settings } });
    const args = ['--lint', '--rule-configs', options, '-q'];
    const sql = 'SELECT COUNT(1) AS n FROM ' + marker + '\n';
    const fixed = run(dir, [...args, '--fix', '--fix-only'], sql);
    assert.equal(fixed.stdout, sql.replace('COUNT(1)', 'COUNT(*)'));
    if (mode === 'python') {
      const invalid = sql.replace(marker, '{tbl.upper()}');
      const lint = JSON.parse(run(dir, [...args, '-f', 'json'], invalid, 1).stdout);
      assert.ok(lint[0].violations.some((issue) => issue.code === 'TEMPLATE_ERROR'));
      assert.equal(run(dir, [...args, '--fix', '--fix-only'], invalid).stdout, invalid);
    }
  }
});

test(
  'explicit symlink fixes preserve the link and permissions',
  { skip: process.platform === 'win32' },
  (t) => {
    const { dir } = scratch(t);
    const path = write(dir, 'source.sql', 'SELECT COUNT(1) FROM t\n');
    chmodSync(path, 0o640);
    symlinkSync('source.sql', join(dir, 'alias.sql'));
    run(dir, ['--lint', '--fix', '--fix-only', 'alias.sql']);
    assert.equal(readFileSync(path, 'utf8'), 'SELECT COUNT(*) FROM t\n');
    assert.equal(statSync(path).mode & 0o777, 0o640);
    assert.ok(lstatSync(join(dir, 'alias.sql')).isSymbolicLink());
  }
);

test('metadata failures do not print connection strings', (t) => {
  const { dir } = scratch(t);
  const cp = run(
    dir,
    ['--metadata-url', 'postgres://user:confidential@127.0.0.1:1/db'],
    'SELECT 1',
    66
  );
  assert.doesNotMatch(cp.stdout + cp.stderr, /confidential/);
});

function query(program, args) {
  const cp = spawnSync(program, args, { encoding: 'utf8', timeout: 15000 });
  if (cp.error) throw cp.error;
  assert.equal(cp.status, 0, cp.stderr);
  return cp.stdout.trim();
}

test(
  'real SQLite schema overrides the DDL file and DuckDB reopens a standalone export',
  { skip: !process.env.FLOWSCOPE_TEST_DATABASES },
  (t) => {
    const { dir } = scratch(t);
    const db = join(dir, 'schema data.db');
    query('sqlite3', [
      db,
      'CREATE TABLE events (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE "sales items" (label TEXT);',
    ]);
    const args = ['--metadata-url', 'sqlite://schema%20data.db', '--schema', 'missing.sql'];
    const sql = 'SELECT * FROM events';
    const result = JSON.parse(run(dir, [...args, '-f', 'json'], sql).stdout);
    const table = result.resolvedSchema.tables.find((item) => item.name === 'events');
    assert.equal(table.columns[0].isPrimaryKey, true);
    assert.equal(table.columns[1].dataType, 'TEXT');
    assert.ok(result.resolvedSchema.tables.some((item) => item.name === 'sales items'));
    run(dir, [...args, '-f', 'duckdb', '-o', 'report.duckdb'], sql);
    const read = (q) =>
      query('duckdb', ['-readonly', '-csv', '-noheader', join(dir, 'report.duckdb'), q]);
    assert.equal(read("SELECT value FROM _meta WHERE key='schema_version'"), '2');
    assert.equal(Number(read('SELECT count(*) FROM nodes')), result.nodes.length);
    assert.equal(Number(read('SELECT count(*) FROM edges')), result.edges.length);
    assert.equal(Number(read('SELECT count(*) FROM statements')), result.statements.length);
    assert.ok(Number(read("SELECT count(*) FROM edges WHERE edge_type='data_flow'")) > 0);
    assert.equal(Number(read("SELECT count(*) FROM edges WHERE edge_type='dataflow'")), 0);
    assert.ok(Number(read('SELECT count(*) FROM column_lineage')) > 0);
    assert.ok(Number(read('SELECT count(*) FROM data_flow_paths')) > 0);
  }
);

for (const key of ['FLOWSCOPE_TEST_POSTGRES_URL', 'FLOWSCOPE_TEST_MYSQL_URL']) {
  test('live catalog introspection using ' + key, { skip: !process.env[key] }, (t) => {
    const { dir } = scratch(t);
    const args = ['--metadata-url', process.env[key], '-f', 'json', '-q'];
    const sql = 'SELECT * FROM users';
    const result = JSON.parse(run(dir, args, sql).stdout);
    const table = result.resolvedSchema.tables.find((item) => item.name === 'users');
    assert.equal(table.columns[0].isPrimaryKey, true);
    assert.equal(table.columns[1].name, 'note');
    assert.ok(
      result.nodes.some((node) => node.type === 'table' && node.resolutionSource === 'imported')
    );
    assert.ok(result.nodes.some((node) => node.type === 'column' && node.label === 'note'));
    const filtered = JSON.parse(run(dir, [...args, '--metadata-schema', table.schema], sql).stdout);
    assert.deepEqual(filtered.nodes, result.nodes);
  });
}
