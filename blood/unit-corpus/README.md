# Replay Rust unit test inputs through both WASM engines

Use Node.js 24 and the [frozen reference](../README.md#frozen-rust-reference) toolchain. Run from the repository
root. Capture once per revision of the Rust unit tests or the capture hooks.
Keep the corpus and reports local. They contain SQL, schemas and template values.

```sh
just build-wasm
dir="${XDG_CACHE_HOME:-$HOME/.cache}/flowscope/unit-corpus"
CARGO_TARGET_DIR="$dir/target" node blood/unit-corpus/capture.mjs "$dir"
node blood/unit-corpus/run.mjs "$dir"
jq -c 'select(.status == "different" or .status == "error")' "$dir/report.jsonl" > "$dir/failures.jsonl"
```

Choose disk-backed scratch space outside the checkout for the corpus, Cargo
target and `TMPDIR`. Capture copies the Rust workspace into a disposable
directory, inserts input hooks before test bodies and runs
`cargo test --locked -p flowscope-core --lib` with two build jobs and two test
threads. It uses the checked-in generated sources. Rust tests run their own
assertions during capture. Only arguments from the outermost observed calls
are recorded, attributed by the libtest thread name. Capture sorts test names
and the randomized keys of each template context map. It preserves invocation
order within each test and the order of arrays. A failed test, unmatched
hook signature, incomplete test inventory or unattributed call fails capture.
The mirror is removed afterwards. The Cargo target defaults to `$dir/target`.

## Replay

Replay loads the archived Rust package and the Blood module at
`packages/core/wasm/flowscope_wasm_bg.wasm`. It prints the SHA-256 of each binary. A new Blood build
can reuse the existing corpus without invoking Cargo. Pass `--rust-dir PATH`
to replay the same inputs against another trusted local Rust WASM package
with its matching JavaScript bindings.

```sh
node blood/unit-corpus/run.mjs "$dir" --wasm path/to/flowscope.wasm --repeats 0
node blood/unit-corpus/run.mjs "$dir" --filter '^analyze/linter::rules::cv_011::' --report "$dir/casts.jsonl"
node blood/unit-corpus/run.mjs "$dir" --self-test --strict
node --test blood/unit-corpus/unit-corpus.test.mjs
```

`--filter` is a case-insensitive regular expression on `api/Rust::test::name/index`.
The last component counts replay requests within the test, starting at 1.
`--self-test` compares independent instances of the Rust WASM build and writes
`self-test.jsonl`. Normal runs replace `report.jsonl` unless given `--report PATH`.

Each report row includes the test, API, capture origin, direct/projection flag,
rule code when available and status. Non-exact rows include the complete request
(raw SQL for legacy extraction), up to 12 differences per top-level field and any
repeat evidence. The [shared comparator](../differential/README.md#reading-the-results)
compares complete JSON responses including structured errors, lint edits and
lineage. It ignores volatile schema timestamps and reports collection ordering
separately. A variant requires a matching complete Rust response on a repeat.
`--repeats N` allows up to N independent Rust probes after a mismatch. Use 0
for one pass. This corpus defaults to 64 because parallel edges in the customer
360 test can take more than eight probes to reproduce the same ID assignments.

- Exit 0 means every selected request matched exactly, differed only in
  collection order or matched a verified Rust variant.
- Exit 1 means differences remain. With `--strict`, any first-pass discrepancy
  also gives exit 1.
- Exit 2 indicates setup or runtime errors, including an empty selection.

## What the corpus measures

`corpus.jsonl` stores one row per Rust test, even if it supplied no input.
`coverage.json` lists the full inventory before filtering. The report contains
only the selected requests. The inventory categories are mutually exclusive.

- **direct** includes tests calling analysis, splitting or completion APIs.
  Replay keeps each original request, including repeated calls, inline SQL,
  files, dialect, schema, options, template configuration and byte offsets.
- **projected** includes tests supplying only private helper inputs. Replay
  maps them to public calls and coalesces identical projections within each
  test. For rule tests the full rule context takes precedence over placeholder
  SQL and reparsed autofix output. The actual rule instance supplies its
  configuration. A generic context can inherit the dialect used to parse the
  same SQL. Public analysis runs all enabled rules.
- **setupOnly**, **noInput** and **ignored** list tests with only setup events,
  no observed inputs or a libtest skip respectively. They contribute no requests.

[Projection rules](cases.mjs) use generic SQL by default. Completion helpers
exercise context and ranked items, defaulting a missing cursor to the UTF-8
byte length. Extractor inputs also exercise legacy extraction. Private dbt
materialization checks get a model source name. Helpers without complete
configuration use explicit defaults, including BigQuery for the quoted-literal
scanner, Snowflake SELECT expressions for shorthand casts, and the comma
position named by two layout tests.

Public parity does not establish that Blood ran a private assertion. A public
call can return a parse error or select a different rule path. Forced ASTs,
private statement ranges, custom size thresholds and preconstructed graphs
cannot be reproduced exactly through these APIs. Use the
[core integration runner](../parity/README.md) for assertions against the
Blood executable and the [fixture differential](../differential/README.md)
for broader public API coverage.
