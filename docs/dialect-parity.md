# Comparing FlowScope with SQLGlot and SQLFluff

Use the parser comparison for dialect syntax, the completion comparison
for editor behavior and the two lint comparisons for rule behavior. Each
reports its own inputs and exclusions. A file can parse successfully and
still produce different diagnostics, edits or lineage.

## Results on the pinned inputs

The baseline uses FlowScope revision `4bf4a7c1`. The current results are from
FlowScope revision `5ee84ba3` with the same comparison inputs. Counts include every eligible input, including those for which
the earlier engine lacked a dialect. The two statement sets overlap.

| Check | Baseline | Current | Inputs |
| --- | ---: | ---: | ---: |
| Accepted SQLGlot examples and SQLFluff files | 21,346 | 30,516 | 30,891 |
| Rejected negative examples | 244 | 650 | 652 |
| Accepted individual SQLFluff statements | 6,118 | 17,571 | 17,802 |
| Exact direct table lists | 2,999 | 4,122 | 4,185 |
| Exact isolated SQLFluff diagnostics | 1,158 | 3,144 | 3,144 |
| Exact whole-file diagnostics | 88 | 2,671 | 2,699 |
| Byte-identical whole-file fixes, safe | 305 | 2,575 | 2,699 |
| Byte-identical whole-file fixes, unsafe enabled | 305 | 2,588 | 2,699 |

The baseline could evaluate fixes for 777 files. The current CLI evaluated
all 2,699 and left every result unchanged on a second pass in both modes.
Codes and positions matched on 2,688 files. The stricter diagnostic
counts above also require descriptions and duplicate findings to match.
On 17 files the only differences were in LT02 messages. FlowScope omits
the contents of string literals from those messages.
The other 11 files cover nine Exasol scripts with protected non-SQL
bodies, a Spark SQL indentation difference across a statement separator
and a SQL Server `PREDICT` input alias. FlowScope retains the alias used
in `DATA = c` when fixing the surrounding query.

In isolation, standalone lint matched all 2,517 reference ranges in both
UTF-8 and UTF-16. Analysis rejected 17 of the 3,144 rule examples under
the stricter grammar. Safe fixes matched 990 of 1,121 outputs byte for
byte. With unsafe fixes enabled, 1,118 matched. FlowScope retained CRLF
endings in CV06, kept MySQL `CONVERT` syntax in CV11 and preserved a
comment inside a `CASE` expression in ST02. All 437 cases marked
unfixable were unchanged.

The current parser replay accepted 30,516 of 30,891 eligible SQLGlot and SQLFluff
inputs, including 17,571 of 17,802 individual SQLFluff statements. It matched
4,122 of 4,185 direct table lists. It rejected all 456 malformed controls. Both remaining
negative examples use Teradata hexadecimal character literals. Some
new rejections are deliberate. For example, a SQL Server `QUALIFY` clause
and a PostgreSQL statement with conflicting volatility options should
not pass a strict syntax check. The comparison still reports the remaining lost parses against the baseline and
exits with a nonzero status in comparison mode. The direct table comparison also counts naming differences such
as SQL Server `#temp` versus `temp`. In the generic dialect, table
extraction skips pivot wrappers while lineage reads the underlying source.

The editor matched all 17,875 eligible identifier edits. It matched
48,653 of 48,671 clause positions with the full word and the same count
with a truncated prefix. Of 16,153 observed calls, 15,519 received the
expected edit, including 15,358 of 15,368 with a catalog entry. The call
probe separately reported 1,207 inputs it could not parse.

## Run the comparisons

Run from the repository root after [installing the workspace](workspace-structure.md).
Use local source trees at the revisions below. The comparison scripts use
`uv` to install their pinned Python dependencies. The engine, application
and regular CI jobs work independently of these checkouts and packages.

| Source tree | Version | Revision |
| --- | --- | --- |
| `SQLGLOT_CHECKOUT` | 30.41.0 | [b967a18d](https://github.com/tobymao/sqlglot/tree/b967a18dfc29786c331e213fef24ef124690e51a) |
| `SQLFLUFF_CHECKOUT` | 4.6.1 | [5e6c6e8b](https://github.com/sqlfluff/sqlfluff/tree/5e6c6e8b3ad21f038c1b5c6233f09b55a990140b) |

Set both variables to absolute paths. Use only trusted fixtures and reports.
The live SQLFluff comparison loads the template settings in rule fixtures.
Choose a disk-backed temporary directory with room for the reports and
individual copies of SQL files.

```sh
export SQLGLOT_CHECKOUT=/path/to/sqlglot
export SQLFLUFF_CHECKOUT=/path/to/sqlfluff
out="$(mktemp -d "${TMPDIR:?}/flowscope-comparison.XXXXXXXX")"
just test-parity-tools
just build-blood build-cli
```

The JSON processor at `blood/flowscope` handles parsing and editor requests.
The release CLI at `cli/flowscope` runs the same lint and fix commands as a
user working with a file.

## Parsing and table extraction

```sh
uv run scripts/dialect-parity.py "$SQLGLOT_CHECKOUT" "$SQLFLUFF_CHECKOUT" \
  --extended --export "$out/inputs.jsonl" --json "$out/parser.json"
just sqlfluff-statements "$SQLFLUFF_CHECKOUT" --export "$out/statements.jsonl" \
  --lint-reference "$out/documents.json" --fix-reference
uv run scripts/dialect-parity.py --cases "$out/statements.jsonl" \
  --json "$out/statements.json"
```

The [reader](../scripts/dialect-parity.py) extracts SQLGlot examples from
source without running its tests. It skips opaque command fallbacks,
deduplicates SQLGlot inputs by dialect and text, and projects scalar
expressions into a `SELECT`. The extended set includes generated SQL,
optimizer and formatting fixtures, function and type examples, and
confirmed negative cases. Both sets include malformed statements for every
[public dialect](dialect-coverage.md). An unsupported dialect or an engine
failure never counts as a correct rejection.

The comparison maps SQLGlot's default dialect to `generic`, `tsql` to
`mssql`, and both `spark` and `spark2` to `sparksql`. It excludes the DAX,
PRQL and Tableau expression languages. The export reports unmapped dialects
and other exclusions separately. A successful parse establishes syntax
coverage for that example. It does not establish server compatibility or
equivalent lineage.

The first pass keeps SQLFluff files intact. The second uses SQLFluff's
own statement boundaries, including repeated statements. This separates
an unsupported batch delimiter from a failure inside one statement.
Empty files and files containing only comments can contribute no statements.

The table check compares direct, unquoted sources of simple queries in
encounter order. It keeps duplicate references. The legacy extractor skips
CTE bodies and some wrapped factors. Use the analysis graph to trace a
source through a CTE or pivot. SQL Server temporary names and omitted
schemas can also differ from SQLGlot's normalized spelling.

For a before-and-after check, run the first command with the earlier JSON
processor via `--bin`, then replay its exact export with the new binary.

```sh
uv run scripts/dialect-parity.py --cases "$out/inputs.jsonl" \
  --compare "$out/parser.json" --json "$out/replay.json"
```

The command exits unsuccessfully for a lost parse, lost rejection or
previously correct source list that changed. Inspect each flagged input
against the target dialect. Some upstream tests exercise fragments,
incomplete statements or syntax that the database parser rejects. Keep
those differences visible in the report.

## Editor completion

```sh
cat "$out/inputs.jsonl" "$out/statements.jsonl" > "$out/editor.jsonl"
uv run --script blood/hints/measure.py --extended --clauses --calls \
  --cases "$out/editor.jsonl"
```

The [editor probes](../blood/README.md#dialect-completion-comparisons)
check the item kind, inserted text and replacement span in the first five
suggestions. They use catalog metadata for physical tables and require
query-local names to come from the SQL. Dynamic expressions, rewritten
identifiers and inputs SQLGlot cannot resolve are reported separately.
The keyword pass tests both a full word and a truncated input. The
default function comparison includes inherited parser names. Some are
unavailable on the target database or only valid in a qualified call or a
table source.

The `--calls` pass checks unqualified function names that appear in the SQL.
It measures edits for names offered after `SELECT` or `SELECT * FROM`,
edits for names outside that catalog, and the total across both groups.
This counts a pattern function offered only inside `MATCH_RECOGNIZE`
without requiring it to appear in an ordinary projection. In both groups
the edit must replace the full name and preserve the argument list.
Review unrecognized spellings against the target engine before expanding
the catalog. Fixtures include user-defined calls, type constructors and
deliberately unsupported syntax.

## Lint diagnostics and fixes

```sh
just sqlfluff-parity "$SQLFLUFF_CHECKOUT" --bin cli/flowscope \
  --json "$out/rules.json"
blood build flowscope.parity.main -o "$out/lint-engine"
just sqlfluff-diagnostics "$out/rules.json" --cache "$out/expected.json" \
  --engine blood/flowscope --lint-engine "$out/lint-engine" \
  --json "$out/locations.json"
just sqlfluff-diagnostics "$out/documents.json" --bin cli/flowscope \
  --fixes both --json "$out/rewrites.json"
```

The first command runs SQLFluff's standard YAML rule cases in isolation,
including their configuration, template context and requested rule
combinations. It checks verdicts, explicit locations, exact file bytes,
remaining findings and cases that must stay unchanged. Use `--rules LT02`
or `--dialects postgres` to narrow the run.

The second command runs SQLFluff on the original input and verifies the
fixture expectations separately from its fix pass. It compares every
diagnostic, including duplicates, positions and descriptions. Both
optional probes check start and end offsets against the original source
in UTF-8 bytes and UTF-16 code units. The `--engine` results in `utf8` and
`utf16` use strict analysis. The [standalone probe](../blood/parity/lint.blood)
uses the same lint entry point as the CLI and records `lint_utf8` and
`lint_utf16`. A missing template value or a syntax extension may produce a
strict error even when the standalone diagnostic matches SQLFluff.

The last command runs all default rules together on the complete dialect
files, using raw SQL and ignoring local SQLFluff configuration. It keeps
parse failures separate. For each evaluated file it applies each fix
policy twice to detect unstable results. Matching bytes can include files
left unchanged. [Fix safeguards](linter-architecture.md#applying-fixes)
can retain a comment, line ending or template region that SQLFluff changes.
Review the actual edits before treating a difference as a regression.

Some whole-file differences are intentional. FlowScope skips SQL spacing
checks inside Exasol script bodies, where inserting a space could change
a Python string or a Lua operator. Spark SQL indentation starts afresh
after a statement separator, including after multi-column `UNPIVOT`.
In T-SQL, a table alias referenced by `PREDICT` through `DATA = alias`
counts as used. Removing it can break the query.

Add `--strict` to the lint comparisons to make differences fail the
command. The JSON reports include the individual cases. The reference
cache is reusable only for matching inputs and SQLFluff versions.
