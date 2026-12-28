# Live native grammar checks

This follow-up records live server checks for SQL Server, Spark SQL and
ClickHouse. Snowflake has no local server implementation and no Snowflake
account credentials are configured in this environment, so it remains an
official-reference check.

## Versions and evidence

| Engine | Version | Evidence |
| --- | --- | --- |
| SQL Server | 2022 Linux Developer image | `sqlcmd` executed statements against the container |
| Spark SQL | 4.0.1 | `spark-sql` executed statements with the in-memory catalog |
| ClickHouse | 25.8.33.6 | `clickhouse-client` executed statements against the container |
| Snowflake | unavailable locally | [official ALTER ROW ACCESS POLICY reference](https://docs.snowflake.com/en/sql-reference/sql/alter-row-access-policy) |

## Results

### SQL Server

- `SELECT TOP (10) * FROM dbo.fs_t WITH (NOLOCK)` parsed and executed.
- `ALTER TABLE dbo.fs_t ALTER COLUMN name ADD MASKED WITH (FUNCTION =
  'default()')` parsed and executed.
- `DROP VIEW dbo.fs_v RESTRICT` failed with SQL Server syntax error 156.
- `ALTER DATABASE SCOPED CONFIGURATION SET MAXDOP = PRIMARY` parsed far enough
  to return the expected replica-state error. The syntax itself was accepted.

### ClickHouse

- `ALTER TABLE fsprobe.t MODIFY COLUMN c String AFTER c1` parsed and executed.
- `ALTER TABLE fsprobe.t MODIFY COLUMN c TYPE String AFTER c1` failed with
  `SYNTAX_ERROR`. The `TYPE` form remains lint-only.
- `ALTER TABLE fsprobe.t COMMENT 42` failed with `SYNTAX_ERROR`.

### Spark SQL

- `SELECT INTERVAL '1-2' YEAR TO MONTH` parsed and executed.
- `SELECT INTERVAL '1 YEAR 2 DAYS 3 HOURS'` failed with Spark's semantic
  validation error because year-month and day-time fields cannot be mixed.
- A conditioned non-final `WHEN MATCHED` MERGE clause parsed to a logical
  `MergeIntoTable` plan and then reached normal unresolved-table analysis.
- An unconditional non-final `WHEN MATCHED` clause failed with Spark SQLSTATE
  `42613`, which requires a condition on every non-final matched clause.
- `ALTER TABLE fs_target ALTER COLUMN id TYPE STRING COMMENT 'id text'` failed
  with Spark `PARSE_SYNTAX_ERROR` at `COMMENT`.
- `ALTER TABLE fs_target ALTER COLUMN id COMMENT 'id text'` succeeded. FlowScope
  now rejects the combined `TYPE ... COMMENT` form in strict Spark SQL and
  keeps it available only to lint recovery.

### Snowflake

There is no supported local Snowflake server image. `snowsql`, the Snowflake
CLI and Snowflake connection variables were absent. The valid control
`ALTER ROW ACCESS POLICY p SET BODY -> false` remains accepted by FlowScope
against the official syntax reference. No live Snowflake claim is made here.

## Reproduction

The raw commands and outputs are in
`/mnt/bulk/tasks/flowscope-native-live/live_grammar_probe.py` and
`live_grammar_results.json`. The probe uses isolated container objects and
does not connect to production services.
