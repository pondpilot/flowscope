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

### Lint Diagnostics

Enable linting via the `options.lint` field. Lint issues appear in `result.issues` with codes prefixed by `LINT_`:

```typescript
const result = await analyzeSql({
  sql: 'SELECT * FROM users',
  dialect: 'postgres',
  options: { lint: { enabled: true } },
});

const lintIssues = result.issues.filter((i) => i.code.startsWith('LINT_'));
```

See the [FlowScope documentation](https://github.com/pondpilot/flowscope/tree/master/docs) for more details.
