# PostgreSQL performance

[README chart](../../../README.md#performance-and-compatibility) · [Recorded run](baseline.json) · [Dialect and rule compatibility](../../../docs/dialect-parity.md)

Run these commands at the repository root after [workspace setup](../../../CONTRIBUTING.md#setup).
Use Node 24 or later, `uv` with CPython 3.13 and a disk-backed `TMPDIR`.
The runner writes only private copies of the SQL files. The filesystem under
`TMPDIR` determines the cost of the CLI saves.

```sh
out="$(mktemp -d "${TMPDIR:?}/flowscope-perf.XXXXXXXX")"
just bench-sql --accelerated --report "$out/current.json"
just bench-compare blood/benchmark/sql/baseline.json "$out/current.json"
```

The full comparison takes several minutes. The default is seven measured
rounds. Without `--accelerated`, the two standard Python packages still run.
The accelerated run also requires compatible `sqlglotc` and `sqlfluffrs`
wheels. The runner verifies which backends loaded and reports an error if
they differ from the requested configuration.

For quick comparisons while developing, use `--flowscope-only`. This skips
the Python libraries and still covers the native engine, CLI and WebAssembly.
Use the same machine, power settings and storage for both runs. Close
other heavy workloads first.

```sh
just bench-sql --flowscope-only --rounds 5 --report "$out/before.json"
# Make the change, then run again.
just bench-sql --flowscope-only --rounds 5 --report "$out/after.json"
just bench-compare "$out/before.json" "$out/after.json"
```

## What a run measures

The [E-commerce demo](../../../app/src/lib/default-projects.ts) contributes 10
files and [Marketplace XL](../marketplace.mjs) contributes 98. The 108 files
contain 121 statements and 147,704 UTF-8 bytes. Inputs come from this checkout.
There is no external SQL corpus, database server or Rust build to prepare.

Each sample is elapsed time for an entire batch. Library timers exclude
imports, process startup, input preparation and output verification. The
[typed driver](native.blood) uses a generic CPU release build. The
[Python worker](references.py) uses separate `uv` environments for the
standard and accelerated packages. An untimed pass warms each operation.
The runner executes the configurations sequentially.

| Operation | Timed work | Checks outside the timer |
| --- | --- | --- |
| Parse | Parse each PostgreSQL file independently. | All three parsers must agree on statement counts per file. Reject SQLGlot command fallbacks and SQLFluff parse errors. |
| Column lineage | Analyze the query inside each Marketplace view independently, without a catalog or prior views. SQLGlot builds all output roots in one call. | Compare output names and the set of source columns for each output. Record the number of matching sets. |
| Lint | Apply the default rules with raw SQL templating. | Match every SQLFluff code, message, line and column, including duplicates. |
| Auto-fix | Return fixed SQL in memory. FlowScope uses safe fixes. SQLFluff runs `lint_string(fix=True)` and `fix_string()`. | Compare every file byte for byte. |
| Native diagnostics and wide tables | Fix and report remaining findings, or resolve a star and an explicit list against a 1,024-column table. | Check counts against independent lint and expected graph sizes. |
| CLI | Start a fresh process to lint the median-sized file, or fix the two project directories with 16 jobs. Alternate default and batched directory sync order. | Reset files before timing. Verify exit code, sorted reports, remaining findings, final bytes and absence of temporary files. |
| Node WASM | Analyze Marketplace XL with and without lint, then separately export the linted graph as pretty JSON and DuckDB SQL. Include JavaScript serialization and decoding. | Check all 98 statements and 97 cross-statement links, round-trip the JSON and check the SQL export. |

The libraries expose different structures. FlowScope returns tokens, spans
and statement kinds, SQLGlot builds expression trees, and SQLFluff builds a
segment tree. The accelerated SQLFluff configuration uses the Rust lexer and
parser with the standard rules. SQLGlot has no equivalent lint or fix suite.
SQLFluff has no equivalent column-lineage call.

Lineage follows FlowScope's column-to-column `data_flow` and `derivation`
edges to table columns and compares them with SQLGlot table leaves.
The recorded run agrees on 1,459 of 1,580 outputs. SQLGlot includes
window partition and ordering keys among the sources. FlowScope separates
them from the value expression. These measurements include all 98 views.
The much larger [compatibility suites](../../../docs/dialect-parity.md) use
separate pinned inputs and report their own denominators.

## Reading and updating results

Each JSON report records the Git revision, working tree status, host, versions,
workload fingerprints, output checks and every elapsed sample in nanoseconds.
Runs never overwrite an existing path. The comparison shows median milliseconds
and `(new / old - 1) × 100%`. Negative values indicate less elapsed time.
It rejects changed inputs or job settings, lists omitted operations, and
warns about changed outputs, hosts or versions. Inspect differences and
repeat noisy runs before drawing conclusions. Filesystem measurements are
particularly sensitive to concurrent writes and sync latency.

To refresh the published numbers, run the full accelerated comparison from a
clean commit, inspect its results, and copy the reviewed JSON to
[baseline.json](baseline.json). Then run the following commands. The previous
baseline remains available in Git. You can use a tag or commit in place of `HEAD`
in the first command to compare against an older run.

```sh
git show HEAD:blood/benchmark/sql/baseline.json > "$out/prior.json"
just bench-compare "$out/prior.json" blood/benchmark/sql/baseline.json
./node_modules/.bin/prettier --write blood/benchmark/sql/baseline.json
just bench-chart
just test-bench-sql
git diff -- README.md blood/benchmark/sql
```

The chart command generates desktop and phone SVGs and the marked timing
section in the root README. Update the compatibility table only after
replaying its [independent comparisons](../../../docs/dialect-parity.md#run-the-comparisons).
