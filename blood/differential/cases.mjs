import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { workloadCases } from './workload.mjs';

const root = new URL('../../crates/flowscope-core/tests/fixtures/', import.meta.url);
const api = JSON.parse(readFileSync(new URL('../../docs/api_schema.json', import.meta.url)));
const dialects = api.AnalyzeRequest.definitions.Dialect.enum;

// Preserve comments, delimiters and malformed statements. Splitting a file
// before analysis would skip parser recovery and change diagnostic offsets.
export function* sqlfluffCases(checkout, lint = false) {
  const base = join(checkout, 'test', 'fixtures', 'dialects');
  for (const dir of readdirSync(base, { withFileTypes: true }).sort(byName)) {
    if (!dir.isDirectory()) continue;
    const dialect = { tsql: 'mssql', sparksql: 'databricks' }[dir.name] ?? dir.name;
    if (!dialects.includes(dialect)) continue;
    const folder = join(base, dir.name);
    for (const file of readdirSync(folder, { withFileTypes: true }).sort(byName)) {
      if (!file.isFile() || !file.name.endsWith('.sql')) continue;
      const name = `sqlfluff/${dir.name}/${file.name}`;
      const sql = readFileSync(join(folder, file.name), 'utf8');
      if (lint) {
        yield {
          id: `analyze/sqlfluff-lint/${dir.name}/${file.name}`,
          request: { sql, dialect, options: { lint: { enabled: true } } },
        };
        continue;
      }
      yield { id: 'analyze/' + name, request: { sql, dialect } };
      yield { id: 'split/' + name, request: { sql, dialect } };
    }
  }
}

function byName(a, b) {
  return a.name.localeCompare(b.name, 'en');
}

// The parity test runner emits one entry per invocation, including repeated
// calls within a test. Never collapse identical requests into a single case.
export function* requestCases(text) {
  const commands = new Map([
    ['analyze', 'analyze'],
    ['completion-context', 'context'],
    ['completion-items', 'items'],
  ]);
  const ids = new Set();
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    try {
      const { id, suite, test, command, request } = JSON.parse(line);
      const parts = typeof id === 'string' && /^([^/]+)\/([^/]+)\/([^/]+)\/[1-9]\d*$/.exec(id);
      if (!parts || parts[1] !== commands.get(command) || parts[2] !== suite || parts[3] !== test) {
        throw new Error('Expected a parity request with a matching API/suite/test/call ID');
      }
      if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new Error('Expected a request object');
      }
      if (ids.has(id)) throw new Error('Duplicate request ID ' + id);
      ids.add(id);
      yield { id, suite, test, command, request };
    } catch (error) {
      throw new Error(`Invalid --requests line ${index + 1}: ${error.message}`);
    }
  }
}

function* sqlFiles(dir = '') {
  const entries = readdirSync(new URL(dir, root), { withFileTypes: true });
  for (const entry of entries.sort(byName)) {
    const path = dir + entry.name;
    if (entry.isDirectory()) yield* sqlFiles(path + '/');
    else if (path.endsWith('.sql')) yield path;
  }
}

function fixtures() {
  const schemas = new Map(
    readdirSync(new URL('schemas/', root))
      .filter((name) => name.endsWith('.json'))
      .map((name) => [name, JSON.parse(readFileSync(new URL('schemas/' + name, root)))])
  );
  return Array.from(sqlFiles(), (name) => {
    const dir = name.split('/')[0];
    const dialect = dir === 'templated' ? 'generic' : dir;
    if (!dialects.includes(dialect)) throw new Error(`Unknown fixture dialect for ${name}`);
    const sql = readFileSync(new URL(name, root), 'utf8');
    const request = { sql, dialect };
    if (dir === 'templated') {
      request.sourceName = name;
      request.templateConfig = name.includes('/dbt_')
        ? { mode: 'dbt', context: { vars: { analysis_version: 'v2' } } }
        : {
            mode: 'jinja',
            context: { table_name: 'users', include_email: true, active_only: true },
          };
    }
    const schema = schemas.get(
      name.endsWith('/09_customer_360.sql') ? 'customer_360_schema.json' : `${dialect}_sample.json`
    );
    return { name, request, schema };
  });
}

const users = {
  name: 'users',
  columns: [
    { name: 'id', dataType: 'INTEGER', isPrimaryKey: true },
    { name: 'email', dataType: 'VARCHAR' },
  ],
};
const orders = {
  name: 'orders',
  columns: [
    { name: 'id', dataType: 'INTEGER' },
    { name: 'user_id', dataType: 'INTEGER', foreignKey: { table: 'users', column: 'id' } },
    { name: 'total', dataType: 'DECIMAL' },
  ],
};
const schema = { tables: [users, orders] };
const unicode = "SELECT '🍵' AS thé; SELECT café FROM résumé WHERE café = '東京';";

function* analysisCases() {
  const lint = { lint: { enabled: true } };
  const samples = [
    ['crud/create', 'CREATE TABLE users (id INT PRIMARY KEY, email TEXT UNIQUE)'],
    [
      'crud/read',
      'SELECT u.id, o.total FROM users u JOIN orders o ON u.id = o.user_id',
      { schema },
    ],
    ['crud/insert', "INSERT INTO users (id, email) VALUES (1, 'a'), (2, 'b') RETURNING id"],
    ['crud/update', 'UPDATE orders o SET total = s.total FROM staging s WHERE o.id = s.id'],
    ['crud/delete', 'DELETE FROM users u USING disabled d WHERE u.id = d.user_id RETURNING u.id'],
    [
      'crud/merge',
      'MERGE INTO users u USING staged s ON u.id = s.id WHEN MATCHED THEN UPDATE SET email = s.email WHEN NOT MATCHED THEN INSERT (id, email) VALUES (s.id, s.email)',
    ],
    [
      'crud/constraints',
      'CREATE TABLE child (a INT, b INT, PRIMARY KEY (a,b), FOREIGN KEY (a,b) REFERENCES parent (x,y))',
    ],
    [
      'crud/describe',
      "CREATE TABLE users (id INT); COMMENT ON TABLE users IS 'Members'; COMMENT ON COLUMN users.id IS 'Primary key'; SELECT id FROM users;",
    ],
    [
      'crud/lifecycle',
      'CREATE TEMP TABLE t AS SELECT * FROM users; ALTER TABLE t RENAME TO former; CREATE VIEW v AS SELECT id FROM former; DROP TABLE former; SELECT * FROM v;',
      { schema },
    ],
    [
      'schema/ambiguous',
      'SELECT id, email FROM users u JOIN orders o ON u.id = o.user_id',
      { schema },
    ],
    [
      'schema/strict',
      'CREATE TABLE t (id INT); SELECT t.*, u.missing FROM t JOIN users u USING (id)',
      { schema: { ...schema, allowImplied: false } },
    ],
    [
      'schema/search-path',
      'SELECT * FROM users',
      {
        schema: {
          tables: ['prod', 'archive'].map((scope) => ({ ...users, schema: scope, catalog: 'db' })),
          searchPath: [
            { schema: 'archive', catalog: 'db' },
            { schema: 'prod', catalog: 'db' },
          ],
        },
      },
    ],
    [
      'schema/quoted',
      'SELECT "Email" FROM "Users"',
      {
        schema: {
          caseSensitivity: 'exact',
          tables: [{ name: 'Users', columns: [{ name: 'Email' }] }],
        },
      },
    ],
    [
      'files/chain',
      'SELECT * FROM active_users;',
      {
        sourceName: 'inline.sql',
        options: { graphDetailLevel: 'script' },
        files: [
          { name: 'init.sql', content: 'CREATE TABLE users (id INT, active BOOLEAN);' },
          {
            name: 'views.sql',
            content: 'CREATE VIEW active_users AS SELECT id FROM users WHERE active;',
          },
        ],
      },
    ],
    [
      'files/recovery',
      '',
      {
        files: [
          { name: 'a.sql', content: 'SELECT ( FROM' },
          { name: 'b.sql', content: 'SELECT 1' },
        ],
      },
    ],
    [
      'templates/dbt-chain',
      '',
      {
        templateConfig: { mode: 'dbt' },
        files: [
          {
            name: 'models/staging/stg.sql',
            content:
              "{{ config(materialized='ephemeral') }} SELECT id FROM {{ source('raw', 'orders') }}",
          },
          {
            name: 'models/marts/final.sql',
            content: "{{ config(materialized='view') }} SELECT id FROM {{ ref('stg') }}",
          },
        ],
      },
    ],
    [
      'templates/dbt-variable',
      "SELECT * FROM {{ ref('project', 'users') }} WHERE id = {{ var('user_id', 1) }}",
      {
        sourceName: 'models/customers.sql',
        templateConfig: { mode: 'dbt', context: { vars: { user_id: 42 } } },
      },
    ],
    [
      'templates/jinja-loop',
      'SELECT {% for col in columns %}{{ col }}{% if not loop.last %}, {% endif %}{% endfor %} FROM users',
      { templateConfig: { mode: 'jinja', context: { columns: ['id', 'email'] } } },
    ],
    ['templates/undefined', 'SELECT * FROM {{ missing }}', { templateConfig: { mode: 'jinja' } }],
    ['templates/raw', "SELECT * FROM {{ ref('users') }}", { templateConfig: { mode: 'raw' } }],
    [
      'templates/dbt-cte-lint',
      "WITH totals AS (SELECT id, sum(amount) AS total FROM {{ ref('payments') }} GROUP BY id) SELECT * FROM totals",
      { templateConfig: { mode: 'dbt' }, options: { ...lint, hideCtes: true } },
    ],
    [
      'lint/batch-recovery',
      'SELECT ARRAY[[1, 2]]; SELECT count (a.x) AS y, FROM a LEFT JOIN b ON b.id = a.id; CREATE TABLE sink (i int);',
      { options: lint },
    ],
    [
      'lint/leading-from',
      'WITH q AS (SELECT id, amount FROM sales), FROM q LEFT JOIN items i ON i.id = q.id SELECT q.amount',
      { dialect: 'duckdb', options: lint },
    ],
    [
      'lint/leading-from-retry',
      'WITH q AS (SELECT a, b FROM t), FROM q SELECT q.a, s.b',
      { dialect: 'generic', options: lint },
    ],
    ['lint/partial-filter', 'SELECT count(*) FILTER ( FROM tab t', { options: lint }],
    ['lint/filter-alias', 'SELECT (x) FILTER FROM t', { options: lint }],
    [
      'lint/nested-from',
      'SELECT * FROM (FROM q SELECT a) AS s',
      { dialect: 'duckdb', options: lint },
    ],
    [
      'lint/count-argument',
      'FROM sales SELECT count(1,) AS n',
      { dialect: 'duckdb', options: lint },
    ],
    [
      'lint/parenthesized-branches',
      'SELECT t.id FROM t JOIN ((SELECT id FROM a) UNION ALL SELECT id FROM t) AS sub ON sub.id=t.id',
      { options: lint },
    ],
    [
      'lint/set-by-name',
      'SELECT sku FROM orders WHERE id IN ((SELECT a.id FROM a) UNION ALL BY NAME (SELECT id FROM b))',
      { dialect: 'duckdb', options: lint },
    ],
    [
      'lint/truth-identifier',
      'SELECT p.id FROM p LEFT JOIN t ON p.id = t.id WHERE p.active = TRUE',
      { dialect: 'mssql', options: lint },
    ],
    [
      'lint/truth-predicate',
      'SELECT p.id FROM p LEFT JOIN t ON p.id = t.id WHERE p.active IS NOT UNKNOWN',
      { dialect: 'oracle', options: lint },
    ],
    [
      'lint/parameter',
      'SELECT @arg FROM p LEFT JOIN t ON p.id = t.id',
      { dialect: 'redshift', options: lint },
    ],
    [
      'lint/config',
      'select x.id, name FROM users x WHERE email = NULL',
      {
        options: {
          lint: {
            enabled: true,
            disabledRules: ['LT12', 'aliasing.table'],
            ruleConfigs: { CP01: { capitalisation_policy: 'upper' } },
          },
        },
      },
    ],
    [
      'lint/disabled',
      'select id, name FROM users u WHERE email = NULL',
      { options: { lint: { enabled: false } } },
    ],
    ['validation/empty', ''],
    ['validation/incomplete', 'SELECT * FROM'],
    ['validation/incomplete-cast', 'SET @BinVar = CAST(REPL', { dialect: 'mssql' }],
    ['validation/missing-value', "SELECT struct_insert({'a': 1}, b := )", { dialect: 'duckdb' }],
    ['validation/recovery', "SELECT 1; SELECT , FROM broken; SELECT 'ok';"],
    ['validation/unclosed', "SELECT 'unfinished"],
    [
      'validation/recursive',
      'WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM t WHERE n<10) SELECT * FROM t',
    ],
  ];
  for (const [name, sql, extra] of samples) {
    yield { id: 'analyze/' + name, request: { sql, dialect: 'postgres', ...extra } };
  }
}

function* completions(name, request) {
  for (const api of ['context', 'items']) yield { id: `${api}/${name}`, request };
}

function* cursorCases() {
  for (const [name, marked] of [
    ['empty', '|'],
    ['prefix', 'SEL|'],
    ['projection', 'SELECT | FROM users'],
    ['qualified', 'SELECT u.| FROM users u JOIN orders o ON u.id = o.user_id'],
    ['from', 'SELECT * FROM |'],
    ['join', 'SELECT * FROM users u JOIN orders o ON |'],
    ['cte', 'WITH totals AS (SELECT SUM(total) AS amount FROM orders) SELECT t.| FROM totals t'],
    ['comment', 'SELECT 1; -- note |'],
    ['string', "SELECT 'par|tial'"],
    ['subquery', 'SELECT * FROM users WHERE id IN (SELECT | FROM orders)'],
    ['multi', 'SELECT 1; SELECT * FROM orders WHERE tot|'],
  ]) {
    yield* completions('cursor/' + name, {
      sql: marked.replace('|', ''),
      cursorOffset: Buffer.byteLength(marked.slice(0, marked.indexOf('|'))),
      dialect: 'duckdb',
      schema,
    });
  }
  for (const dialect of dialects) {
    const sql = 'SELECT u.id, o.total FROM users u JOIN orders o ON u.id = o.user_id WHERE o.';
    yield* completions('dialect/' + dialect, { sql, dialect, schema, cursorOffset: sql.length });
    yield {
      id: 'analyze/dialect/' + dialect,
      request: { sql: sql + 'total > 0', dialect, schema },
    };
  }
}

function hasCte(sql) {
  return /\bWITH\s+(?:RECURSIVE\s+)?[\w$]+\s+AS\s*\(/i.test(sql);
}

export function* cases() {
  const corpus = fixtures();
  for (const { name, request } of corpus) yield { id: 'analyze/fixture/' + name, request };
  for (const { name, request, schema } of corpus) {
    const variant = (suite, extra) => ({
      id: `analyze/${suite}/${name}`,
      request: { ...request, ...extra },
    });
    yield variant('tables', { options: { enableColumnLineage: false, graphDetailLevel: 'table' } });
    yield variant('lint', { options: { lint: { enabled: true } }, sourceName: name });
    if (schema) {
      yield variant('schema', {
        schema,
        options: { enableColumnLineage: true, graphDetailLevel: 'column' },
      });
    }
    if (hasCte(request.sql)) yield variant('hide-ctes', { options: { hideCtes: true } });
    const { sql, dialect } = request;
    yield { id: 'split/fixture/' + name, request: { sql, dialect } };
    const cursorOffset = Buffer.byteLength(sql.trimEnd().replace(/;$/, ''));
    yield* completions('fixture/' + name, { sql, dialect, cursorOffset, schema });
  }
  yield* analysisCases();
  yield* cursorCases();
  for (const encoding of ['utf8', 'utf16']) {
    const request = { sql: unicode, dialect: 'postgres', encoding };
    yield { id: 'analyze/encoding/' + encoding, request };
    yield { id: 'split/encoding/' + encoding, request };
    const prefix = unicode.slice(0, unicode.indexOf(' FROM'));
    const cursorOffset = encoding === 'utf8' ? Buffer.byteLength(prefix) : prefix.length;
    yield* completions('encoding/' + encoding, { ...request, cursorOffset });
  }
  for (const [name, sql, dialect] of [
    ['quoted', "SELECT 'a;''b'; /* ; */ SELECT 2; -- ;\n SELECT 3;"],
    ['dollar', 'DO $body$ BEGIN PERFORM 1; END; $body$; SELECT 2;', 'postgres'],
    ['batch', 'SELECT [a;b]\r\nGO\r\nSELECT 2;\r\nGO 2\r\n', 'mssql'],
    ['comment', '/* outer /* ; */ ; */ SELECT 1; SELECT 2;', 'postgres'],
    ['unclosed', "SELECT 1; SELECT 'open", 'generic'],
  ]) {
    yield { id: 'split/syntax/' + name, request: { sql, dialect } };
  }

  // Exercise the JSON boundary itself. These should return structured errors, never trap.
  for (const api of ['analyze', 'context', 'items', 'split']) {
    for (const [name, request] of [
      ['malformed', '{"sql":'],
      ['dialect', { sql: 'SELECT 1', dialect: 'unknown', cursorOffset: 0 }],
      ['encoding', { sql: 'SELECT 1', dialect: 'generic', encoding: 'utf32', cursorOffset: 0 }],
      ['missing-sql', { dialect: 'generic' }],
    ]) {
      yield { id: `${api}/invalid/${name}`, request };
    }
  }
  yield* completions('invalid/surrogate', {
    sql: '🍵',
    dialect: 'generic',
    encoding: 'utf16',
    cursorOffset: 1,
  });
  yield* completions('invalid/offset', { sql: 'SELECT', dialect: 'generic', cursorOffset: 100 });

  // Append independent suites so the original first-pass Rust call sequence stays stable.
  for (const { name, request, schema } of corpus) {
    if (schema && hasCte(request.sql)) {
      yield {
        id: 'analyze/hide-ctes-schema/' + name,
        request: { ...request, schema, options: { hideCtes: true } },
      };
    }
  }
  for (const name of ['test-namespace.sql', 'blood/differential/sample.sql']) {
    const sql = readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
    const request = { sql, dialect: 'generic' };
    yield { id: 'analyze/example/' + name, request: { ...request, sourceName: name } };
    yield { id: 'split/example/' + name, request };
  }
  for (const { name, request } of corpus) {
    yield { id: 'legacy/fixture/' + name, request: request.sql };
  }
  for (const [name, sql] of [
    ['empty', ''],
    ['duplicates', 'SELECT * FROM t a JOIN t b ON a.id = b.id; SELECT * FROM t'],
    ['quoted', 'SELECT * FROM "Db"."Schema"."Table"'],
    ['incomplete', 'SELECT * FROM'],
    ['unclosed', "SELECT 'unfinished"],
  ]) {
    yield { id: 'legacy/syntax/' + name, request: sql };
  }
  yield* workloadCases(dialects);
}
