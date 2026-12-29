# Native dialect grammar verification

This report records direct checks against vendor engines and official grammar
references. SQLGlot and SQLFluff acceptance is not treated as evidence of
database compatibility.

The full probe log and rerun inputs are kept in the task artifact directory
`/mnt/bulk/tasks/flowscope-dialect-inventory/`.

## Result

The initial reference-only pass found no confirmed native grammar omission. The
focused SQL Server and Snowflake matrix below then identified one SQL Server
omission and one Snowflake strict over-acceptance. Both are covered by stacked
parser changes. A later live-engine pass found one Spark strict over-acceptance
and corrected it in the follow-up parser change below. Other strict rejections
were either rejected by the live engine or were SQLFluff fixtures
using a client extension, invalid clause order, invalid semantics, or a
version-specific form. Valid reference controls parsed successfully.

## Live engines

The probes used PostgreSQL 18.7, MySQL 8.0.46, MariaDB 11.4.14, SQLite 3.54.0
and DuckDB 2.0.1. DDL ran in isolated schemas or databases. PostgreSQL DDL was
rolled back after each probe. SQLite and DuckDB probes used in-memory
databases.

| Dialect | Cases | FlowScope parsed | Native accepted | Native rejected |
| --- | ---: | ---: | ---: | ---: |
| PostgreSQL | 9 | 4 | 3 | 6 |
| MySQL | 5 | 1 | 1 | 4 |
| MariaDB | 5 | 3 | 2 | 3 |
| SQLite | 3 | 1 | 1 | 2 |
| DuckDB | 4 | 4 | 4 | 0 |

The rejected statements included MySQL `ALGORITHM NOCOPY`, invalid MySQL
`CHARSET DEFAULT` combinations, malformed trigger bodies, unsupported MariaDB
authentication spellings, SQLite non-constant defaults and the invalid
PostgreSQL `CONCURRENTLY FINALIZE` combination. PostgreSQL `DETACH ... FINALIZE`
parsed and reached the expected catalog-state error because no concurrent
detach was pending.

## Reference-only engines

No compatible local server was available for these dialects. Each link was
fetched during the run and returned HTTP 200. Valid controls parsed in
FlowScope. Invalid candidates remained rejected.

| Dialect | Valid control | Invalid candidate | Reference |
| --- | --- | --- | --- |
| SQL Server | `SELECT TOP (10) * FROM dbo.t WITH (NOLOCK)` | `DROP VIEW some_view RESTRICT` | [table hints](https://learn.microsoft.com/en-us/sql/t-sql/queries/hints-transact-sql-table), [DROP VIEW](https://learn.microsoft.com/en-us/sql/t-sql/statements/drop-view-transact-sql) |
| BigQuery | `CREATE EXTERNAL TABLE t WITH PARTITION COLUMNS (dt DATE) OPTIONS(format='CSV')` | `OPTIONS(...) WITH PARTITION COLUMNS (...)` | [DDL](https://cloud.google.com/bigquery/docs/reference/standard-sql/data-definition-language), [lexical rules](https://cloud.google.com/bigquery/docs/reference/standard-sql/lexical) |
| Snowflake | `ALTER ROW ACCESS POLICY p SET BODY -> false` | `EXISTS(some_val)` policy body | [ALTER ROW ACCESS POLICY](https://docs.snowflake.com/en/sql-reference/sql/alter-row-access-policy), [semi-structured data](https://docs.snowflake.com/en/user-guide/querying-semistructured) |
| Spark SQL | `ALTER TABLE t ALTER COLUMN c COMMENT 'x'` | quoted multi-unit interval and an unconditional non-final `WHEN MATCHED` branch, plus combined `TYPE ... COMMENT` | [ALTER TABLE](https://spark.apache.org/docs/latest/sql-ref-syntax-ddl-alter-table.html), [interval literals](https://spark.apache.org/docs/latest/sql-ref-literals.html), [MERGE](https://spark.apache.org/docs/latest/sql-ref-syntax-dml-merge-into.html) |
| Databricks | `MERGE INTO t USING s ON t.id=s.id WHEN MATCHED THEN UPDATE SET id=s.id` | incomplete `DECLARE OR REPLACE VARIABLE var` | [MERGE](https://docs.databricks.com/aws/en/sql/language-manual/delta-merge-into), [SQL language manual](https://docs.databricks.com/aws/en/sql/language-manual/) |
| ClickHouse | `ALTER TABLE x MODIFY COLUMN c String AFTER c1` | `MODIFY COLUMN c TYPE String` | [ALTER COLUMN](https://clickhouse.com/docs/sql-reference/statements/alter/column) |
| Oracle | `SELECT CASE WHEN x = 5 THEN 1 ELSE 0 END AS result FROM abc` | `END CASE` in a SQL CASE expression | [CASE expressions](https://docs.oracle.com/en/database/oracle/oracle-database/23/sqlrf/CASE-Expressions.html) |
| Trino | `SELECT * FROM UNNEST(ARRAY[1,2]) AS t(x)` | — | [UNNEST](https://trino.io/docs/current/sql/select.html#unnest) |
| Redshift | `UNLOAD ('SELECT 1') TO 's3://bucket/path/'` | — | [UNLOAD](https://docs.aws.amazon.com/redshift/latest/dg/r_UNLOAD.html) |
| Teradata | `SEL * FROM t QUALIFY ROW_NUMBER() OVER (...) = 1` | — | [QUALIFY](https://docs.teradata.com/r/Enterprise_IntelliFlex_Lake_VMware/SQL-Data-Manipulation-Language/SELECT-Statements/QUALIFY-Clause) |
| Exasol | `IMPORT INTO t FROM CSV AT 'bucket' FILE 'x.csv'` | — | [IMPORT](https://docs.exasol.com/db/latest/sql/import.htm) |

## Interpretation

### SQL Server and Snowflake focused matrix

The follow-up matrix uses vendor grammar references as the authority for
parser changes. SQLFluff and SQLGlot inputs are useful discovery material, but
their acceptance does not override the native grammar.

The baseline parity replay gives SQL Server `1,346 / 1,426` accepted inputs
and Snowflake `4,049 / 4,078`. Those totals are discovery signals rather than
native compatibility scores. The focused controls below separate confirmed
grammar behavior from fixture-only differences.

| Dialect | Native form | FlowScope before | Action | Reference |
| --- | --- | --- | --- | --- |
| SQL Server | `ALTER TABLE t ALTER COLUMN c ADD MASKED` | rejected | accept the default masking function | [ALTER TABLE](https://learn.microsoft.com/en-us/sql/t-sql/statements/alter-table-transact-sql) |
| SQL Server | `ALTER TABLE t ALTER COLUMN c ADD MASKED WITH (FUNCTION = N'email()')` | parsed | keep | [Dynamic data masking](https://learn.microsoft.com/en-us/sql/relational-databases/security/dynamic-data-masking) |
| Snowflake | `INNER DIRECTED JOIN ...` with `ON` or `USING` | parsed | keep | [JOIN](https://docs.snowflake.com/en/sql-reference/constructs/join) |
| Snowflake | `CROSS DIRECTED JOIN ...` without `ON` or `USING` | parsed | keep | [JOIN](https://docs.snowflake.com/en/sql-reference/constructs/join) |
| Snowflake | bare `DIRECTED JOIN ...` | accepted | reject because a join type is required | [JOIN](https://docs.snowflake.com/en/sql-reference/constructs/join) |

The Snowflake reference also shows that `FIRST` and `LAST` read-order clauses
require a directed join with an `ON` or `USING` clause. The SQLGlot examples
`CROSS DIRECTED JOIN ... USING (...)` and
`NATURAL INNER DIRECTED JOIN ... USING (...)` are therefore not promoted into
the parser without native evidence.

- BigQuery requires `WITH PARTITION COLUMNS` before `OPTIONS` for the external
  table form. FlowScope accepts that documented order.
- Spark requires conditions on non-final `WHEN MATCHED` clauses. The valid
  conditioned form parses.
- Spark 4.0.1 rejects `ALTER COLUMN ... TYPE ... COMMENT` at the parser. A
  standalone `ALTER COLUMN ... COMMENT` is accepted. FlowScope now keeps the
  combined form lint-only.
- ClickHouse's native spelling is `MODIFY COLUMN c type` or `ALTER COLUMN c
  TYPE type`. The SQLFluff `MODIFY COLUMN c TYPE type` form remains lint-only.
- Oracle SQL CASE expressions end with `END`. `END CASE` belongs to procedural
  syntax and is not valid in the checked SQL form.
- Snowflake `EXISTS` is a subquery predicate. The scalar `EXISTS(some_val)`
  fixture is not native Snowflake syntax.

These checks are grammar and acceptance probes. They do not establish semantic
validity for every catalog-dependent statement or cloud feature flag.
