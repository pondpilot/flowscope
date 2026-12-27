# WASM differential tests

Run `just build-wasm` from the repository root with Node.js 24. The runner
invokes the public [Blood adapter](../../packages/core/wasm/flowscope_wasm.js)
and the [frozen Rust package](../README.md#frozen-rust-reference) on identical
input. It loads `packages/core/wasm/flowscope_wasm_bg.wasm` as the candidate
and extracts the reference on demand. No stored responses are needed.

For a different Rust release, pass `--rust-dir` with a local WASM package
containing its matching `flowscope_wasm.js` and `flowscope_wasm_bg.wasm`.
The runner prints the Rust version and binding location before the results.
Only load trusted packages since their JavaScript runs in the test process.

```sh
node blood/differential/run.mjs
node blood/differential/run.mjs --wasm path/to/flowscope.wasm --filter '^analyze/fixture/postgres' --limit 5
node blood/differential/run.mjs --filter '^(context|items)/' --strict
node blood/differential/run.mjs --filter '^analyze/workload/'
node blood/differential/run.mjs --examples 0 --repeats 12 --report "$TMPDIR/flowscope-parity.jsonl"
```

`--filter` matches the case ID (`api/suite/name`) as a case-insensitive regular
expression. `--limit` applies after filtering. The default run covers every
SQL file under `tests/fixtures/` for analysis, statement
splitting, completion context, ranked items and legacy table extraction.
The legacy API receives raw SQL and throws strings on parse failures. A
returned JSON error and a thrown string are distinct. The suite also exercises
table-only lineage, linting, available fixture schemas, hidden CTEs, CRUD, multi-file
workloads, dbt and Jinja, all dialects in the API schema, Unicode offsets and
invalid requests. Structured error responses are compared like any other data.

The workload suite combines a named file and an inline editor buffer across
all supported dialects. It varies catalog defaults, Unicode offsets, table-only
analysis and linting, then checks repeated files and dbt materializations.
The case ID identifies the dialect, SQL pair and options for a focused replay.

## External SQLFluff fixtures

Point `--sqlfluff` at a local [SQLFluff](https://github.com/sqlfluff/sqlfluff)
checkout. This replaces the built-in cases and can be combined with
`--filter`, `--rust-dir` and `--report`.

```sh
node blood/differential/run.mjs --sqlfluff "$SQLFLUFF_CHECKOUT"
node blood/differential/run.mjs --sqlfluff "$SQLFLUFF_CHECKOUT" --filter '^split/sqlfluff/tsql/'
node blood/differential/run.mjs --sqlfluff "$SQLFLUFF_CHECKOUT" --sqlfluff-lint --repeats 0
```

Each `.sql` file under a supported `test/fixtures/dialects/<dialect>`
directory supplies an analysis and a splitting request. The runner maps
`tsql` to `mssql` and uses separate `sparksql` and `databricks` profiles.
It preserves complete files, including invalid statements, comments and
line endings. The frozen Rust package predates some profiles. Its unsupported
dialect responses count as differences. Use the
[SQLFluff comparison](../../docs/dialect-parity.md) to measure current
coverage independently of the Rust reference. SQLFluff itself is never
executed. The initial corpus used revision
`985ad02cbc2a626d47efcf64f0c8573e75ce11e8`.

Use `--sqlfluff-lint` for one analysis per file with all default lint rules
enabled. This also compares suggested edits, spans and fallback confidence.
Large lint inputs can take tens of seconds per Rust call. Use `--repeats 0`
for the initial run and repeat individual mismatches with `--filter`.

## Replaying the core integration tests

First run the [native parity tests](../parity/README.md) with a built Blood
executable. The parity runner compiles the test harness and writes the input
of every call made by the selected tests, including passing tests. Then pass
that same file to the WASM runner.

```sh
requests="$TMPDIR/flowscope-requests.jsonl"
node blood/parity/run.mjs ./blood/flowscope --requests "$requests"
node blood/differential/run.mjs --requests "$requests" --report "$TMPDIR/flowscope-replay.jsonl"
```

Stage one can produce a valid trace even when an assertion fails (exit 1).
If it exits 2, fix the incomplete run before replaying. The second stage
accepts one JSON object per line with `id`, `suite`, `test`, `command` and
`request`. It replaces the built-in cases with those inputs and calls both
WASM engines in file order. Each test's calls keep their original 1-based
index, even if the SQL repeats. Counts are per request. The report retains
the test metadata for each call.

```sh
node blood/differential/run.mjs --requests "$requests" --filter '^analyze/lineage_engine/' --limit 10
```

Keep traces and reports local. They can contain source SQL, schemas and
template values.

## Native host replay

`just test-blood-hosts` runs the two-thread C smoke test and replays all built-in
requests through the native library, checking the ABI and response sizes.
To compare native targets, generate one input stream, then run the
[C host](native_host.c) once per target with its own library and header.
For example, on Linux with a disk-backed `$TMPDIR` use

```sh
just build-blood-lib
work="$(mktemp -d "$TMPDIR/flowscope-replay.XXXXXXXX")"
node blood/differential/portable.mjs --native > "$work/requests.bin"
cc -std=c11 -Iblood blood/differential/native_host.c blood/libflowscope.a \
  -pthread -lm -ldl -o "$work/replay"
"$work/replay" < "$work/requests.bin" > "$work/results.jsonl"
```

Add `--requests PATH` and `--sqlfluff PATH` to the Node command for a larger
corpus. The stream includes a fixed clock, length-prefixed UTF-8 input and a
final count. The host rejects incomplete streams, traps, missing operations
and size changes on retry. Its test buffers are limited to 128 MiB per input
or response. Only the generator needs Node. Check each host's exit status
before comparing the JSON Lines files with `cmp`. Compare targets of the same
word size because some graph IDs include target-sized fields. Remove the
local inputs and results after comparing them.

## Reading the results

- **Exact** compares parsed JSON, preserving array order and ignoring only the
  values of valid `resolvedSchema.tables[].updatedAt` timestamps. Object key
  order and JSON whitespace are immaterial.
- **Semantic** includes first-pass exact matches and permits permutations of nodes,
  edges, issues and resolved tables. It preserves duplicates, IDs, spans,
  statement and column order, completion ranking, and all other data.
- **Variants** counts additional cases matching a complete Rust response on
  a repeat, under the same semantic rules. The runner retains the first-pass
  differences. It never combines fields from different Rust responses.
- **Failed** counts remaining differences, including cases where Rust varied
  but no complete match was observed. **Errors** counts unexpected exceptions,
  traps and invalid responses. Exit status is 0 if every case matched, 1 for
  differences, and 2 for setup or execution errors, including an empty selection.
  `--strict` exits 1 unless every first-pass result is exact.

Rust hash map iteration can affect array order, generated IDs for parallel
edges and other fields. After a non-exact result, `--repeats N` allows up to N
calls on an independent Rust instance, leaving the first-pass call sequence
unchanged. The default is 8. Use 0 for a single pass. For order-only results
the probe stops when it observes Rust variation. For other differences it
stops on a complete match. A runtime error is always a failure.
Filtering changes the calls made before a request, so a filtered run may
observe a different Rust variant from the full run.

The console shows up to two examples per difference category, with SQL, JSON
paths and Rust → Blood values. A case can differ in several categories.
`--examples N` changes the example count. `--report PATH` writes one JSON
line per request, replacing the file. Non-exact rows include the original
request and up to 12 differences per top-level field. `bloodPath` identifies
the candidate index if it differs from the reference. `issueCode` identifies
the rule even for differences deep in a span or autofix. An absent side of a
difference means the value was missing. `oracle.changes` gives the observed
Rust variation by field, and `oracle.match` marks a verified variant. The
`edgeIdsOnly` diagnostic requires valid endpoints, unique edge IDs and equal
multisets of edges including every property except the ID. This flag by itself
never awards parity. For those cases, `oracle.edgeGroups` tracks the number
of distinct directed endpoint pairs, how many differed initially and how many
remained unseen. Each group must match all parallel edges including their
IDs in a single Rust response. Even when every group has been seen separately,
only a complete response match counts as a verified variant.

## Checking the runner

```sh
node --test blood/differential/differential.test.mjs
node blood/differential/run.mjs --self-test --strict
```

`--self-test` initializes two independent instances of the Rust build.
It checks request execution and repeatability without measuring Blood parity.
