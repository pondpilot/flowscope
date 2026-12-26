import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requests } from './cases.mjs';
import { collect } from './instrument.mjs';

const inventory = [
  'running 4 tests',
  'test beta ... ok',
  'test skip ... ignored, unavailable',
  'test alpha ... ok',
  'test no_input ... ok',
  'test result: ok. 3 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.01s',
].join('\r\n');

test('capture orders parallel tests and template context keys while preserving per-test calls', () => {
  const event = (test, sql, context = {}) =>
    JSON.stringify({ test, origin: 'template', input: { sql, templateConfig: { context } } });
  const a = event('alpha', 'a');
  const b = event('beta', 'b');
  const nested = { z: 3, a: [2, 1] };
  const first = collect(inventory, [b, a, event('beta', 'c', { z: 1, a: nested })].join('\n'));
  const next = collect(inventory, [a, b, event('beta', 'c', { a: nested, z: 1 })].join('\n'));
  assert.equal(JSON.stringify(first), JSON.stringify(next));
  assert.equal(first.eventCount, 3);
  assert.deepEqual(
    first.tests.map((t) => t.test),
    ['alpha', 'beta', 'no_input', 'skip']
  );
  assert.deepEqual(
    first.tests[1].events.map((e) => e.input.sql),
    ['b', 'c']
  );
  assert.deepEqual(Object.keys(first.tests[1].events[1].input.templateConfig.context.a), [
    'z',
    'a',
  ]);
  assert.deepEqual(first.tests[2].events, []);
  assert.equal(first.tests[3].outcome, 'ignored');
});

test('capture rejects partial inventories and unaccounted calls', () => {
  const event = JSON.stringify({ test: 'alpha', origin: 'parser', input: { sql: 'x' } });
  assert.throws(() => collect(inventory.replace('4 tests', '5 tests'), event), /Incomplete/);
  assert.throws(() => collect(inventory.replace('0 filtered', '1 filtered'), event), /Incomplete/);
  assert.throws(() => collect(inventory.replace('alpha', 'beta'), event), /Duplicate/);
  assert.throws(() => collect(inventory, ''), /No Rust inputs/);
  assert.throws(() => collect(inventory, event.replace('alpha', 'skip')), /Unattributed/);
  assert.throws(() => collect(inventory, event.replace('alpha', 'worker')), /Unattributed/);
});

function project(test, ...events) {
  return requests({
    test,
    outcome: 'ok',
    events: events.map(([origin, input]) => ({ origin, input })),
  });
}

test('direct public calls retain repeated invocations and their complete request objects', () => {
  const input = {
    sql: '',
    files: [{ name: 'shipment.sql', content: 'select weight from shipment' }],
    dialect: 'duckdb',
    schema: { defaultSchema: 'erp', tables: [{ name: 'shipment', columns: [{ name: 'weight' }] }] },
    options: { hideCtes: true, lint: { enabled: false } },
    templateConfig: { mode: 'jinja', context: { region: 'south' } },
  };
  const calls = project('analyzer::sample', ['analyze', input], ['analyze', input]);
  assert.deepEqual(
    calls.map((c) => c.id),
    ['analyze/analyzer::sample/1', 'analyze/analyzer::sample/2']
  );
  for (const call of calls) {
    assert.equal(call.direct, true);
    assert.deepEqual(call.request, input);
  }
});

test('rule projections prefer the full document over the placeholder and follow-up parse', () => {
  const sql = 'select p,q from lines; select r from runs;';
  const input = { sql, dialect: 'generic', rule: 'LINT_LT_004' };
  const lint = {
    enabled: true,
    disabledRules: ['AL02'],
    ruleConfigs: { LT04: { line_position: 'leading' } },
  };
  const calls = project(
    'linter::rules::lt_004::multiple',
    ['parse', { sql: 'select null', dialect: 'mssql' }],
    ['ruleContext', { sql }],
    ['rule', { ...input, lint }],
    ['rule', { ...input, lint }],
    ['rule', input],
    ['parse', { sql: sql.replace('p,q', 'p, q'), dialect: 'generic' }]
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].request, { sql, dialect: 'generic', options: { lint } });
  assert.deepEqual(calls[1].request.options.lint, { enabled: true });
  assert.equal(calls[0].rule, input.rule);
  assert.equal(calls[0].direct, false);
});

test('explicit rule dialect wins and a generic context inherits only a matching parse', () => {
  const sql = 'select [zone] from partitions';
  const calls = project(
    'linter::rules::sample',
    ['parse', { sql, dialect: 'mssql' }],
    ['rule', { sql, dialect: 'generic' }],
    ['rule', { sql, dialect: 'sqlite', templated: true }]
  );
  assert.deepEqual(
    calls.map((c) => c.request.dialect),
    ['mssql', 'sqlite']
  );
  assert.deepEqual(calls[1].request.templateConfig, { mode: 'jinja' });
});

test('private spacing fields map to explicit layout, templating and tab options', () => {
  const spacing = { ignore: false, tabs: true, size: 2, alias_expression: true, data_type: false };
  const [call] = project('linter::rules::lt_001::sample', [
    'rule',
    { sql: 'select p as p1', spacing },
  ]);
  assert.deepEqual(call.request.options.lint, {
    enabled: true,
    ruleConfigs: {
      core: { ignore_templated_areas: false },
      indentation: { indent_unit: 'tab', tab_space_size: 2 },
      'layout.keyword_newline': { alias_expression: { spacing_before: 'align' } },
    },
  });
});

test('private layout helper arguments survive projection without changing rule defaults', () => {
  const sql = 'select plain_text';
  const [length] = project('linter::rules::lt_005::sample', [
    'lintHelper',
    { sql, maxLength: 12, ignoreLines: true, ignoreClauses: false, after: true },
  ]);
  assert.deepEqual(length.request.options.lint.ruleConfigs, {
    LINT_LT_005: { max_line_length: 12, ignore_comment_lines: true, ignore_comment_clauses: false },
    indentation: { trailing_comments: 'after' },
  });
  const name = 'linter::rules::lt_004::tests::leading_mode_example';
  const [helper] = project(name, ['ruleContext', { sql }]);
  const [rule] = project(name, ['rule', { sql, rule: 'LINT_LT_004' }]);
  assert.deepEqual(helper.request.options.lint.ruleConfigs, {
    LINT_LT_004: { line_position: 'leading' },
  });
  assert.deepEqual(rule.request.options.lint, { enabled: true });
});

test('synthetic wrappers for isolated expressions and model detection remain projections', () => {
  const [cast] = project('linter::rules::cv_011::sample', ['cast', { sql: 'height::int' }]);
  assert.equal(cast.direct, false);
  assert.equal(cast.request.sql, 'SELECT height::int');
  assert.equal(cast.request.dialect, 'snowflake');
  assert.deepEqual(cast.request.options.lint.ruleConfigs, {
    LINT_CV_011: { preferred_type_casting_style: 'cast' },
  });
  const [model] = project('analyzer::model', ['materialization', { sql: 'select 47' }]);
  assert.equal(model.direct, false);
  assert.deepEqual(model.request, {
    sql: 'select 47',
    dialect: 'generic',
    sourceName: 'model.sql',
    templateConfig: { mode: 'dbt' },
  });
});

test('completion projections use byte offsets and preserve zero and out-of-range cursors', () => {
  const sql = 'ø🚀';
  const calls = project(
    'completion::helper',
    ['ast', { sql }],
    ['span', { sql: 'ø' }],
    ['cursor', { sql, cursorOffset: 0 }],
    ['strategy', { sql, cursorOffset: 90, dialect: 'postgres' }]
  );
  assert.deepEqual(
    calls.map((c) => c.api),
    ['context', 'items', 'context', 'items', 'context', 'items']
  );
  assert.deepEqual(
    calls.map((c) => c.request.cursorOffset),
    [6, 6, 0, 0, 90, 90]
  );
  assert.equal(calls[5].request.dialect, 'postgres');
  assert.ok(calls.every((c) => !c.direct));
});

test('type checks use the dialect supplied after parsing the expression', () => {
  const sql = 'select false = 17';
  const calls = project(
    'analyzer::types',
    ['ast', { sql }],
    ['typeDialect', 'mysql'],
    ['ast', { sql }]
  );
  assert.deepEqual(
    calls.map((c) => c.request.dialect),
    ['mysql', 'generic']
  );
  assert.throws(() => project('analyzer::types', ['typeDialect', 'mysql']), /Unpaired/);
});

test('splitting, template rendering, file limits and legacy extraction retain their inputs', () => {
  const sql = 'select field from inbox';
  const range = { sql, dialect: 'mssql' };
  const template = { sql, templateConfig: { mode: 'dbt', context: { value: 15 } } };
  const files = { ...range, files: [{ name: 'query.sql', content: sql }] };
  const split = project('analyzer::ranges', ['ranges', range])[0];
  assert.equal(split.api, 'split');
  assert.deepEqual(split.request, range);
  assert.deepEqual(project('templater::example', ['template', template])[0].request, {
    ...template,
    dialect: 'generic',
  });
  assert.deepEqual(project('analyzer::input', ['limits', files])[0].request, files);
  const extraction = project('extractors::sample', ['parse', range]);
  assert.deepEqual(
    extraction.map((c) => c.api),
    ['analyze', 'legacy']
  );
  assert.ok(extraction.every((c) => c.request.sql === sql));
});

test('unsupported setup has no projections and corrupt captures fail loudly', () => {
  assert.deepEqual(project('analyzer::setup', ['analyzer', { sql: '' }]), []);
  assert.deepEqual(requests({ test: 'skip', outcome: 'ignored', events: [] }), []);
  assert.throws(
    () => requests({ test: 'bad', outcome: 'FAILED', events: [] }),
    /Unexpected test outcome/
  );
  assert.throws(() => project('bad', ['analyze', { dialect: 'mysql' }]), /Missing SQL/);
  assert.throws(() => project('bad', ['split', { sql: '' }]), /Incomplete/);
  assert.throws(() => project('bad', ['unknown', { sql: '' }]), /Unknown event/);
});
