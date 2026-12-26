# API Type Definitions

This document summarizes the public TypeScript API for `@pondpilot/flowscope-core`.

## Sources and generation

[The JSON Schema](api_schema.json) is the analysis wire contract. Edit it
alongside the [Blood models](../blood/model.blood) and implementation.
Run `just update-schema` to refresh generated artifacts, or
`just generate-ts-types` for the [TypeScript declarations](../packages/core/src/generated/api-types.ts)
alone.

[The public TypeScript layer](../packages/core/src/types.ts) adds editor,
statement splitting and export contracts, runtime constants and helpers.
`just check-schema` checks the generated declarations, TypeScript compatibility
and actual WASM requests and responses. `just test-wasm-browser` exercises the
module on the main thread and in a Chromium worker.

## Encoding

All analysis functions accept an optional `encoding` field to control how text offsets are represented:

```typescript
export type Encoding = 'utf8' | 'utf16';
```

- `'utf8'` (default): All span offsets are UTF-8 byte offsets
- `'utf16'`: All span offsets are UTF-16 code units (for JavaScript/browser compatibility)

## Requests

### AnalyzeRequest

```typescript
export interface AnalyzeRequest {
  sql: string;
  files?: FileSource[];
  dialect: Dialect;
  sourceName?: string;
  options?: AnalysisOptions;
  schema?: SchemaMetadata;
  encoding?: 'utf8' | 'utf16';
  templateConfig?: TemplateConfig;
}

export interface AnalysisOptions {
  enableColumnLineage?: boolean;
  graphDetailLevel?: 'script' | 'table' | 'column';
  hideCtes?: boolean;
}
```

### SchemaMetadata

```typescript
export interface SchemaMetadata {
  defaultCatalog?: string;
  defaultSchema?: string;
  searchPath?: SchemaNamespaceHint[];
  caseSensitivity?: 'dialect' | 'lower' | 'upper' | 'exact';
  tables?: SchemaTable[];
  allowImplied?: boolean;
}

export interface SchemaTable {
  catalog?: string;
  schema?: string;
  name: string;
  columns?: ColumnSchema[];
}

export interface ColumnSchema {
  name: string;
  dataType?: string;
  isPrimaryKey?: boolean;
  foreignKey?: ForeignKeyRef;
}
```

## Responses

### AnalyzeResult

The lineage graph is flat: a single top-level `nodes` / `edges` pair spans
every statement. Each `Node` / `Edge` carries `statementIds` listing every
statement it participates in. Per-statement metadata (type, span,
complexity) lives in `statements: StatementMeta[]`.

```typescript
export interface AnalyzeResult {
  statements: StatementMeta[];
  nodes: Node[];
  edges: Edge[];
  issues: Issue[];
  summary: Summary;
  resolvedSchema?: ResolvedSchemaMetadata;
}
```

### StatementMeta

```typescript
export interface StatementMeta {
  statementIndex: number;
  statementType: string;
  sourceName?: string;
  span?: Span;
  joinCount: number;
  complexityScore: number;
  resolvedSql?: string;
}
```

`StatementMeta` contains metadata only. Use the public helpers to project the
top-level graph down to a statement without reimplementing the `statementIds`
filter:

```typescript
import { edgesInStatement, nodesInStatement } from '@pondpilot/flowscope-core';

for (const statement of result.statements) {
  const nodes = nodesInStatement(result, statement.statementIndex);
  const edges = edgesInStatement(result, statement.statementIndex);
  console.log({ statement, nodes, edges });
}
```

### Node & Edge

```typescript
export type NodeType = 'table' | 'view' | 'cte' | 'output' | 'column';

export interface Node {
  id: string;
  type: NodeType;
  label: string;
  qualifiedName?: string;
  canonicalName?: CanonicalName;
  statementIds: number[];
  expression?: string;
  span?: Span;
  nameSpans?: Span[];
  bodySpan?: Span;
  metadata?: Record<string, unknown>;
  resolutionSource?: 'imported' | 'implied' | 'unknown';
  filters?: FilterPredicate[];
  aggregation?: AggregationInfo;
}

export interface CanonicalName {
  catalog?: string;
  schema?: string;
  name: string;
  column?: string;
}

export type EdgeType =
  | 'ownership'
  | 'data_flow'
  | 'derivation'
  | 'join_dependency'
  | 'cross_statement';

export interface Edge {
  id: string;
  from: string;
  to: string;
  type: EdgeType;
  statementIds: number[];
  expression?: string;
  operation?: string;
  joinType?: JoinType;
  joinCondition?: string;
  metadata?: Record<string, unknown>;
  approximate?: boolean;
}
```

`cross_statement` edges carry `statementIds: [producer, consumer]` in
that order. Other edge kinds list every statement that produced an
edge with the same `(from, to, edgeType)` triple.

### Issues & Summary

```typescript
export interface Issue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  span?: Span;
  statementIndex?: number;
}

export interface Summary {
  statementCount: number;
  tableCount: number;
  columnCount: number;
  joinCount: number;
  complexityScore: number;
  issueCount: IssueCount;
  hasErrors: boolean;
}
```

### Resolved Schema

```typescript
export interface ResolvedSchemaMetadata {
  tables: ResolvedSchemaTable[];
}

export interface ResolvedSchemaTable {
  catalog?: string;
  schema?: string;
  name: string;
  columns: ResolvedColumnSchema[];
  origin: 'imported' | 'implied';
  sourceStatementIndex?: number;
  updatedAt: string;
  temporary?: boolean;
  constraints?: TableConstraintInfo[];
}
```

## Exports

```typescript
export type MermaidView = 'all' | 'script' | 'table' | 'column' | 'hybrid';

export type ExportFormat =
  | 'json'
  | 'mermaid'
  | 'html'
  | 'sql'
  | 'csv'
  | 'xlsx'
  | 'duckdb'
  | 'png';
```

Core helpers (via `packages/core/src/index.ts`):

- `exportJson(result, { compact })`
- `exportMermaid(result, view)`
- `exportHtml(result, { projectName, exportedAt })`
- `exportCsvArchive(result)`
- `exportXlsx(result)`
- `exportFilename({ projectName, exportedAt, format, view, compact })`

## Notes

- All identifiers and enums are exported from `packages/core/src/index.ts`.
- Use `IssueCodes` for machine-readable error codes.
