# @pondpilot/flowscope-core

The TypeScript client library for FlowScope.

## Overview

The package ships the Blood engine as a single WebAssembly module and
provides typed analysis, completion, statement splitting and export APIs.
Use a modern browser or Node.js 22.18+ (Node 24 is tested in CI). The
default loader reads the bundled module from disk in Node and fetches it
relative to the package in the browser.

## Installation

```bash
npm install @pondpilot/flowscope-core
```

## Usage

```typescript
import {
  analyzeSql,
  edgesInStatement,
  initWasm,
  nodesInStatement,
} from '@pondpilot/flowscope-core';

await initWasm();

const result = await analyzeSql({
  sql: 'SELECT * FROM users',
  dialect: 'duckdb',
});

console.log('All graph nodes:', result.nodes);
console.log('All graph edges:', result.edges);

for (const statement of result.statements) {
  console.log({
    metadata: statement,
    nodes: nodesInStatement(result, statement.statementIndex),
    edges: edgesInStatement(result, statement.statementIndex),
  });
}
```

Bundlers such as Vite resolve the package-owned WASM URL automatically. Pass
`wasmUrl` only when a host deliberately serves the binary from a custom
location. Bundling a second copy in the public asset directory is unnecessary.

### Dialects and editor completion

Use the same dialect for analysis, splitting and completion. For a JavaScript
editor, request UTF-16 offsets so the response spans can index the string directly.

```typescript
import { completionItems, splitStatements, VALID_DIALECTS } from '@pondpilot/flowscope-core';

const sql = 'WITH recent AS (SELECT order_id FROM orders) SELECT r.or FROM recent AS r';
const dialect = 'trino';
const statements = await splitStatements({ sql, dialect, encoding: 'utf16' });
const suggestions = await completionItems({
  sql,
  dialect,
  cursorOffset: sql.indexOf('r.or') + 'r.or'.length,
  encoding: 'utf16',
});
console.log(VALID_DIALECTS, statements, suggestions.token?.span, suggestions.items);
```

### Lint Diagnostics

Enable linting via the `options.lint` field. Lint issues appear in `result.issues` with codes prefixed by `LINT_`:

```typescript
const result = await analyzeSql({
  sql: 'SELECT u.id FROM users u',
  dialect: 'postgres',
  options: {
    lint: {
      enabled: true,
      enabledRules: ['AL01', 'layout.*'],
      disabledRules: ['LT12'],
      ruleConfigs: { AL01: { aliasing: 'explicit' } },
    },
  },
});

const lintIssues = result.issues.filter((i) => i.code.startsWith('LINT_'));
```

Omit `enabledRules` to run all applicable rules. An empty array selects none.
Exclusions win over inclusions. Selectors accept short codes, `LINT_*` codes,
SQLFluff names, groups and glob patterns. For example, `AL01` and
`aliasing.table` both select `LINT_AL_001`.

See the [FlowScope documentation](https://github.com/pondpilot/flowscope/tree/master/docs) for more details.
