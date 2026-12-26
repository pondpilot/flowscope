import { rustReference } from '../reference.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));

function invoke(status, ...args) {
  const result = spawnSync(process.execPath, [runner, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr);
  return result.stdout;
}

function run(status, ...args) {
  return JSON.parse(invoke(status, ...args, '--report', '-'));
}

test('a rejecting executable fails every case using the CLI', () => {
  const report = run(1, '/usr/bin/false');
  assert.deepEqual(report.errors, []);
  const originals = readdirSync(rustReference() + '/crates/flowscope-core/tests')
    .filter((name) => name.endsWith('.rs'))
    .map((name) => name.slice(0, -3));
  const excluded = Object.keys(report.excludedSuites);
  assert.deepEqual(excluded.sort(), ['helpers_naming', 'schema_guard']);
  assert.deepEqual([...report.suites.map((s) => s.suite), ...excluded].sort(), originals.sort());
  assert.equal(report.totals.passed, 0);
  assert.equal(report.totals.failed, report.failures.length);
  assert.equal(report.totals.filteredOut, 0);
  assert.deepEqual(report.suites.flatMap((s) => s.rustOnly).sort(), [
    'lint_config_in_analyze_request',
    'lint_config_serialization',
    'node_type_helper_methods',
  ]);
  const commands = new Set();
  for (const failure of report.failures) {
    assert.match(failure.output, /exit status: 1/);
    assert.ok(failure.requests.length, failure.test);
    for (const { command } of failure.requests) commands.add(command);
  }
  assert.deepEqual([...commands].sort(), ['analyze', 'completion-context', 'completion-items']);
});

test('success without JSON is a protocol failure with the original input', () => {
  const report = run(
    1,
    '/usr/bin/true',
    '--test',
    'completion_items',
    '--exact',
    'clause_detection_select'
  );
  assert.equal(report.failures.length, 1);
  assert.match(report.failures[0].output, /invalid result/);
  assert.deepEqual(report.failures[0].requests, [
    {
      command: 'completion-context',
      request: { sql: 'SELECT  FROM users', dialect: 'duckdb', cursorOffset: 7 },
    },
  ]);
});

test('a selection that never invokes the CLI cannot pass', () => {
  const report = run(
    2,
    '/usr/bin/false',
    '--test',
    'lineage_engine',
    '--exact',
    'node_type_helper_methods'
  );
  assert.equal(report.totals.rustOnly, 1);
  assert.equal(report.totals.passed, 0);
  assert.match(report.errors[0], /No selected tests invoked/);
});

test('the request stream identifies the API, suite, test and call number', () => {
  const trace = invoke(
    1,
    '/usr/bin/false',
    '--test',
    'completion_items',
    '--exact',
    'completion_items_select_returns_nothing_without_columns',
    'clause_detection_select',
    '--requests',
    '-'
  );
  const rows = trace
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    rows.map((row) => row.id),
    [
      'context/completion_items/clause_detection_select/1',
      'items/completion_items/completion_items_select_returns_nothing_without_columns/1',
    ]
  );
  assert.equal(rows[0].command, 'completion-context');
  assert.equal(rows[1].request.schema.tables[0].name, 'users');
});
