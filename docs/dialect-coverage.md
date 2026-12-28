# Dialect Coverage

The [lexer](../blood/lexer/) and [validator](../blood/validation/) implement dialect-specific syntax. Statement recognition is broader than lineage extraction.

## Supported Dialects (API)

Choose the dialect of the input SQL. Use the same name for `flowscope -d`,
analysis, statement splitting and completion. The [JSON schema](api_schema.json)
and [TypeScript `VALID_DIALECTS`](../packages/core/src/types.ts) expose 38 names.

| SQL | Request values |
| --- | --- |
| General and standard SQL | `generic`, `ansi` |
| PostgreSQL and related syntax | `postgres`, `greenplum`, `materialize`, `redshift`, `risingwave` |
| MySQL and related syntax | `mysql`, `mariadb`, `singlestore`, `doris`, `starrocks` |
| SQL Server and Fabric | `mssql`, `fabric` |
| Spark SQL and Hive | `sparksql`, `databricks`, `hive`, `impala` |
| Presto and Trino | `presto`, `trino`, `athena`, `dune` |
| Embedded databases | `duckdb`, `sqlite` |
| Other database and query engines | `bigquery`, `clickhouse`, `db2`, `dremio`, `drill`, `druid`, `exasol`, `flink`, `oracle`, `snowflake`, `solr`, `soql`, `teradata`, `vertica` |

Use `mssql` for SQLFluff or SQLGlot `tsql`, and `sparksql` for SQLGlot
`spark` or `spark2`. The Spark profile covers both versions and does not
enforce a specific server version. Related dialects share parts of the
grammar. Each request retains its dialect for quoting, statement boundaries,
functions and lint rules. For example, SQL Server uses a standalone
`GO` to end a batch. A PostgreSQL `COPY ... FROM STDIN` command can
contain data lines that look like SQL.

The profiles keep vendor-specific clause ordering where it affects parsing.
MariaDB accepts native database `READ ONLY` and `DEFAULT ENCRYPTION` options,
named inline `CHECK` constraints, explicit column visibility and `DROP INDEX`
algorithm or lock clauses. SQL Server accepts the `PRIMARY` filegroup and
named constraints in table variables. Spark SQL accepts `COMMENT` and
`PARTITIONED BY` before a `USING` provider while keeping terminal table options
in their native order.

### PostgreSQL query sources

PostgreSQL accepts data-changing statements in a `WITH` item or a
`COPY (… RETURNING …) TO` command. Use a CTE to read the changed rows,
as in `WITH moved AS (DELETE FROM src RETURNING id) SELECT id FROM moved`.
A set operand, view definition, `CREATE TABLE AS` or `INSERT` source
requires a query. FlowScope also traces a parenthesized data change in
`FROM` for lineage. PostgreSQL requires a CTE for that pattern.

### PostgreSQL and DuckDB predicates

In PostgreSQL, use parentheses when applying another pattern or range
test to the result of `LIKE`, `ILIKE`, `SIMILAR TO` or `BETWEEN`.
For example, `(name LIKE pattern) IN (TRUE)` is valid, while
`name LIKE pattern IN (TRUE)` is a syntax error. A quantified pattern such as
`name LIKE ANY(patterns)` cannot take an `ESCAPE` clause. With an ordinary
pattern, lineage includes columns used in the escape expression.

In DuckDB, group the whole membership test before applying an operator
to its result. For example, `(id IN (1, 2))::INT OPERATOR(+) 1` converts
the Boolean result to an integer before adding one.

### SQL Server and Fabric

Both profiles recognize T-SQL batches, cursors, permissions, graph queries
and data changes with `OUTPUT`. The parser distinguishes maintenance commands
such as `UPDATE STATISTICS dbo.orders` from an update to a table named
`statistics`. SQL Server also accepts availability group definitions and
replica options. Recognizing an administrative statement does not imply
that the target service supports executing it.

Use a line of its own for a `GO` batch separator. Standalone linting can
recover inline separators in an otherwise complete script. It preserves
`GO` used as a column name or alias.

### BigQuery literal chunks

Analysis checks [GoogleSQL escape sequences](https://cloud.google.com/bigquery/docs/reference/standard-sql/lexical#escape_sequences)
in each chunk of a string or byte literal. For example, `r'\q' '\x41'`
is valid. The raw prefix applies only to the first chunk. A hex escape
cannot span two chunks, and a byte string cannot use a Unicode escape.
Standalone lint can still inspect an otherwise complete statement with
an invalid escape.

### Redshift operators and binds

Redshift's [absolute value operator](https://docs.aws.amazon.com/redshift/latest/dg/r_OPERATOR_SYMBOLS.html)
can precede an expression such as `@ -5.0`, `@t.balance` or `@ balance`.
FlowScope still treats an adjacent, unqualified `@name` in operand position
as a named placeholder. To refer to the column, use a space, qualify the
name or write `ABS(name)`. For a [Data API parameter](https://docs.aws.amazon.com/redshift/latest/mgmt/data-api.html),
use `:name`. In PostgreSQL and DuckDB, `@name` reads the column.

### Snowflake interval types

Use a year-to-month or day-to-second qualifier for a
[Snowflake interval type](https://docs.snowflake.com/en/sql-reference/data-types-datetime).
For example, `(finish - start_time)::INTERVAL DAY(2) TO SECOND(0)`
specifies two digits for days and no fractional seconds. Leading precision
ranges from 1 to 9 and fractional precision from 0 to 9. A quoted interval
constant such as `INTERVAL '1 hour, 2 minutes'` can still carry its own units.
For a session variable, use `DATEADD(day, $days, order_date)`. Analysis
requires a quoted constant after `INTERVAL`. Standalone lint can also
inspect `INTERVAL $days` and `INTERVAL 2 DAYS`.

### DuckDB column names, literals and parameters

In `CREATE TABLE dst AS SELECT id FROM src`, DuckDB derives the name and
type from the query. To rename the column, use
`CREATE TABLE dst (order_id) AS SELECT id FROM src`. A destination list
on a query contains names only. A standalone table definition needs a
column definition, so `CREATE TABLE dst ()` is a syntax error.

Relation aliases can rename the first few columns by position. For
example, if `orders` has columns `id` and `total`, then
`SELECT o.* FROM orders AS o(order_id)` exposes `order_id` and `total`.
Lineage still traces `order_id` to `orders.id`. PostgreSQL also supports
partial lists. Other dialects can require one name for each column.

DuckDB can return two columns named `id` at the top level. When a CTE or
derived table exposes those columns to another query, the second becomes
`id_1`. For example, in
`SELECT d.id_1 FROM (SELECT a.id, b.id FROM a CROSS JOIN b) d`,
the result comes from `b.id`. FlowScope applies names by position and
skips suffixes already in use. Each reference to a CTE has its own names.

In a DuckDB projection, `SELECT 0x41` means `SELECT 0 AS x41`.
Use `SELECT '0x41'::INTEGER` to obtain 65. The SQLFluff lint profile
can read the same unquoted spelling as one numeric token.

DuckDB allows whitespace and comments inside a parameter. For example,
`$ /* region */ "sales area"` names one parameter, `? 2` and `$ 2` refer
to parameter 2, and `# 3` refers to the third column. Those names do not
become columns or aliases in the editor. Edits keep the original comments.

Operator spacing can affect parsing. In `x!=-1`, DuckDB reads `!=-` as
one operator. In `x<=-1`, it reads `<=` followed by unary minus.
Standalone lint can also read SQLFluff's separate operators. A layout
fix preserves the operator boundaries seen by DuckDB.

### Inherited windows

Window names follow the dialect's identifier rules. For example,
PostgreSQL, BigQuery, DuckDB, Trino and ClickHouse can reuse the
partition from a window called `id`.

```sql
SELECT SUM(amount) OVER (id ORDER BY paid_at)
FROM payments
WINDOW id AS (PARTITION BY account_id)
```

In Trino and ClickHouse, `range` can itself be the window name in
`OVER (range ORDER BY paid_at)`. In `OVER (ORDER BY paid_at RANGE
CURRENT ROW)`, it starts the frame. BigQuery requires quoting the
name and accepts `ROWS` and `RANGE` as frame units.

### Flink windowing table functions

`TUMBLE`, `HOP`, `CUMULATE` and `SESSION` expose their input columns followed
by `window_start`, `window_end` and `window_time`. FlowScope recognizes both
a direct call and the `TABLE(...)` wrapper. For example, with a catalog
entry for `events`, completing `w.` offers the event fields and all three
window fields.

```sql
SELECT w.region, w.window_start, COUNT(*)
FROM TABLE(TUMBLE(TABLE events, DESCRIPTOR(event_time), INTERVAL '5' MINUTE)) AS w
GROUP BY w.region, w.window_start
```

Column lineage connects the three fields to `events.event_time`. Inside
`DESCRIPTOR(...)`, the editor offers columns from the explicit `TABLE`
argument, which can also be a CTE or a subquery. If multiple windows
expose the same field, qualify it with the window's alias.

### Oracle database links

Analysis, table extraction and completion keep the database link with the
object name. In `SELECT s.k FROM sales@origin.site s`, the column comes
from `sales@origin.site`. This keeps remote and local tables distinct.
Whitespace and comments around `@` leave that identity intact. An `@`
inside a quoted name such as `"sales@home"` is part of the identifier.
Layout fixes keep Oracle attributes such as `employees%ROWTYPE` and
`c%FOUND` together, including near a line break.

### SQL/XML constructors

In PostgreSQL and Oracle, `XMLELEMENT(NAME item, XMLATTRIBUTES(t.id AS id), t.body)`
reads `t.id` and `t.body`. The element name and attribute label do not
create extra column dependencies. In Oracle, `XMLELEMENT(EVALNAME t.tag, t.body)`
also reads `t.tag`, since its value determines the element name.

The editor suggests `XMLATTRIBUTES` immediately after the element name
and `XMLNAMESPACES` at the start of an `XMLTABLE` argument list. Inside
`XMLPARSE` and `XMLSERIALIZE` it offers `DOCUMENT` and `CONTENT`. Oracle
supports `WELLFORMED` during parsing, while PostgreSQL accepts
`PRESERVE WHITESPACE` and `STRIP WHITESPACE`.

### MySQL and MariaDB executable comments

FlowScope parses SQL inside `/*! ... */` and, for MariaDB, `/*M! ... */`.
It evaluates the version guard without a database connection, using MySQL
8.0.46 or MariaDB 11.4.14. These versions apply only to comment guards.
MariaDB skips MySQL guards from `50700` through `99999`, including
`/*!80000 ... */`. The MariaDB-specific marker bypasses that exclusion.

For example, `SELECT * /*!80000 FROM orders */ /*M!100100 FROM archive */`
reads `orders` in MySQL and `archive` in MariaDB. Diagnostics and completion
edits use offsets in the original SQL, including the comment delimiters.
Check the guards if the target server runs a different version.

## Editor completion

The editor uses the dialect and the SQL around the cursor to distinguish
names, types and values. For example, after `ALTER TABLE orders RENAME COLUMN`
it offers the table's columns. Inside a `CHECK` expression it can also
offer scalar functions. A column default has no current row, so the editor
omits suggestions for other columns of the table.

Function suggestions preserve an existing argument list. In a SQL Server
assignment such as `SET @d = GETD()`, completing `GETD` replaces the name
with `GETDATE` and keeps the parentheses. The editor can also suggest
functions in Oracle flashback timestamps and Spark SQL row counts. Which
expressions are legal depends on the dialect.

Some names are available only in a particular clause. ClickHouse suggests
table and database engines after the corresponding `ENGINE` keyword and
dictionary providers inside `SOURCE` and `LAYOUT`. In BigQuery, suggestions
include chained calls, date parts such as `WEEK(MONDAY)` and `ML` functions
inside a model's `TRANSFORM` clause.

ClickHouse also narrows `CODEC` suggestions to the column's declared type.
For example, `Delta` is available for `UInt64`, and `Gorilla` for `Float64`.
After `CODEC(Delta,` the editor suggests `LZ4`, `LZ4HC` and `ZSTD`.
In a `TTL … RECOMPRESS CODEC` clause or when the column type is unknown,
the list is limited to general compression options.

Hive suggestions include array operations such as `ARRAY_INTERSECT`,
variant accessors such as `TRY_VARIANT_GET` and aggregates such as
`PERCENTILE_DISC`. After `LATERAL VIEW`, completing `parse_url_` offers
the table function `PARSE_URL_TUPLE`. The scalar `PARSE_URL` belongs
in an expression.

In `DATEADD(mi, 1, ts)` on SQL Server, the editor offers `MINUTE` as
the first argument. It also recognizes date parts in Fabric, MySQL,
MariaDB, Redshift, Snowflake, Spark SQL and Databricks. Which units
appear depends on the function. In Spark SQL, for example, the three
arguments of `DATEDIFF(unit, start, end)` distinguish that form from
`DATEDIFF(end, start)`.

In Trino, `WITH FUNCTION` declarations are visible to later declarations
and the rest of that query. An inline function can shadow a built-in.
In PostgreSQL, `MERGE_ACTION()` is available in the `RETURNING` list
of a `MERGE`, including a `MERGE` inside a CTE.

The editor reads [routine declarations](../blood/items/script_routines.blood)
from completed statements earlier in a script. It recognizes BigQuery
functions, DuckDB macros, ClickHouse functions defined with a lambda,
MySQL and MariaDB functions, and Spark SQL, Databricks and Hive functions.
After `CREATE MACRO util.twice(x) AS x * 2;`, typing `SELECT util.tw`
suggests `twice(x)`. The edit preserves the qualifier and any existing
argument list. A table alias named `util` takes precedence in a column
expression.

DuckDB table macros, BigQuery table functions and Spark SQL or Databricks
functions with `RETURNS TABLE` appear in `FROM` and `JOIN`. A temporary
Spark function shadows a permanent one until `DROP TEMPORARY FUNCTION`.
Class and library declarations have no parameter list to display.
The editor follows `DROP`, `OR REPLACE` and `IF NOT EXISTS` in
script order. A declaration inside a stored routine or an incomplete
statement does not add a function to the script's scope.

In `MATCH_RECOGNIZE`, the editor uses the dialect and the active
`MEASURES` or `DEFINE` clause to suggest pattern functions. For example,
in `LAST(A.price)`, the columns after `A.` come from the relation being
matched. A later join cannot supply those columns. Trino also supports
row patterns in windows, with different function choices.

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
