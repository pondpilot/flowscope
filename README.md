# FlowScope

[![CI](https://github.com/pondpilot/flowscope/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/pondpilot/flowscope/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-available-brightgreen.svg)](docs/README.md)
[![codecov](https://codecov.io/gh/pondpilot/flowscope/graph/badge.svg)](https://codecov.io/gh/pondpilot/flowscope)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/typescript-5.0+-blue.svg)](https://www.typescriptlang.org)
[![WebAssembly](https://img.shields.io/badge/wasm-ready-purple.svg)](https://webassembly.org)
[![npm](https://img.shields.io/npm/v/@pondpilot/flowscope-core.svg)](https://www.npmjs.com/package/@pondpilot/flowscope-core)

FlowScope includes a full web application at [flowscope.pondpilot.io](https://flowscope.pondpilot.io) for interactive, multi-file SQL lineage analysis.

The [Blood engine](blood/README.md) tracks how tables, CTEs and columns flow through SQL transformations. It runs natively in the CLI and through WebAssembly in the browser and Node.js. Browser analysis keeps your SQL on your device.

## Getting Started

### Web Application

The easiest way to use FlowScope is through the hosted web app — no installation required:

**[flowscope.pondpilot.io](https://flowscope.pondpilot.io)**

Features:
- Drag and drop SQL files or paste queries directly
- Interactive lineage graph with table and column-level views
- Multi-file project support with schema DDL
- dbt/Jinja template preprocessing for dbt models
- Export to Mermaid, JSON, CSV, Excel, or HTML reports
- Librarian — AI chat panel that answers questions about your data based on lineage analysis and uploaded PDF docs
- SQL lineage analysis runs in your browser by default. Librarian sends prompt context to an AI provider only after you configure the provider and submit a question.

When Librarian is used, its request includes the active SQL snippet, formatted lineage, relevant text excerpts and citations from uploaded PDFs, recent Librarian chat history, and the question. The browser sends this data directly to the configured AI provider. PDF extraction, embeddings, and vector search remain local. See the [Librarian privacy details](docs/librarian.md#privacy).

### Command-Line Interface

For scripting and CI/CD integration, install the CLI:

[GitHub Releases](https://github.com/pondpilot/flowscope/releases) include prebuilt
CLI archives for Linux (x86_64 and aarch64), macOS (Intel and Apple Silicon),
and Windows (x86_64).
Each archive has a SHA-256 checksum file. See the [CLI installation guide](cli/README.md#prebuilt-binaries)
for download and verification steps.

For a source build, install the [development prerequisites](CONTRIBUTING.md#setup)
and run these commands in the checkout. The CLI includes the local web UI.

```bash
just install
just install-cli  # installs to $HOME/.local/bin by default
```

Basic usage:

```bash
# Analyze a SQL file
flowscope query.sql

# Analyze with a specific dialect
flowscope -d snowflake etl/*.sql

# Generate a Mermaid diagram
flowscope -f mermaid -v column query.sql > lineage.mmd

# Export to Excel with schema awareness
flowscope -s schema.sql -f xlsx -o report.xlsx queries/*.sql

# Pipe from stdin
cat query.sql | flowscope -d postgres
```

Output formats: `table` (default), `json`, `mermaid`, `html`, `sql`, `csv`, `xlsx`, `duckdb`, `dali`. Live catalogs and DuckDB database files require [client libraries](cli/README.md#live-database-schema-introspection).

### Linting

FlowScope supports the 81 standard rule names in SQLFluff 4.6.1. Select
rules by code, group or pattern. Some checks require a specific dialect or
an explicit [rule setting](docs/linter-architecture.md).

```bash
# Lint SQL files
flowscope --lint queries/*.sql

# Check layout and keyword case, excluding line length
flowscope --lint -d trino --rules 'layout,CP01' --exclude-rules LT05 queries/*.sql

# Lint and auto-fix
flowscope --lint --fix queries/*.sql

# JSON output for CI integration
flowscope --lint -f json queries/*.sql
```

See the [CLI examples](cli/README.md#lint-and-auto-fix) and the
[SQLFluff comparisons](docs/dialect-parity.md) for coverage and differences.

### Serve Mode (Local Web UI)

Run FlowScope as a local HTTP server with the full web UI embedded in a single binary:

```bash
# Start server watching SQL directories
flowscope --serve --watch ./sql

# With database schema and custom port
flowscope --serve --watch ./models -d postgres --metadata-url postgres://user@localhost/db --port 8080

# Open browser automatically
flowscope --serve --watch ./sql --open
```

The CLI listens on `127.0.0.1` and refreshes `.sql` files when the UI polls the server. With `--metadata-url` it reads the catalog at startup.

See [CLI documentation](cli/README.md) for all options.

## Key Features

- Local SQL lineage analysis by default, with explicit provider requests only when Librarian is configured and used
- [38 SQL dialects](docs/dialect-coverage.md) for analysis, linting and editor completions
- dbt and Jinja templating support with built-in macro stubs (`ref()`, `source()`, `var()`)
- Table and column lineage with schema-aware wildcard expansion
- SQL linting with 81 rules across 12 families
- Auto-fix engine with safe and unsafe fix modes
- Structured diagnostics with spans for precise highlighting
- Completion API for SQL authoring workflows
- TypeScript API and shared React visualization components for the web app
- Librarian AI chat panel for natural-language Q&A over SQL lineage and uploaded PDF documentation (OpenAI, Anthropic, or custom endpoints)

## Components

- `app/` — the hosted web application at [flowscope.pondpilot.io](https://flowscope.pondpilot.io)
- [`blood/`](blood/README.md) — analysis, completion, lint, fixes and export, with C and WebAssembly interfaces
- [`cli/`](cli/README.md) — standalone command, live database metadata and embedded web UI
- `packages/` — published TypeScript API and private React visualization workspace

## TypeScript API

Install the core package:

```bash
npm install @pondpilot/flowscope-core
```

Analyze a query:

```typescript
import { analyzeSql, initWasm, nodesInStatement } from '@pondpilot/flowscope-core';

await initWasm();

const result = await analyzeSql({
  sql: 'SELECT * FROM analytics.orders',
  dialect: 'postgres',
});

console.log('All graph nodes:', result.nodes);

const statement = result.statements[0];
console.log(
  'First statement nodes:',
  nodesInStatement(result, statement.statementIndex)
);
```

## Completion API

Use the completion API to provide SQL authoring hints at a cursor position. See [docs/guides/schema-metadata.md](docs/guides/schema-metadata.md) for schema setup details.

```typescript
import {
  charOffsetToByteOffset,
  completionItems,
  initWasm,
} from '@pondpilot/flowscope-core';

await initWasm();

const sql = 'SELECT * FROM analytics.';
const cursorOffset = charOffsetToByteOffset(sql, sql.length);

const result = await completionItems({
  sql,
  dialect: 'postgres',
  cursorOffset,
  schema: {
    defaultSchema: 'analytics',
    tables: [{ name: 'orders', columns: [{ name: 'order_id' }, { name: 'total' }] }],
  },
});

console.log(result.items.slice(0, 5));
```

## Visualization

The web app provides interactive lineage graphs. The React
components live in the repository's private `packages/react` workspace and are not published
to npm. See [docs/guides/quickstart.md](docs/guides/quickstart.md) for a core API walkthrough.

## Documentation

- [docs/README.md](docs/README.md) — documentation map and reference index
- [docs/librarian.md](docs/librarian.md) — Librarian AI chat panel user guide
- [docs/guides/quickstart.md](docs/guides/quickstart.md) — TypeScript quickstart guide
- [docs/guides/schema-metadata.md](docs/guides/schema-metadata.md) — schema metadata setup
- [docs/dialect-coverage.md](docs/dialect-coverage.md) — dialect and statement coverage
- [cli/README.md](cli/README.md) — CLI usage and examples
- [docs/linter-architecture.md](docs/linter-architecture.md) — linter engine design and rule families
- [docs/workspace-structure.md](docs/workspace-structure.md) — monorepo layout and build entry points

## Development

After [setup](CONTRIBUTING.md#setup), run `just dev` for the web app, `just build` for the complete distribution or `just ci` for the local checks. See the [workspace guide](docs/workspace-structure.md) and [migration notes](blood/PARITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, testing expectations, and contribution guidelines.

## License

The core engine and packages use [Apache-2.0](LICENSE). The web app, including the copy bundled in the CLI, uses the [O’Saasy License](app/LICENSE).

---

Part of the [PondPilot](https://github.com/pondpilot/pondpilot) project.
