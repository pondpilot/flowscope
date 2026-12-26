// The schema below deliberately covers primary keys, foreign keys, and
// collisions with CREATE statements later in the same workload.
const tables = [
  {
    name: 'users',
    columns: [
      { name: 'id', dataType: 'int', isPrimaryKey: true },
      { name: 'name', dataType: 'varchar' },
      { name: 'balance', dataType: 'decimal' },
    ],
  },
  {
    name: 'orders',
    columns: [
      { name: 'id', dataType: 'int' },
      { name: 'user_id', dataType: 'int', foreignKey: { table: 'users', column: 'id' } },
      { name: 'total', dataType: 'numeric' },
    ],
  },
];
const namespaced = {
  tables: tables.map((table) => ({ ...table, schema: 'raw' })),
  defaultSchema: 'raw',
  searchPath: [{ schema: 'raw' }],
};
const options = { lint: {} };
const modes = {
  base: {},
  schema: { schema: { tables } },
  searchPath: { schema: namespaced },
  utf16: { encoding: 'utf16' },
  tables: { options: { enableColumnLineage: false } },
  lint: { options },
};

// Each pair is one named file followed by the inline editor buffer.
const pairs = [
  ['simple', 'SELECT id FROM users', 'SELECT id, name FROM users'],
  [
    'cte',
    'WITH u AS (SELECT id, name FROM users) SELECT id FROM u',
    'SELECT u.id FROM users u WHERE u.id>0',
  ],
  [
    'ddl',
    'CREATE TABLE users (id INT, name VARCHAR(32)); CREATE VIEW v AS SELECT id, name FROM users',
    'SELECT * FROM v WHERE id>1',
  ],
  [
    'cross',
    'CREATE TABLE sales AS SELECT user_id, sum(total) AS total FROM orders GROUP BY user_id',
    'SELECT u.name, s.total FROM users u JOIN sales s ON u.id=s.user_id',
  ],
  [
    'self',
    'CREATE VIEW buyers AS SELECT u.id FROM users u JOIN orders o ON o.user_id=u.id',
    'SELECT a.id, b.id AS other FROM buyers a JOIN buyers b ON a.id=b.id',
  ],
  [
    'keys',
    'SELECT u.id, SUM(o.total) as total FROM users u JOIN orders o ON o.user_id=u.id GROUP BY u.id',
    'SELECT u.name, o.id FROM users u LEFT JOIN orders o ON u.id=o.user_id',
  ],
  [
    'forward',
    'SELECT id FROM v; SELECT name FROM v',
    'CREATE VIEW v AS SELECT * FROM users; SELECT * FROM v',
  ],
  [
    'duplicate',
    'CREATE VIEW users AS SELECT 1 AS id',
    'CREATE TABLE users(id INT); SELECT * FROM users',
  ],
  [
    'recursive',
    'WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<10) SELECT n FROM seq',
    'WITH ord AS (SELECT u.id FROM users u) SELECT * FROM ord',
  ],
  [
    'recover',
    'SELECT id FROM users; SELECT * FROM; SELECT name FROM users',
    'SELECT 1;; -- note\nSELECT 2;',
  ],
  [
    'update',
    'INSERT INTO orders (id,user_id,total) SELECT id,id,balance FROM users',
    'UPDATE orders SET total=total+1 WHERE user_id IN (SELECT id FROM users)',
  ],
  [
    'unicode',
    "SELECT '🌲' AS tree, u.id FROM users u WHERE name='é'; SELECT 2",
    "SELECT 名 FROM 顧客; SELECT '👩🏽‍💻' AS developer",
  ],
  [
    'labels',
    'SELECT A.id AS Cart, B.id AS UserID FROM orders A JOIN users B ON A.user_id = B.id',
    'select id, Name from USERS',
  ],
  [
    'drop',
    'CREATE TABLE x (id INT); INSERT INTO x SELECT id FROM users',
    'DROP TABLE x; CREATE VIEW x AS SELECT name FROM users; SELECT * FROM x',
  ],
  [
    'history',
    'CREATE TABLE a AS SELECT id FROM users; CREATE TABLE b AS SELECT * FROM a',
    'CREATE TABLE c AS SELECT * FROM b; SELECT id FROM c',
  ],
  ['errors', 'SELECT * FROM; BAD SQL', 'SELECT * FROM; SELECT 1 FROM foo F'],
  [
    'stars',
    'SELECT * FROM orders; SELECT * FROM users',
    'SELECT u.*, o.* FROM users u JOIN orders o ON o.user_id = u.id',
  ],
  ['nonsql', '  -- a \n/* b */', '  \n '],
  [
    'merges',
    'MERGE INTO users u USING orders o ON u.id=o.user_id WHEN MATCHED THEN UPDATE SET balance=o.total',
    'SELECT * FROM users',
  ],
  [
    'json',
    "SELECT data ->> 'type' AS event_type FROM logs WHERE ts < CURRENT_TIMESTAMP",
    "SELECT CAST(payload->>'foo' AS INT) AS detail FROM logs",
  ],
  [
    'tags',
    'SELECT id FROM users WHERE id IN (SELECT user_id FROM orders WHERE total > 0)',
    'SELECT * FROM (SELECT u.id, SUM(o.total) AS total FROM users u JOIN orders o ON u.id=o.user_id GROUP BY u.id) b',
  ],
];

const repeated = [
  'SELECT 1;;',
  'select * FROM t',
  'SELECT x, Foo FROM t; SELECT a, Col FROM bar',
  ' SELECT    xyz FROM abc a WHERE a.b=1;',
  'SELECT 1;\n   SELECT 2;',
  '--hi\nSELECT a As a, b FROM mytab;',
  'SELECT * FROM; SELECT * FROM t;',
  'SELECT 1;\n\n\n\nSELECT 2;',
  'SELECT x, 1 + 2, COUNT(*) FROM foo f WHERE t=3 GROUP BY x',
  "SELECT x FROM a ; SELECT 'open",
  'SELECT 1; SELECT  2 \n',
];

function* dbtCases(dialect, materialized) {
  const file = {
    name: 'models/stg/orders.sql',
    content: `{{ config(materialized='${materialized}') }}\nSELECT id, user_id, total FROM {{ source('raw','orders') }}`,
  };
  const base = {
    sql: "SELECT x.id, x.total FROM {{ ref('orders') }} x",
    dialect,
    sourceName: 'models/mart/agg.sql',
    files: [file],
    templateConfig: { mode: 'dbt' },
  };
  const variants = {
    base: {},
    duplicate: { files: [file, { ...file, name: 'models/other/orders.sql' }] },
    third: {
      files: [file, { name: 'models/second.sql', content: "SELECT id FROM {{ ref('orders') }}" }],
    },
    scalar: { sql: "SELECT 1 AS id, (SELECT max(id) FROM {{ ref('orders') }}) AS max_id" },
    searchPath: { schema: namespaced },
    lint: { options },
    star: { sql: "SELECT * FROM {{ ref('orders') }}" },
    json: { sql: "SELECT * FROM {{ ref('orders') }} WHERE id IN ({{ var('ids', '1,2') }})" },
  };
  for (const [mode, extra] of Object.entries(variants)) {
    yield {
      id: `analyze/workload/dbt/${dialect}/${materialized}/${mode}`,
      request: { ...base, ...extra },
    };
  }
}

export function* workloadCases(dialects) {
  for (const dialect of dialects) {
    for (const [name, content, sql] of pairs) {
      const base = { sql, dialect, files: [{ name: 'a.sql', content }], sourceName: 'b.sql' };
      for (const [mode, extra] of Object.entries(modes)) {
        yield { id: `analyze/workload/${dialect}/${name}/${mode}`, request: { ...base, ...extra } };
      }
    }

    // Adjacent identical sources may share a lint document. The local
    // statement index and the cursor into its tokens must still restart.
    for (const [i, content] of repeated.entries()) {
      const file = { name: 'a.sql', content };
      for (const name of ['a.sql', 'b.sql']) {
        yield {
          id: `analyze/workload/${dialect}/repeated/${i}/${name}`,
          request: { sql: '', dialect, files: [file, { name, content }], options },
        };
      }
    }
  }
  for (const dialect of [
    'generic',
    'snowflake',
    'postgres',
    'bigquery',
    'mysql',
    'duckdb',
    'redshift',
    'mssql',
  ]) {
    for (const materialized of ['table', 'view', 'ephemeral', 'dynamic', 'incremental']) {
      yield* dbtCases(dialect, materialized);
    }
  }
}
