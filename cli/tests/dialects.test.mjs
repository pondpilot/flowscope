import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { run, scratch, write } from './helpers.mjs';

const { AnalyzeRequest } = JSON.parse(
  readFileSync(new URL('../../docs/api_schema.json', import.meta.url), 'utf8')
);

test('CLI accepts every public dialect and extracts the physical source', (t) => {
  const { dir } = scratch(t);
  for (const dialect of AnalyzeRequest.definitions.Dialect.enum) {
    const sql = 'SELECT customer_id FROM orders';
    const result = JSON.parse(run(dir, ['-cfjson', '-d', dialect], sql).stdout);
    assert.equal(result.summary.hasErrors, false, dialect);
    assert.equal(result.summary.statementCount, 1, dialect);
    assert.ok(
      result.nodes.some((n) => n.type === 'table' && n.label.toLowerCase() === 'orders'),
      dialect
    );
  }
});

test('rule selectors control both CLI findings and file edits across noqa switches', (t) => {
  const { dir } = scratch(t);
  const sql = [
    'SELECT  1; -- noqa: disable=layout',
    'SELECT  2; -- noqa: enable=L001',
    'SELECT  3; -- noqa: LT0[1-3]',
    'SELECT  4;',
  ].join('\n');
  const path = write(dir, 'script.sql', sql);
  const args = ['--lint', '--rules', 'layout.*,CP01', '--exclude-rules', 'LT12,capitalisation'];
  const [report] = JSON.parse(run(dir, [...args, '-qfjson', path], '', 1).stdout);
  assert.deepEqual(
    report.violations.map(({ line, code }) => [line, code]),
    [
      [2, 'LT01'],
      [4, 'LT01'],
    ]
  );
  run(dir, [...args, '--fix', '--fix-only', path]);
  assert.equal(
    readFileSync(path, 'utf8'),
    sql.replace('SELECT  2', 'SELECT 2').replace('SELECT  4', 'SELECT 4')
  );
  run(dir, ['--rules', 'LT01', path], '', 2);
});

test('explicit raw mode leaves template delimiters in SQL literals untouched', (t) => {
  const { dir } = scratch(t);
  const sql = "SELECT  '{{foo}}' AS template_text FROM widgets;\n";
  const path = write(dir, 'raw.sql', sql);
  const args = ['--lint', '--template', 'raw', '--rules', 'JJ01,LT01', '-qfjson'];
  const [report] = JSON.parse(run(dir, [...args, path], '', 1).stdout);
  assert.deepEqual(
    report.violations.map((issue) => issue.code),
    ['LT01']
  );
  run(dir, [...args, '--fix', '--unsafe-fixes', path]);
  assert.equal(readFileSync(path, 'utf8'), sql.replace('SELECT  ', 'SELECT '));
  const [raw] = JSON.parse(run(dir, [...args], 'SELECT {{foo}}', 1).stdout);
  assert.ok(raw.violations.some((issue) => issue.code === 'PARSE_ERROR'));
});

test('analysis and fixes share the same rule selection over HTTP', async (t) => {
  const { server } = scratch(t);
  const { post } = await server(['-d', 'postgres'], '');
  const sql = 'SELECT  count(1) FROM orders';
  const selected = { sql, enabled_rules: ['layout', 'CV04'], disabled_rules: ['LT*'] };
  const report = await (await post('analyze', selected)).json();
  assert.deepEqual(
    report.issues.map((issue) => issue.code),
    ['LINT_CV_004']
  );
  const updated = await (await post('lint-fix', selected)).json();
  assert.equal(updated.sql, 'SELECT  count(*) FROM orders');
  for (const empty of [{ enabled_rules: [] }, { enabled_rules: ['unknown'] }]) {
    const result = await (await post('lint-fix', { sql, ...empty })).json();
    assert.equal(result.sql, sql);
  }
  const disabled = await (await post('analyze', { ...selected, enable_linting: false })).json();
  assert.deepEqual(disabled.issues, []);
  await post('analyze', { sql, rule_configs: { CV04: true } }, 400);
});
