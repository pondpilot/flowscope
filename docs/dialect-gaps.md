# Dialect gaps

Only the [public dialects](dialect-coverage.md) are accepted as request
values. For a related SQL dialect, start with the closest supported syntax
and verify the graph against your schema.

| Source | Suggested starting point |
| --- | --- |
| Spark SQL or Impala | `databricks` or `hive` |
| MariaDB | `mysql` |
| Greenplum or Materialize | `postgres` |
| Athena, Trino, Vertica, DB2, Teradata, Exasol, StarRocks, Doris or Flink | `generic` |

These suggestions do not imply full syntax or semantic compatibility.
Features such as procedural SQL, vendor-specific DDL, qualified wildcards and
table functions may yield partial results. Inspect diagnostics even when a
request succeeds. The dialect of the SQL is independent of the client used
for [live metadata](../cli/README.md#live-database-schema-introspection).

For a coverage request, include a minimal SQL example, intended dialect,
expected lineage and any relevant DDL. For a new dialect, update the public
schema, CLI, engine and UI selection together. Add lexer, validation and
analysis tests and a shared [fixture](../tests/fixtures/).
