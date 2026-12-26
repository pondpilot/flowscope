import { DEFAULT_PROJECT, DEFAULT_DBT_PROJECT } from '../../app/src/lib/default-projects.ts';
import { cases } from '../differential/cases.mjs';
import { methods } from '../differential/engines.mjs';

// Mirror the worker's main request. Parse the DDL once, outside the timer,
// so both implementations receive exactly the same schema and file paths.
function projectRequest({ dialect, files, schemaSQL, templateMode }, rust, lint) {
  const ddl = {
    sql: '',
    files: [{ name: 'schema.sql', content: schemaSQL }],
    dialect,
    schema: { allowImplied: true },
  };
  const { resolvedSchema } = JSON.parse(rust.analyze_sql_json(JSON.stringify(ddl)));
  const tables = resolvedSchema.tables.map(({ catalog, schema, name, columns }) => ({
    catalog,
    schema,
    name,
    columns: columns.map(({ name, dataType, foreignKey, isPrimaryKey }) => ({
      name,
      dataType,
      foreignKey,
      isPrimaryKey,
    })),
  }));
  return {
    sql: '',
    files: files
      .filter((f) => f.name.endsWith('.sql'))
      .map((f) => ({ name: f.path, content: f.content })),
    dialect,
    schema: { allowImplied: true, tables },
    options: { enableColumnLineage: true, hideCtes: false, lint: { enabled: lint } },
    ...(templateMode !== 'raw' && { templateConfig: { mode: templateMode, context: {} } }),
  };
}

export function workloads(rust) {
  const corpus = new Map(Array.from(cases(), ({ id, request }) => [id, request]));
  const fixtures = [...corpus].filter(([id]) => id.startsWith('analyze/fixture/'));
  const single = (name, request, op = 0) => {
    if (!request) throw new Error('Missing input for ' + name);
    return {
      name,
      op,
      method: [methods.analyze, methods.context, methods.items, methods.split][op],
      requests: [request],
    };
  };
  const ecom = projectRequest(DEFAULT_PROJECT, rust, false);
  const linted = { ...ecom, options: { ...ecom.options, lint: { enabled: true } } };
  return [
    single('Select', corpus.get('analyze/fixture/postgres/01_basic_select.sql')),
    single('Join', corpus.get('analyze/fixture/postgres/02_join.sql')),
    single('CTEs', corpus.get('analyze/fixture/postgres/03_cte.sql')),
    single('Oracle insert', corpus.get('analyze/fixture/oracle/insert_rms_fct_segment.sql')),
    single('E-commerce', ecom),
    single('E-commerce + lint', linted),
    single('Jaffle Shop + lint', projectRequest(DEFAULT_DBT_PROJECT, rust, true)),
    single('Completion', corpus.get('items/dialect/postgres'), 2),
    single(
      'Split project',
      { sql: ecom.files.map((file) => file.content).join('\n'), dialect: ecom.dialect },
      3
    ),
    {
      name: fixtures.length + ' fixtures',
      op: 0,
      method: methods.analyze,
      requests: fixtures.map(([, request]) => request),
    },
    // Keep the default above, then isolate the known CV03 discrepancy.
    single('E-commerce lint except CV03', {
      ...ecom,
      options: { ...ecom.options, lint: { enabled: true, disabledRules: ['LINT_CV_003'] } },
    }),
    {
      name: fixtures.length + ' fixtures + lint',
      op: 0,
      method: methods.analyze,
      requests: fixtures.map(([id]) => corpus.get(id.replace('analyze/fixture/', 'analyze/lint/'))),
    },
  ];
}
