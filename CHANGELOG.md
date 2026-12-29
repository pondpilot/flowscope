# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.3] - 2026-12-29

### Fixed

- Accepted SQL Server `ALTER COLUMN ... ADD MASKED` with the default masking function. (#99)
- Enforced Snowflake's requirement for an explicit join type before `DIRECTED JOIN`. (#100)
- Documented the SQL Server and Snowflake native grammar gap matrix.

## [0.10.2] - 2026-12-29

### Fixed

- Fixed DuckDB exports writing compact edge type names such as `dataflow`, which caused lineage views to omit data-flow edges.
- Fixed large issue lists in the web editor with virtualized rendering and stabilized graph fitting after layout updates.

## [0.10.0] - 2026-12-28

FlowScope now uses one Blood engine across the CLI, browser and npm package
([#77](https://github.com/pondpilot/flowscope/pull/77)). It supports 38 SQL
dialects and 81 lint rules ([#78](https://github.com/pondpilot/flowscope/pull/78)).
If you installed the CLI with Cargo, switch to a [prebuilt archive](cli/README.md#prebuilt-binaries).

### Added

- Added [repeatable PostgreSQL benchmarks](blood/benchmark/sql/README.md) for FlowScope, SQLGlot and SQLFluff with a saved report, README chart and comparisons between runs.
- Added [`--batch-directory-sync`](cli/README.md#lint-and-auto-fix) to sync each affected directory once per fix batch. Per-file directory sync remains the default.
- Added 24 [SQL dialects](docs/dialect-coverage.md) across the CLI, web editor and analysis API, including Trino, Spark SQL, DB2, MariaDB and Fabric.
- Added nine [lint rules](docs/linter-architecture.md), including BigQuery, Oracle, PostgreSQL and SQL Server checks. Select rules with `--rules` or `enabledRules`, including SQLFluff groups, aliases and globs.
- Added [optional comparisons](docs/dialect-parity.md) for SQLGlot parsing and completions, SQLFluff diagnostics and repeated file fixes.
- Added [Cloudflare Pages previews](docs/publishing.md#pull-request-previews) for same-repository pull requests targeting `master`.
- Added a [C interface](blood/README.md) for embedding FlowScope and [benchmarks](blood/benchmark/README.md) against the frozen Rust reference.
- Added [Marketplace XL](blood/benchmark/README.md#marketplace-xl), an optional 98-file benchmark for lineage and linting.

### Changed

- Tightened dialect-native parsing for MariaDB database options, inline checks,
  visible columns, index tails and `ALTER CHECK`, SQL Server filegroups and
  table-variable constraints, and Spark `COMMENT`/`PARTITIONED BY` placement.
- Reduced single-file lint startup and reused compatible final diagnostics when reporting fixes. Multi-file fixes now prepare independent files concurrently and replace them in input order.
- Indexed declared columns on wide tables and reduced repeat WebAssembly calls for large projects and exports.
- Expanded dialect-aware parsing, statement splitting and completion for queries, DDL, scripts and incomplete SQL. Completions use the visible CTEs, aliases, schema columns and dialect functions at the cursor.
- Expanded function completions with dialect-specific argument order, native ClickHouse spelling and table functions such as Snowflake `GENERATOR` and Databricks `READ_FILES`. The [editor comparison](docs/dialect-parity.md#editor-completion) can replay calls in place.
- Added [function suggestions](docs/dialect-coverage.md#editor-completion) in column definitions, variable assignments, historical queries and row counts. Completing a call keeps its existing arguments.
- Added context-specific completions for row patterns, BigQuery chained calls and model transforms, and ClickHouse engines, dictionaries and compression codecs. Expanded Hive suggestions with 96 functions, including `ARRAY_INTERSECT`, `TRY_VARIANT_GET` and `PARSE_URL_TUPLE`.
- Added [SQL/XML completion and lineage](docs/dialect-coverage.md#sqlxml-constructors) for PostgreSQL and Oracle. Oracle tracks columns used in `EVALNAME` expressions and supports XML parsing, serialization and passing clauses.
- Corrected [predicate grouping](docs/dialect-coverage.md#postgresql-and-duckdb-predicates) in PostgreSQL and DuckDB. Lineage tracks PostgreSQL columns used in pattern escape expressions.
- Fixed [window inheritance](docs/dialect-coverage.md#inherited-windows) for names such as `id` and `rank`. BigQuery also checks reserved names and frame units.
- Added [Flink window column lineage and completion](docs/dialect-coverage.md#flink-windowing-table-functions), including column suggestions inside `DESCRIPTOR` and signatures for windowing and process table functions.
- Kept Oracle `%ROWTYPE` and cursor attributes together during layout fixes. ST02 now follows the active keyword capitalization policy for the boolean fallback it generates.
- Protected Materialize list casts, Hive `SET -v` and `MATCH_RECOGNIZE` quantifiers when applying [lint fixes](docs/linter-architecture.md#applying-fixes).
- Rejected data-changing statements in [PostgreSQL set operands, views and table inputs](docs/dialect-coverage.md#postgresql-query-sources) while preserving `WITH` and `COPY` support.
- Added function-specific date parts, Trino inline function names and PostgreSQL `MERGE_ACTION()` suggestions in `MERGE … RETURNING`.
- Added [completions for functions and macros](docs/dialect-coverage.md#editor-completion) defined earlier in BigQuery, DuckDB, ClickHouse, Spark SQL, Databricks, Hive, MySQL and MariaDB scripts. Suggestions respect qualifiers and table aliases.
- Recognized [DuckDB parameters split by whitespace or comments](docs/dialect-coverage.md#duckdb-column-names-literals-and-parameters) and protected native operator boundaries in layout fixes.
- Recognized Hive snapshot clauses after sampling and retained [Oracle database links](docs/dialect-coverage.md#oracle-database-links) in table names and column lineage.
- Added [Snowflake interval types and BigQuery literal checks](docs/dialect-coverage.md#bigquery-literal-chunks). BigQuery validates each string or byte literal before joining adjacent chunks.
- Applied [MySQL and MariaDB version guards](docs/dialect-coverage.md#mysql-and-mariadb-executable-comments) to executable comments and protected conditional table aliases during lint fixes.
- Updated lint configuration, `noqa` handling, template source mapping and multi-pass fixes. Use `--template raw` to preserve literal template syntax.
- Extended standalone linting to recognize SQLFluff syntax such as unparenthesized SQLite defaults, typed constants, qualified wildcards in expressions and queries inside function arguments. Analysis and table extraction still use the selected database grammar.
- Distinguished [Redshift absolute values and placeholders](docs/dialect-coverage.md#redshift-operators-and-binds) in lineage, lint and formatting.
- Protected [SQLite comparisons and table references](docs/linter-architecture.md#applying-fixes) from fixes that could change type affinity, collation or name resolution.
- Enabled case and spacing checks for SQL*Plus commands while preserving prompt text, signed exit codes and script arguments. Fixes also preserve case-sensitive ClickHouse database engine names and SQL Server batch boundaries.
- Standalone lint and fix passes skip lineage expansion for faster checks on queries with repeated CTE references. Use analysis with lint enabled for schema and lineage diagnostics.
- Switched the engine, CLI, web app and npm package to Blood. Analysis, linting, completion and exports share one implementation. See the [compatibility notes](blood/PARITY.md).
- Included the local web app in the CLI by default. Watched directories refresh on each file request. Live metadata and DuckDB file exports load [optional client libraries](cli/README.md#live-database-schema-introspection).
- Made [the JSON schema](docs/api_schema.json) the source for TypeScript analysis declarations. Browser and Node consumers load the same WebAssembly module.

### Fixed

- Aligned line wrapping and indentation for BigQuery `WITH OFFSET` aliases, PostgreSQL rule actions, Snowflake options, Redshift policies, and MySQL and MariaDB loops and histogram commands.
- Switched browser initialization to asynchronous WebAssembly compilation so the expanded engine loads on the main thread. Deeply nested queries now have room to return a recursion diagnostic.
- Protected embedded data, comments and template ranges during lint fixes and prevented conflicting edits from oscillating between runs.
- Fixed combined lint rules that could insert a reference to a removed table alias when qualifying columns or expanding `JOIN ... USING`.
- Preserved [DuckDB column aliases](docs/dialect-coverage.md#duckdb-column-names-literals-and-parameters) by position, resolved duplicate column names in CTEs and derived tables, and distinguished numeric projection aliases such as `0x41` from hexadecimal strings.
- Prevented alias edits inside digit-leading identifiers and guarded SQLite join rewrites when the comparison can depend on a visible collation.
- Preserved surrounding SQL when flattening an inline nested `CASE` and protected comments and templates from overlapping fixes.

### Removed

- Removed the Rust workspace, Cargo builds and crates.io publishing from the project. Earlier releases remain available.
- Retired the VS Code extension and its webview. The web app and CLI remain available for SQL analysis.

## [0.9.2] - 2026-09-24

### Added

- Added prebuilt CLI release archives for five Linux, macOS, and Windows targets, with SHA-256 checksums and build provenance ([#65](https://github.com/pondpilot/flowscope/issues/65)).

## [0.9.1] - 2026-09-24

### Fixed

- Treated trailing and overlapping SQL Server `GO` separators as batch boundaries across core analysis, best-effort parsing, the CLI, and the WASM package ([#69](https://github.com/pondpilot/flowscope/pull/69)).
- Kept `@pondpilot/flowscope-react` private and removed it from the npm publishing flow.

### Fixed

#### Core Engine (flowscope-core)

- **MSSQL `GO` batch separators** - treat standalone SQL Server batch separators as statement boundaries during analysis and statement splitting, including trailing separators and CRLF input.

## [0.9.0] - 2026-08-12

### Added

#### TypeScript API

- **Schema-generated TypeScript API contracts** ([#57](https://github.com/pondpilot/flowscope/pull/57)) — generated public request and response types from the Rust API schema, added drift checks across every schema definition and dialect, and added a browser test against the real built WASM module

### Improved

#### Web App (app/)

- **Smaller production bundles** ([#59](https://github.com/pondpilot/flowscope/pull/59)) — removed the duplicate browser WASM payload, lazy-loaded optional features, and reduced the app distribution by 40% and entry JavaScript by 60%, with enforced bundle budgets
- **Faster project editing** ([#64](https://github.com/pondpilot/flowscope/pull/64)) — debounced persistence, synchronized only changed worker files, preserved stable backend file references, and prevented stale async results from replacing explicit analyses

### Fixed

#### Core Engine (flowscope-core)

- **Bounded analysis inputs** ([#63](https://github.com/pondpilot/flowscope/pull/63)) — enforced UTF-8 byte limits before templating and parsing for inline and multi-file requests, with a 10 MiB per-source limit, a 100 MiB aggregate limit, and structured source-attributed errors

#### TypeScript API, Web App, and VS Code Extension

- **WASM initialization retries** ([#61](https://github.com/pondpilot/flowscope/pull/61)) — allowed later calls to recover from transient initialization failures and made reset and concurrent initialization race-safe
- **Stable React store subscriptions** ([#56](https://github.com/pondpilot/flowscope/pull/56)) — added selector overloads for lineage state and actions, stabilized the legacy `useLineage()` object references, and prevented prop synchronization effects from rerunning on unrelated store updates
- **Oracle dialect validation** ([#52](https://github.com/pondpilot/flowscope/pull/52)) — accepted `oracle` requests in the TypeScript runtime and synchronized Oracle across the app, VS Code settings, and supported-dialect documentation
- **Semantic analysis caching** ([#51](https://github.com/pondpilot/flowscope/pull/51)) — keyed cached results by every analysis-affecting input so stale results are not restored after SQL, dialect, schema, template, lint, or file-selection changes
- **Same-length SQL edit synchronization** ([#48](https://github.com/pondpilot/flowscope/pull/48)) — hashed file contents in worker synchronization keys so equal-length edits can no longer reuse stale SQL

#### CLI (flowscope-cli)

- **Serve-mode linting option** ([#60](https://github.com/pondpilot/flowscope/pull/60)) — honored the REST API's `enable_linting` field for enabled, disabled, and omitted requests

## [0.8.0] - 2026-08-11

### Added

#### Web App (app/) — Librarian (2026-05-04)

AI chat panel for asking questions about your data using SQL lineage and uploaded PDF documentation. Supports OpenAI, Anthropic, and custom OpenAI-compatible endpoints; multilingual embeddings (`Xenova/multilingual-e5-small`, 100+ languages); per-project state isolation (RAM-only) so chat, PDFs, and embedded chunks don't leak between projects.

Answers follow a structured **Summary / Data Lineage / Documentation** format. Schema identifiers are highlighted inline in assistant responses (case-insensitive, normalized to canonical schema casing). Clicking an assistant message reads the answer's Summary, highlights every referenced table and column in the Lineage view via the existing search pipeline (auto-enabling "show column edges" when a column is referenced), and gently pans + pulses on the source table containing the column.

Schema view gains a search control (table-name or column-name substring, Prev/Next cycling). Librarian toggle lives in the analysis toolbar next to Schema (⌘L / Ctrl+L); a help popover in the panel header describes the assistant and usage.

### Fixed

#### Core Engine (flowscope-core)
- **Snowflake dbt column identities** ([#47](https://github.com/pondpilot/flowscope/pull/47)) — normalized producer and downstream `ref()` column identities so views no longer show duplicate uppercase and lowercase columns, while preserving case-sensitive dialect behavior and producer expression metadata for consumer-first analysis
- **Nested-scope IntelliSense alias resolution** ([#46](https://github.com/pondpilot/flowscope/pull/46)) — resolved qualified aliases against the innermost `SELECT` scope, retained correlated outer aliases, handled whitespace after a qualifier dot, and kept BigQuery `SELECT * EXCEPT (...)` modifiers distinct from set operations

## [0.7.0] - 2026-04-23

### Added

#### Core Engine (flowscope-core)
- **Oracle dialect lineage** — full Oracle dialect support in the analyzer and lineage extractors, surfacing Oracle-specific pseudocolumns (`ROWID`, `ROWNUM`, `LEVEL`, `SYSDATE`, etc.) and DML write targets for `UPDATE`, `DELETE`, and `MERGE`
- **SQL `COMMENT` descriptions on nodes** — inline and trailing SQL comments on table/column definitions are surfaced as node descriptions for display in downstream UIs
- **`name_spans` and `body_span` on Node** ([#30](https://github.com/pondpilot/flowscope/issues/30)) — each node now carries the source spans of every occurrence of its name plus the span of its defining body, enabling graph↔text navigation in editors
- **Flattened `AnalyzeResult`** ([#19](https://github.com/pondpilot/flowscope/issues/19), [#33](https://github.com/pondpilot/flowscope/pull/33)) — `nodes` and `edges` are now top-level fields on `AnalyzeResult` instead of nested under `graph`, simplifying consumer code. **Breaking change** for consumers that accessed `result.graph.nodes` / `result.graph.edges`.

#### Export (flowscope-export)
- **Dali-compatible output layer** — new `--format dali` export target for Dali lineage interop, with ownership-only DML target detection, source-expression-preserving column refs, and defensive backward-traversal caps on large graphs

#### CLI (flowscope-cli)
- `--format dali` export support; requires SQL input and returns contextual export errors instead of silently emitting empty packages or panicking on JSON serialization failures

#### Web App (app/) & VS Code extension
- **SQL IntelliSense in the editor** ([#26](https://github.com/pondpilot/flowscope/issues/26)) — context-aware completions (tables, columns, keywords, functions) in `SqlView` backed by the flowscope engine, with Tab-accept behavior that beats CodeMirror's `indentWithTab` binding
- **VS Code `CompletionItemProvider`** ([#26](https://github.com/pondpilot/flowscope/issues/26)) — the VS Code extension now delivers the same flowscope-backed SQL completions inside VS Code
- **Text→graph navigation** ([#24](https://github.com/pondpilot/flowscope/issues/24)) — clicking in the SQL editor reveals the corresponding lineage node in the graph
- **Graph→text navigation** ([#31](https://github.com/pondpilot/flowscope/issues/31)) — clicking a graph node cycles through its occurrences in the SQL editor
- **Stale-graph banner + Run-button rename** ([#21](https://github.com/pondpilot/flowscope/issues/21), [#22](https://github.com/pondpilot/flowscope/issues/22)) — the graph surfaces a banner when its data has drifted from the editor, and the Run button is renamed for clarity

### Fixed

#### Core Engine (flowscope-core)
- **dbt multi-model chains now render as connected lineage** ([#32](https://github.com/pondpilot/flowscope/issues/32)) — a dbt model's bare `SELECT` is materialized as the canonical Table node for the model name instead of a per-statement Output node, so when a downstream file references it via `{{ ref(...) }}` the producer and consumer collapse into a single graph node and multi-hop `A → B → C` pipelines show end-to-end
- **Ephemeral dbt models preserved through CTE hiding** — dbt model sinks are marked with a `dbtModelSink` flag so `hide_ctes` retains ephemeral models in the global graph, and definition occurrences are tracked separately so statement-scoped views surface the producer span before any consumer refs
- **Ambiguous dbt model materialization surfaced** — duplicate model names across files now emit `SCHEMA_CONFLICT` with an unambiguous warning about definition vs. producer semantics
- **dbt CTE and output-node collisions fixed** ([#15](https://github.com/pondpilot/flowscope/issues/15)) — explicit output nodes are included in script-level dependencies and edge IDs are now collision-safe via statement-scope metadata
- **Column-lineage pruning refined** — tighter pruning rules eliminate spurious column edges without dropping legitimate lineage
- **Stale analysis cache invalidated** — the web app's analysis cache sentinel is bumped to `v5` so pre-flatten `AnalyzeResult` entries no longer rehydrate into a slot where `result.nodes` is undefined

#### Web App (app/)
- **Reveal targeting scoped to the active editor** — reveal lookups no longer cross editors in multi-file controlled setups, and reveal clears no longer trigger spurious navigation

### Changed

#### Core Engine (flowscope-core)
- Graph builders share output-node and edge helpers, reducing duplication between the script-level and statement-level paths
- Span helpers are hardened against UTF-8 panics and relation span lookup is unified

#### CLI (flowscope-cli)
- **`serve` is no longer a default feature.** `cargo install flowscope-cli` now installs the core CLI (analysis, linting, fixing, exports) without the bundled local web server. Install with `cargo install flowscope-cli --features serve` for serve mode. This matches the behavior already documented in the README.

### Tests
- Alias-shadowing coverage added for nested completion scopes

## [0.6.0] - 2026-03-22

### Added

#### Core Engine (flowscope-core)
- **Instance-aware relation tracking** for self-join support — each table occurrence is tracked as a distinct instance, enabling correct lineage through self-joins
- Instance-aware filters, wildcards, and global lineage propagation
- Orphan edge cleanup and alias limits for hardened instance tracking

#### Lineage Graph
- **Join attributes on edges** — join metadata (type, conditions) is now attached to edges rather than nodes, better reflecting the relational model
- Analysis state lifted to Workspace for cross-statement coordination

### Fixed

#### Core Engine (flowscope-core)
- Filter predicates attached to wrong table nodes
- Source-less projections missing base table lineage edges
- Join dependency edges not created for aggregate and edge-case queries
- Analyzer lineage regressions in instance-aware subquery column scoping

## [0.5.1] - 2026-03-16

### Fixed

- **Linting disabled by default in web app** — linting was hardcoded as always-on in the analysis worker, causing significant performance degradation on large projects. The "Show Lint Issues" toggle now controls both display and computation, defaulting to off.

### Changed

- Rebuilt WASM artifacts and formatted generated code

## [0.5.0] - 2026-03-16

### Added

- **Oracle dialect** support across CLI (`-d oracle`), core engine, and web app UI
- Autofix metadata types, `applyEdits` utility, and lint provenance fields

### Changed

- **Bumped sqlparser from 0.59 to 0.61** — migrates all AST pattern matches to the new tuple-variant API where `Statement`, `TableConstraint`, `ColumnOption`, and `MergeAction` variants now wrap dedicated structs
- Adapted to `ConnectBy` becoming `Vec<ConnectByKind>`, `TableAlias` gaining an `explicit` field, and `TableFactor::Derived` gaining a `sample` field

## [0.4.1] - 2026-03-03

### Improved

- Added linter documentation to README files across the monorepo (core, CLI, export crates)
- Aligned npm package versions with Cargo workspace version (was 0.3.1, now 0.4.1)
- Rebuilt WASM artifacts from current Rust source

## [0.4.0] - 2026-03-02

### Added

#### SQL Linter Engine (flowscope-core)
- **Full SQL linting engine** with 60+ rules targeting SQLFluff parity
  - **Aliasing rules** (AL001–AL009): alias expression style, column alias quoting, unused aliases, duplicate column names, alias length limits, force-enable aliasing
  - **Ambiguity rules** (AM001–AM009): DISTINCT with GROUP BY, UNION type handling, ORDER BY column ordinals, ambiguous column counts, bare JOINs, set-column mismatches, implicit cross joins, limit without ORDER BY
  - **Capitalisation rules** (CP001–CP005): keyword, identifier, function name, literal, and type-annotation casing with consistent/upper/lower modes and `ignore_words_regex` support
  - **Convention rules** (CV001–CV012): operator style, COALESCE usage, trailing commas, COUNT row-style, IS NULL comparison, statement terminators, unnecessary brackets, LEFT JOIN preference, block quotes, quoted literals, CAST shorthand, implicit join detection
  - **Jinja rules** (JJ001): template tag detection with trim-marker parity
  - **Layout rules** (LT001–LT015): trailing whitespace, indentation, operator placement, comma position, long lines, function spacing, bracket placement, CTE newlines, SELECT modifiers, set operators, end-of-file newlines, start-of-file blanks, keyword line position, blank line limits
  - **Reference rules** (RF001–RF006): keyword references, qualified wildcards, single-table qualifications, keyword aliases, identifier quoting policies
  - **Structure rules** (ST001–ST012): ELSE/THEN on new lines, simple CASE, unused CTEs, nested CASE, subquery-to-CTE, column ordering, USING joins, DISTINCT parentheses, join condition order, constant predicates, unused joins, consecutive semicolons
  - **T-SQL rules** (TQ001–TQ003): SP_ prefix, SET NOCOUNT, batch separators
- **Rule configuration system** supporting SQLFluff `.sqlfluff` config format with per-rule options (e.g., `capitalisation_policy`, `line_position`, `max_line_length`, `allow_scalar`)
- **Dialect-aware detection** adapting rule behavior for PostgreSQL, BigQuery, Snowflake, Redshift, SparkSQL, MSSQL, and others
- **Autofix metadata** on issues with `Safe`/`Unsafe` applicability markers and patch edits

#### CLI (flowscope-cli)
- `--lint` flag for SQL linting with JSON, compact, and human-readable output formats
- `--fix` flag for automatic SQL fixing with safe-only default and `--legacy-ast-fixes` for additional rewrites
- `--fix-only` mode for applying fixes without re-linting
- `--exclude-rules` for disabling specific lint rules
- `--rule-configs-json` for passing rule configuration as JSON
- `--show-fixes` to display applied fix details
- `--jobs` for parallel multi-file lint/fix processing
- `--no-respect-gitignore` for including gitignored files
- Fix engine with iterative convergence loop, overlap recovery, and incremental rule evaluation budgets
- Performance-tuned large-SQL handling with capped fix passes and targeted LT02 cleanup

#### CI
- GitHub Actions CI workflow for lint, test, and parity validation

### Improved

#### Core Engine (flowscope-core)
- Migrated all lint rules from regex to AST/tokenizer-driven detection for accuracy and performance
- Shared document token stream across rules to avoid redundant tokenization
- Token-span-based issue reporting for precise editor navigation

#### Web App (app/)
- Integrated linter into the web app: lint is now enabled by default in the analysis worker
- Updated WASM bindings to include lint API surface (`LintIssue`, `LintRequest`, `LintConfig` types)
- Lint-aware issues panel with updated filtering
- Updated mascot to purple-headed duck and added favicon, removed beta badge

## [0.3.1] - 2026-01-23

### Fixed

#### CLI (flowscope-cli)
- Enable `serve` feature by default so `cargo install flowscope-cli` includes the web UI server
- Fix rust-embed asset path for embedded web UI (was incorrectly pointing to workspace root)

## [0.3.0] - 2026-01-22

### Added

#### Core Engine (flowscope-core)
- **Jinja/dbt templating support**: MiniJinja-based preprocessing for dbt projects
  - Built-in dbt macros: `ref()`, `source()`, `config()`, `var()`, `is_incremental()`
  - RelationEmulator for dbt Relation object attribute access (`.schema`, `.identifier`)
  - `this` global variable and `execute` flag for templates
  - Custom macro passthrough stubs for graceful handling
- **COPY statement lineage**: Track source/target tables in COPY/COPY INTO (PostgreSQL, Snowflake)
- **ALTER TABLE RENAME lineage**: Track table renames as dataflow edges
- **UNLOAD statement lineage**: Track source tables from Redshift UNLOAD statements
- **Lateral column alias support**: Resolve aliases in same SELECT list (BigQuery, Snowflake, DuckDB, etc.)
- **Backward column inference**: Infer columns for SELECT * without schema from downstream usage
- Type inference for SQL expressions with comprehensive type checking
- New `TYPE_MISMATCH` warning code for detecting incompatible type comparisons and operations
- Schema-aware column type lookup - column references now resolve types from provided schema metadata
- CTE column type propagation to outer queries
- Dialect-aware type compatibility rules (e.g., Boolean/Integer comparison allowed in MySQL but not PostgreSQL)
- NULL comparison anti-pattern detection (`= NULL` warns to use `IS NULL` instead)

#### Completion API
- Smart function completions with signature metadata (params, return types, categories)
- Context-aware scoring: boost aggregates in GROUP BY, window functions in OVER clauses
- Lateral column alias extraction with proper scope isolation
- Type-aware column scoring in comparison contexts
- Dialect-aware keyword parsing using sqlparser tokenizer
- CASE expression type inference from THEN/ELSE branches

#### CLI (flowscope-cli)
- `--template jinja|dbt` flag for templated SQL preprocessing
- `--template-var KEY=VALUE` for template variable injection
- `--metadata-url` for live database schema introspection (PostgreSQL, MySQL, SQLite)
- `--metadata-schema` for schema filtering during introspection
- **Serve mode**: Run FlowScope as a local HTTP server with embedded web UI
  - `--serve` flag to start HTTP server with embedded React app
  - `--port <PORT>` to specify server port (default: 3000)
  - `--watch <DIR>` for directories to watch for SQL files (repeatable)
  - `--open` to auto-open browser on startup
  - REST API endpoints: `/api/analyze`, `/api/completion`, `/api/files`, `/api/export/:format`
  - File watcher with 100ms debounce for automatic reload on changes
  - Assets embedded at compile time via rust-embed for single-binary deployment

#### React Package (@pondpilot/flowscope-react)
- Web workers for graph/matrix/layout computations (improved UI responsiveness)
- LayoutProgressIndicator component for visual layout feedback
- Debug flags (GRAPH_DEBUG, LAYOUT_DEBUG) for performance diagnostics

#### Web App (app/)
- Template mode selector for dbt/Jinja SQL preprocessing in the toolbar
- Issue-to-editor navigation: click issues to jump to source location
- Issues tab filtering: filter by severity, error code, and file
- Stats popover: complexity dots trigger dropdown with table/column/join counts
- Clear analysis cache option in project menu
- Bundled "dbt Jaffle Shop" demo project showcasing ref/source/config/var
- Backend adapter pattern for REST/WASM detection (supports serve mode)
- Read-only mode for files loaded from CLI serve backend
- Schema display from database introspection in serve mode

### Changed

#### Core Engine (flowscope-core)
- Unified type system: `CanonicalType` replaces internal `SqlType` enum with broader coverage (Time, Binary, Json, Array)
- `OutputColumn.data_type` now populated with inferred types for SELECT expressions
- Type checking now accepts dialect parameter for dialect-specific rules

### Fixed

#### Core Engine (flowscope-core)
- dbt model cross-statement linking with proper case normalization for Snowflake
- DDL-seeded schema preservation (schemas no longer overwritten by later queries)
- UTF-8 safety in `should_show_for_cursor` when cursor offset is mid-character

### Known Limitations

#### Type Inference
- **Schema-unaware type checking**: TYPE_MISMATCH warnings only detect mismatches between literals, CASTs, and known function return types. Column type mismatches (e.g., `WHERE users.id = users.email` where `id` is INTEGER and `email` is TEXT) are not detected because expression type inference does not yet resolve column types from schema metadata.
- **No expression spans**: TYPE_MISMATCH warnings include the statement index but not precise source spans for editor integration. This is because sqlparser's expression AST nodes don't include span information by default.

## [0.2.0] - 2026-01-18

### Highlights
- First public release of the FlowScope Rust + WASM + TypeScript stack
- Multi-dialect SQL parsing with table/column lineage, schema validation, and editor-friendly spans
- Export tooling for Mermaid, JSON, HTML, CSV bundles, and XLSX across Rust and WASM
- React components + CLI for lineage visualization and data export workflows
- CTE and derived table definitions now include spans for editor navigation
- Export downloads in React normalize byte buffers for reliable Blob creation

### Changed

#### WASM Module (flowscope-wasm)
- **Breaking**: Changed error code from `REQUEST_PARSE_ERROR` to `INVALID_REQUEST` for JSON parse/validation errors in `analyze_sql_json()`. Consumers matching on the old error code should update their error handling.

### Fixed

#### Core Engine (flowscope-core)
- Fixed potential panic in `extract_qualifier` when cursor offset lands on invalid UTF-8 boundary
- Fixed early-return bug in completion logic that incorrectly suppressed completions when schema metadata lacked column info but query context (CTEs/subqueries) had valid columns
- Fixed potential integer overflow in completion item scoring by using saturating arithmetic
- Added spans for CTE and derived table definition nodes to support editor navigation

#### Exporter (flowscope-export)
- Bundle reserved keyword list inside the crate for publish-time builds

#### React Package (@pondpilot/flowscope-react)
- Fixed ZIP/XLSX downloads by normalizing export byte buffers for Blob creation

### Improved

#### Core Engine (flowscope-core)
- Added named constants for completion scoring values to improve code maintainability
- Added `Debug` derive to `QualifierResolution` for easier debugging
- Added comprehensive unit tests for string helper functions (`extract_last_identifier`, `extract_qualifier`) and qualifier resolution logic

## [0.1.0] - 2025-11-21

### Added

#### Core Engine (flowscope-core)
- SQL parsing with sqlparser-rs for multiple dialects
- Table-level lineage extraction from SELECT, JOIN, CTE, INSERT, CTAS, UNION
- Cross-statement lineage tracking via GlobalLineage
- Schema metadata support for table validation
- UNKNOWN_TABLE warning when tables not in provided schema
- Structured issue reporting with severity levels (error, warning, info)
- Graceful degradation - partial results on parse failures

#### WASM Module (flowscope-wasm)
- WebAssembly bindings for browser usage
- JSON-in/JSON-out API via `analyze_sql_json()`
- Legacy `analyze_sql()` function for backwards compatibility
- Version info via `get_version()`

#### TypeScript Package (@pondpilot/flowscope-core)
- WASM loader with `initWasm()` function
- Type-safe `analyzeSql()` function
- Complete TypeScript type definitions
- JSDoc documentation on all public types

#### Supported Dialects
- Generic SQL
- PostgreSQL
- Snowflake
- BigQuery

#### Supported Statements
- SELECT (with aliases, subqueries)
- JOIN (INNER, LEFT, RIGHT, FULL, CROSS)
- WITH / CTE (multiple, nested references)
- INSERT INTO ... SELECT
- CREATE TABLE AS SELECT
- UNION / UNION ALL / INTERSECT / EXCEPT

#### Documentation
- User guides (quickstart, schema metadata, error handling)
- Dialect coverage matrix
- API documentation (rustdoc, TypeDoc)
- Test fixtures for all dialects

#### Testing
- 45+ Rust unit tests
- 11 TypeScript type tests
- Test fixtures per dialect (generic, postgres, snowflake, bigquery)
- CI/CD with GitHub Actions

### Known Limitations
- Column-level lineage not yet implemented (planned for v0.2.0)
- Recursive CTEs generate warning, lineage may be incomplete
- UPDATE, DELETE, MERGE statements not yet supported
