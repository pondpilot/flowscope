# Core engine behavior

The [Blood engine](../blood/README.md) consumes SQL or a list of named files,
a dialect, optional schema metadata and analysis options. The same pipeline
serves native and WebAssembly callers.

1. Check source sizes and prepare the schema registry.
2. Render configured Jinja or dbt templates, recording source ranges.
3. Tokenize and validate statements for the selected dialect. Use recovered
   ranges for partial analysis where possible.
4. Resolve relations and projections within each scope. Record graph nodes,
   edges, issue locations and statement complexity.
5. Merge the graph across statements, retaining producer history and implied
   schema where requested. Run configured lint rules and return diagnostics.

## Supported statement types

The engine extracts lineage or updates schema state for the following forms.

- `SELECT` / `WITH` / set operations
- `INSERT INTO ... SELECT`
- `CREATE TABLE` (explicit columns)
- `CREATE TABLE AS SELECT`
- `CREATE VIEW`
- `UPDATE`
- `DELETE`
- `MERGE`
- `DROP` (used to update implied schema)

Some statements are recognized only for splitting and diagnostics. Inspect `issues` for `UNSUPPORTED_SYNTAX` and incomplete lineage.

## Schema Metadata Behavior

- Schema metadata is optional.
- When provided, the engine validates table/column references and expands `SELECT *`.
- When absent, it performs best-effort lineage and emits `APPROXIMATE_LINEAGE` warnings as needed.
- Implied schema can be captured from DDL when `allowImplied` is enabled.

## Lineage Graph Output

Analysis produces a single flat graph in `AnalyzeResult.nodes` /
`.edges`. Per-statement metadata (type, span, complexity) lives in
`AnalyzeResult.statements`; the graph itself is shared.

- **Nodes**: `table`, `view`, `cte`, `output`, `column`. Each carries a
  `statementIds: number[]` listing every statement it appears in. Tables
  and views referenced across statements collapse to one node by
  canonical identity; self-join instances within a statement remain
  distinct (their IDs encode `canonical+alias+scope`).
- **Edges**: `ownership`, `data_flow`, `derivation`, `join_dependency`,
  and `cross_statement`. Each carries `statementIds: number[]` —
  `cross_statement` edges hold `[producer, consumer]`; other kinds list
  every statement that produced an edge with the same
  `(from, to, type)` triple.
- **Metadata**: join conditions, aggregation info, filter predicates,
  approximate flags. `canonicalName` (`{catalog?, schema?, name,
  column?}`) is folded onto each node for cross-statement matching.

## Issues & Summary

- Issues include severity, code, message, span, and statement index.
- `Summary` includes counts (statements, tables, columns, joins), a complexity score, and per-severity issue counts.

## Analysis Input Limits

- Limits use UTF-8 byte lengths, not Unicode character counts.
- Inline SQL and each file are separate sources, each limited to 10 MiB (10,485,760 bytes).
- Inline SQL and all file contents together are limited to 100 MiB (104,857,600 bytes).
- Values exactly at either limit are accepted. The aggregate includes every source even when both inline SQL and files are supplied.
- Size validation runs before schema initialization, templating, statement splitting, tokenization, and parsing. An oversized request returns an error issue with code `INVALID_REQUEST`; named sources also populate the issue's `sourceName`.

## Compatibility

Graph IDs can depend on the target word size. Compare native with native and
WebAssembly with WebAssembly. See [the comparison results](../blood/PARITY.md)
for other limits and [the performance guide](../blood/benchmark/README.md)
for reproducible workloads.
