# Linting and autofixes

The [registry](../blood/linter/options.blood) lists 81 rules in 12 families.
Each rule has a canonical code, SQLFluff name, input source, execution kind
and fallback policy. The registry also resolves short names such as `AL01`
to `LINT_AL_001`. The [CLI](../cli/README.md#lint-and-auto-fix) and the
[analysis API](../packages/core/README.md#lint-diagnostics) use the same rules.

| Family | Checks |
| --- | --- |
| [AL](../blood/lint_al/) | Aliasing |
| [AM](../blood/lint_am/) | Ambiguity |
| [BQ](../blood/lint_bq/) | BigQuery WITH expressions |
| [CP](../blood/lint_cp/) | Capitalization |
| [CV](../blood/lint_cv/) | Conventions |
| [JJ](../blood/lint_jj/) | Template padding |
| [LT](../blood/lint_lt/) | Layout and indentation |
| [OR](../blood/lint_or/) | Empty Oracle batches |
| [PG](../blood/lint_pg/) | PostgreSQL locks and foreign keys |
| [RF](../blood/lint_rf/) | References |
| [ST](../blood/lint_st/) | Structure |
| [TQ](../blood/lint_tq/) | T-SQL |

## Rule selection and configuration

The CLI accepts comma-separated selectors. The JSON API uses arrays.

| CLI | `options.lint` | Purpose |
| --- | --- | --- |
| `--rules 'core,LT0[1-3]'` | `enabledRules: ["core", "LT0[1-3]"]` | Include the core group and three layout rules |
| `--exclude-rules 'LT02'` | `disabledRules: ["LT02"]` | Remove a rule from that selection |
| `--rule-configs '{"LT05":{"max_line_length":100}}'` | `ruleConfigs: { LT05: { max_line_length: 100 } }` | Set rule options |

Omitting `enabledRules` includes all applicable rules. An empty array selects
none. Exclusions always win. [Selectors](../blood/linter/selectors.blood)
accept codes, dotted names, groups such as `layout` and `capitalisation`,
SQLFluff legacy aliases and glob patterns. Quote shell patterns. Both
diagnostics and fixes use the resulting selection.

Some rules require configuration even when selected. For example, set
`force_enable: true` on `PG01` to report locks in PostgreSQL migrations.
`PG02`, `RF07`, `CV13`, `TQ04` and `TQ05` also use `force_enable`. Set
`forbid_with_expressions: true` on `BQ01` for BigQuery. The engine reads
per-rule objects and supported options in the shared `core`, `indentation`,
`layout`, `rules` and `templater` sections. Supply these through the request
or CLI. FlowScope does not load SQLFluff plugins or discover project files.

An inline `-- noqa: LT01` suppresses a finding on its line. Use
`-- noqa: disable=layout` and `-- noqa: enable=layout` to control a range.
The `core` settings `disable_noqa`, `disable_noqa_except` and
`warn_unused_ignores` control directive handling. Review `NOQA_ERROR`
diagnostics for malformed directives. Unused directives produce informational
`NOQA` issues when warnings are enabled.

## Source positions and diagnostics

[Dispatch](../blood/linter/dispatch.blood) keeps the original source, rendered
template, token positions and recovered statement ranges together. Semantic
rules can use recovered tokens while lexical and document rules inspect
the appropriate original, rendered or masked source. This preserves the
spelling and location of quoted identifiers, comments and separators.

The [standalone lint path](../blood/fixes/engine.blood) first parses the
document with the selected dialect. If parsing fails, it can
[retry](../blood/validation/validation.blood) with additional syntax from
SQLFluff. This lets a rule inspect SQLite JSON paths used as table sources
or a T-SQL query with `WITH RECURSIVE`. Some SQLFluff grammars allow
incomplete statements, including a MySQL `INSERT` with no source. A
successful lint pass therefore provides no guarantee that the database
will accept the file. A failed retry returns the original diagnostic.
Analysis with lint enabled, table extraction and lineage continue to use
the database grammar.

The lint lexer keeps [digit-leading names](../blood/lexer/lint_numbers.blood)
together where the SQLFluff dialect permits them. For example, `10foo`
can be a single name in the ANSI profile. An alias fix must not insert
`AS` between the digits and the letters. The lint grammar also recognizes
[typed literals](../blood/validation/lint_literals.blood) such as
`schema.widget 'value'` in dialects that permit them. The type name is
excluded from column qualification and alias checks. In BigQuery this
includes forms such as `TIME "12:30:00"` and `INT64 @value`. A type
can contain fields or size arguments, so a comma inside `STRUCT<…>`
or `NUMERIC(10,2)` does not start another projection.

The role of a word can change with the dialect and the clause. For
example, ANSI lint accepts `INTERVAL 1` as a typed constant. DuckDB
lint allows a dynamic interval such as `INTERVAL t.duration DAY` and
requires the unit after the column. In MySQL, `SELECT INTERVAL 'label'`
instead gives the projected variable a quoted alias.

SQLFluff also recognizes a qualified wildcard such as `NEW.*` as a
whole-row value in an expression. A bare `*` still has its own syntax in
a projection or argument list. In PostgreSQL, standalone lint can read
`t.*~'pattern'` as a wildcard followed by a comparison. Explicit operator
names such as `OPERATOR(public.*~)` retain the whole operator.
The dialect also determines how to read a following name. For example,
SQLFluff can treat `t.* label` as a labelled wildcard in SQLite. Its
T-SQL grammar treats the star in the same expression as multiplication.

An expression can also contain more than one query scope. In
`SELECT f(SELECT id FROM src, 0) FROM dst`, the inner query reads `src`.
The comma before `0` separates arguments. For a T-SQL projection such
as `f(SELECT x, y FROM src)`, the inner query owns both columns.
The [argument parser](../blood/validation/functions_lint.blood) also
recognizes DuckDB queries starting with `FROM` and separates sibling
subqueries in predicates. Each subquery is read-only. A missing source,
unfinished join or trailing operator still produces a parse error.
These forms are part of the standalone lint grammar. For portable SQL,
put a scalar subquery in its own parentheses, as in
`COALESCE((SELECT MAX(id) FROM src), 0)`.

The [window parser](../blood/validation/query_windows.blood) distinguishes
inherited names from partition, ordering and frame clauses. On a lint
retry, a frame still needs complete bounds. For example, Spark SQL
can lint `OVER (id ROWS 2 PRECEDING)` even though its native grammar
does not allow extending a named window.

For DuckDB, standalone lint can inspect a syntactically valid `OVER`
clause even when the named window is missing or one window nests another.
Analysis also checks name resolution, inheritance and nesting, so it
can report an error on the same input.

For SQL*Plus input, keyword case and spacing rules understand `SET`,
`SHOW` and `WHENEVER`. Free-form prompts and script arguments retain
their original text. The [script guards](../blood/linter/scripts.blood)
also protect COPY data, notebook cells in other languages and Exasol
script bodies from SQL edits.

Standalone lint and fix passes stop after [input preparation](../blood/pipeline/input.blood).
They report parse, template and lint diagnostics without expanding the
lineage graph. This keeps repeated fixes inexpensive when several CTEs
reference the same upstream query. Use [analysis with lint](../blood/pipeline/analyze.blood)
to include schema and lineage diagnostics in the same response.

[Scheduling](../blood/linter/schedule.blood) selects rules by dialect,
selection, statement availability and fallback support. It associates
diagnostics with a file and statement, applies [noqa](../blood/linter/noqa.blood)
suppressions, annotates engine and confidence, and normalizes results.
The engine uses half-open UTF-8 byte ranges. The JSON boundary also accepts
`encoding: "utf16"` for editor offsets.

The renderer maps highlights back to the original template. Generated text
is read-only. Use `--template raw` to keep delimiters literal, or supply
Jinja or dbt variables for rendered SQL. Analysis reports undefined variables
in strict template mode. Lint recovery can inspect an incomplete template.

Each optional autofix groups edits and records `safe`, `unsafe` or
`displayOnly` applicability. AL01 and AL02 retain statement-relative edit
ranges for compatibility. Their diagnostic spans are document-relative.
See the [Unicode example](../blood/consumer.test.ts).

## Applying fixes

The CLI and `POST /api/lint-fix` use [fix_sql](../blood/fixes/engine.blood).

1. [Plan edits](../blood/fixes/plan.blood) against one version of the SQL.
   Check bounds, UTF-8 boundaries and protected template ranges. Reject a
   group as a unit if its edits conflict with each other or a prior group.
   If AL05 or AL07 removes a table alias, defer RF03 qualification and
   ST07 `USING` expansion in that statement until the next pass. Both rules
   need the names that remain visible after the edit.
2. Apply the groups in source order, reparse and lint. Accept the pass
   only if targeted findings improve without increasing errors, parse
   failures or total lint and parse findings. Check the native parse error
   count separately so a lint retry cannot hide a new syntax error. Check
   comment text and order. For Jinja and dbt inputs, check template
   comments and the comments in both masked and rendered SQL.
3. If a combined pass regresses, retry a bounded number of individual
   rules. Recompute all offsets after a successful pass. Keep the previous
   result when a change merely trades one actionable finding for another.
   This prevents two rules from undoing each other on successive invocations.
4. Stop on a repeated result or when no candidate improves the SQL. The
   engine checks a 30-second budget between attempts. `core.runaway_limit`
   defaults to ten passes and is capped at ten. Reaching the limit without
   a final stable pass returns the original SQL.

Some diagnostics have no edit in either mode. ClickHouse looks up
database engines by case, so CP01 can flag `Atomic` but leaves its
spelling intact. TQ03 can report inline `GO` separators in a recovered
SQL Server batch. It removes only verified empty batches, preserving the
line separating two statements.

In SQLite, simplifying `CASE WHEN k IS NOT NULL THEN k END` to `k` can
change a comparison because the column can supply a type affinity that
the expression lacks. ST02 keeps the expression when another part of
the query could depend on that distinction. ST05 also checks whether
moving a subquery into a CTE would hide a table of the same name.

When ST02 simplifies a boolean `CASE` expression to `COALESCE`, it applies
the active CP01 keyword policy to the generated `false` argument. The
original expression keeps its own spelling. CP04 handles literal
capitalization on subsequent passes when enabled.

In Materialize, `x::int list` casts to a list of integers. AL02 recognizes
the type suffix, including repeated `list` suffixes, when checking
implicit column aliases. In Hive, LT01 can report a spacing issue in
`SET -v` but leaves the flag intact. Hive treats `- v` as a property name.
Layout fixes also keep row-pattern quantifiers with their operands
inside `MATCH_RECOGNIZE`. Expressions in `DEFINE` still use SQL spacing.

LT02 and LT05 share statement boundaries when indenting and wrapping
long lines. In PostgreSQL `CREATE RULE`, `ON SELECT` names an event
and `DO INSTEAD SELECT` introduces a query. In BigQuery, the item
alias of `UNNEST(items) AS item` ends before `WITH OFFSET AS pos`.
Each alias has its own indentation when wrapped.

In SQLite the left column can determine which collation a comparison
uses. Reversing `b.k = a.k` can change the rows returned if one side
uses `NOCASE` and the other uses `BINARY`. ST09 checks for
[collations visible in the SQL](../blood/lint_st/sqlite_collations.blood),
including those inherited through views, CTEs and subqueries, and can
withhold the edit. Standalone lint has no access to collations defined
only in an external database.

`--unsafe-fixes` permits lower-confidence changes, including edits to
templates and eligible CTE extraction. `--legacy-ast-fixes` enables additional
rewrites such as [RIGHT JOIN conversion](../blood/fixes/joins.blood) and
nested CASE simplification. The implementation uses validated token ranges.
Always review structural changes for intended semantics.

### Reporting and saving fixes

The CLI asks [the fixer](../blood/fixes/engine.blood) for the final SQL
and its remaining findings in one call. A pass that already used standalone
lint can return those findings directly. After a strict parse, the fixer
checks that the lint grammar accepts the same raw statement spans without
recovery. Otherwise it lints the final text again. Restoring a checkpoint
also requires a fresh pass. The checks that validate candidate edits apply
in both reporting modes.

[File replacement](../cli/fix_files.blood) stages independent regular files
in parallel. Aliases, shared file identities and uncertain targets use serial
saves. Before each staged rename the CLI rechecks the resolved path, file
identity, permissions and original bytes. That check and the rename are
separate operations. Concurrent writers still need external coordination.
See the [CLI guide](../cli/README.md#lint-and-auto-fix) for sync options and
partial failure behavior.

## Verification

Use `just test-blood -k 'lint'` for focused checks, `just test-cli` for file
and HTTP behavior, and `just ci` for the full suite. The [fix regression
tests](../blood/fixes/fixes_tests.blood) cover conflicts, Unicode, comments,
templates and nested SQL. The [SQLFluff comparison](dialect-parity.md)
checks individual rule cases and interactions across whole documents.
[Compatibility notes](../blood/PARITY.md) record
intentional differences from the [previous implementation](https://github.com/pondpilot/flowscope/blob/dd5cbb6442c63bfc0f2a7193678ac3f129445cb3/docs/linter-architecture.md).
