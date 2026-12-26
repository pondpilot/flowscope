# Run the core integration tests against Blood

Use Node.js 24 and the [frozen reference](../README.md#frozen-rust-reference) toolchain.
Run `just build-blood` to build the JSON processor before using the runner directly.

```sh
bin=./blood/flowscope
node blood/parity/run.mjs --no-run
node blood/parity/run.mjs "$bin" --test lineage_engine oracle_merge
node blood/parity/run.mjs "$bin" --test completion_items --exact clause_detection_select
node blood/parity/run.mjs "$bin" --report "$TMPDIR/parity.json" \
  --requests "$TMPDIR/parity-requests.jsonl"
```

Omit `--test` to run all applicable suites. Repeat it to select several. Multiple
test name filters match any of the supplied substrings. Use `--help` to list
suites. Each run uses up to three Cargo jobs and three test threads per suite.
Replacing the executable requires no Rust rebuild.

`--report -` sends JSON to stdout. Progress goes to stderr. Reports include
totals, per-suite counts, excluded suites, runner errors and failures with the
original test output and ordered requests. Requests can contain SQL and template
values. Keep reports local when testing sensitive inputs.

`--requests PATH` exports every request, including passing cases, property
trials and repeated calls. Each JSON line has `id`, `suite`, `test`, `command`
and `request`. The ID follows `API/suite/test/call`, with `analyze`, `context`
or `items` as the API and a one-based call number within the test. This keeps
the original order within each test while grouping tests by name. Use
`--requests -` to write JSON Lines to stdout when the run finishes.

```sh
report="$TMPDIR/parity.json"
jq -r '.failures[] | [.suite, .test] | @tsv' "$report"
jq -r '.failures[0].output' "$report"
# Replay the first request of the first failing test.
command=$(jq -r '.failures[0].requests[0].command' "$report")
jq -c '.failures[0].requests[0].request' "$report" | "$bin" "$command"
```

Exit status `0` means the selected checks passed or `--no-run` compiled them.
Status `1` means test failures. Status `2` means an invalid invocation, an
incomplete run, or a selection that never called the executable.

## Coverage

The isolated crate contains byte-for-byte copies of the core integration tests,
fixtures and snapshots. The facade re-exports Rust data types. Every `analyze`,
`completion_context` or `completion_items` call starts a fresh process with
`analyze`, `completion-context` or `completion-items` as its only argument. One
JSON request goes to stdin. A nonzero exit, a 30-second timeout, or a response
that fails to decode as one result object fails the test. No Rust engine API
provides results.

`helpers_naming` tests Rust identifier helpers and `schema_guard` generates Rust
schemas. Both are excluded. Tests inside applicable suites still run even when
they only exercise Rust types. The report lists these under `rustOnly` and
excludes them from the pass count. The current integration tests have no calls
to `split` or `extract-tables`. Unit tests inside the Rust library are outside
this runner's scope.

## Reproducibility

The default cache is `$XDG_CACHE_HOME/flowscope/blood-parity` or
`~/.cache/flowscope/blood-parity`. Set `CARGO_TARGET_DIR` to a dedicated
directory outside the checkout to place the compiled tests and isolated crate
there. Cargo starts from the archived lockfile, checks the isolated dependency
versions and checksums against it, and compiles with `--locked`. The runner uses
the committed generated Rust sources and enables the default templating feature.

Snapshots always use `INSTA_UPDATE=no`. Proptest uses its normal case count and
a fixed seed of `1`. Set `PROPTEST_RNG_SEED` to another unsigned 64-bit integer
to vary the inputs. New regression seeds stay in a disposable run directory.

Run `node --test blood/parity/run.test.mjs` to check the runner itself. This
uses the system `false` and `true` executables as negative controls.

## CLI comparison

`just parity-cli` compiles the archived command-line tests as standalone
process clients and runs them against `cli/flowscope`. They exercise lint,
templates, T-SQL batches and exports. Include `--with-databases` to run the
metadata suite against disposable PostgreSQL and MySQL or MariaDB databases
with `DATABASE_URL` and `MYSQL_URL` set. These are the variable names the
archived tests expect. The current [integration tests](../../docs/workspace-structure.md#live-database-tests)
use their own variables.
