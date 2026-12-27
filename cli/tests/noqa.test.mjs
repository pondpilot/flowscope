import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { run, scratch, write } from './helpers.mjs';

test('unused noqa notices are opt-in, visible and nonfatal in both CLI formats', (t) => {
  const { dir } = scratch(t);
  const sql = "SELECT 'π' -- noqa: LT01\n";
  const base = ['--lint', '--rules', 'LT01', '-q'];
  const args = [...base, '--rule-configs', '{"core":{"warn_unused_ignores":true}}'];
  assert.deepEqual(JSON.parse(run(dir, [...base, '-fjson'], sql).stdout)[0].violations, []);
  const report = JSON.parse(run(dir, [...args, '-fjson'], sql).stdout)[0];
  assert.deepEqual(report.violations, [
    {
      line: 1,
      column: 12,
      code: 'NOQA',
      severity: 'warning',
      message: "Unused noqa: 'noqa: LT01'",
    },
  ]);
  const text = run(dir, args, sql).stdout;
  assert.match(text, /PASS/);
  assert.match(text, /NOQA \| Unused noqa/);
  assert.match(text, /0 files failed\. 0 violations found/);
  const mixed = "SELECT  'π' -- noqa: CP01\n";
  const before = JSON.parse(run(dir, [...args, '-fjson'], mixed, 1).stdout)[0];
  assert.deepEqual(
    before.violations.map((v) => v.code),
    ['LT01', 'NOQA']
  );
  const after = JSON.parse(run(dir, [...args, '--fix', '-fjson'], mixed).stdout)[0];
  assert.deepEqual(
    after.violations.map((v) => v.code),
    ['NOQA']
  );
});

test('malformed controls fail lint without hiding syntax errors or blocking valid edits', (t) => {
  const { dir } = scratch(t);
  const args = ['--lint', '--rules', 'LT01', '-qfjson'];
  const sql = 'SELECT  1 -- noqa: disable\n';
  const report = JSON.parse(run(dir, args, sql, 1).stdout)[0];
  assert.deepEqual(
    report.violations.map((v) => v.code),
    ['LT01', 'NOQA_ERROR']
  );
  assert.equal(report.violations[1].severity, 'error');
  assert.match(report.violations[1].message, /Malformed 'noqa' section/);
  assert.equal(run(dir, [...args, '--fix', '--fix-only'], sql).stdout, sql.replace('  ', ' '));
  const off = [...args, '--rule-configs', '{"core":{"disable_noqa":true}}'];
  assert.deepEqual(JSON.parse(run(dir, off, 'SELECT 1 -- noqa?\n').stdout)[0].violations, []);
  const invalid = JSON.parse(run(dir, args, 'SELECT * FROM -- noqa: PRS\n', 1).stdout)[0];
  assert.ok(invalid.violations.some((v) => v.code === 'PARSE_ERROR'));
});

test('rule exceptions apply to lint, fixes, and rendered comments over HTTP', async (t) => {
  const { server } = scratch(t);
  const { post } = await server(['-d', 'ansi'], '');
  const sql = 'SELECT  a b from t -- noqa: aliasing, layout, CP01\n';
  const config = {
    sql,
    enabled_rules: ['AL02', 'CP01', 'LT01'],
    disabled_rules: ['capitalisation'],
    rule_configs: { core: { disable_noqa: true, disable_noqa_except: 'L012' } },
  };
  const result = await (await post('analyze', config)).json();
  assert.deepEqual(
    result.issues.map((v) => v.code),
    ['LINT_LT_001']
  );
  const fixed = await (await post('lint-fix', config)).json();
  assert.equal(fixed.sql, sql.replace('  ', ' '));
  const unused = await (
    await post('analyze', {
      ...config,
      sql: '{% set n = 1 -%}\nSELECT {{ n }} -- noqa: CP01\n',
      rule_configs: { core: { templater: 'jinja', warn_unused_ignores: true } },
    })
  ).json();
  assert.equal(unused.summary.hasErrors, false);
  assert.deepEqual(
    unused.issues.map((v) => v.code),
    ['NOQA']
  );
  const malformed = await (await post('analyze', { ...config, sql: 'SELECT 1 -- noqa?' })).json();
  assert.equal(malformed.summary.hasErrors, true);
  assert.deepEqual(
    malformed.issues.map((v) => v.code),
    ['NOQA_ERROR']
  );
});

test('lint locations and noqa use physical lines across CR, LF and CRLF', (t) => {
  const { dir } = scratch(t);
  const args = ['--lint', '--rules', 'CV05', '-d', 'postgres', '-q'];
  const sql =
    "SELECT '🐟' = NULL;\rSELECT 1 = NULL; -- noqa: CV05\rSELECT 'λ' = NULL;\r\n" +
    'SELECT x = NULL FROM t;\n\r\nSELECT y = NULL;';
  const report = JSON.parse(run(dir, [...args, '-fjson'], sql, 1).stdout)[0];
  assert.deepEqual(
    report.violations.map(({ line, column, code }) => [line, column, code]),
    [
      [1, 12, 'CV05'],
      [3, 12, 'CV05'],
      [4, 10, 'CV05'],
      [6, 10, 'CV05'],
    ]
  );
  const text = run(dir, args, sql, 1).stdout;
  assert.match(text, /L:\s*6 \| P:\s*10 \| CV05 /);
  const path = write(dir, 'mixed.sql', sql);
  const expected = sql.replaceAll('= NULL', 'IS NULL').replace('1 IS NULL', '1 = NULL');
  for (let pass = 0; pass < 2; pass++) {
    run(dir, [...args, '--fix', '--fix-only', path]);
    assert.equal(readFileSync(path, 'utf8'), expected);
  }
});

test('lint and fix distinguish real comparisons from text in escaped names and comments', (t) => {
  const { dir } = scratch(t);
  const cases = [
    ['clickhouse', "SELECT `π\\` = NULL --` AS x, 'π🐟' = NULL FROM t\n", 35],
    ['bigquery', "SELECT 'π🐟' = NULL AS `π\\` -- noqa: CV05`\n", 13],
    ['mariadb', "SELECT /*!50110 'π🐟' = NULL -- note\r-- noqa: CV05\n */;\n", 22],
  ];
  for (const [dialect, sql, column] of cases) {
    const path = write(dir, dialect + '.sql', sql);
    const args = ['--lint', '--rules', 'CV05', '-d', dialect, '-qfjson'];
    const [report] = JSON.parse(run(dir, [...args, path], '', 1).stdout);
    assert.deepEqual(
      report.violations.map((v) => [v.code, v.line, v.column]),
      [['CV05', 1, column]],
      dialect
    );
    const expected = sql.replace("'π🐟' = NULL", "'π🐟' IS NULL");
    for (let pass = 0; pass < 2; pass++) {
      run(dir, [...args, '--fix', '--fix-only', path]);
      assert.equal(readFileSync(path, 'utf8'), expected, dialect);
    }
  }
});
