# Dialect Coverage

The [lexer](../blood/lexer/) and [validator](../blood/validation/) implement dialect-specific syntax. Statement recognition is broader than lineage extraction.

## Supported Dialects (API)

These are the dialects exposed by the TypeScript API (`packages/core/src/types.ts`):

- `generic`
- `ansi`
- `bigquery`
- `clickhouse`
- `databricks`
- `duckdb`
- `hive`
- `mssql`
- `mysql`
- `oracle`
- `postgres`
- `redshift`
- `snowflake`
- `sqlite`

## Statement Coverage

The analyzer provides lineage for these statement types when parsing succeeds:

- `SELECT` / `WITH` / set operations
- `INSERT INTO ... SELECT`
- `CREATE TABLE` / `CREATE TABLE AS SELECT`
- `CREATE VIEW`
- `UPDATE`
- `DELETE`
- `MERGE`
- `DROP` (schema tracking)

Unsupported constructs emit `UNSUPPORTED_SYNTAX` issues and return partial lineage when possible.

## Dialect Semantics

See the [semantic rules](dialect_compliance_spec.md), [reference data](comprehensive_dialect_rules.md)
and [dialect gaps](dialect-gaps.md). The [shared fixtures](../tests/fixtures/)
cover a subset of dialects. The test suite also generates workloads for every public dialect.
