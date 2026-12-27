# Blood and Rust performance

For SQLGlot and SQLFluff comparisons, the CLI save benchmark and saved
run comparisons, see the [PostgreSQL benchmark](sql/README.md).

Run from the repository root with Node 22.18+ for the TypeScript demo data,
the [Blood toolchain](../README.md#build-and-run) and Rust. On Linux, the
full benchmark builds the native libraries, links the driver and uses the
[archived Rust web package](../README.md#frozen-rust-reference). The WASM-only commands skip the native build.

```sh
just bench-blood --rounds 24 --target-ms 40 --report "$TMPDIR/flowscope-timings.json"
just bench-blood --filter 'fixtures|CTEs'

just build-blood-wasm
node blood/benchmark/run.mjs --wasm-only
```

The command measures native libraries and Node WASM. Check the report's
`rustc` field if your shell overrides the archived toolchain. The frozen
web package is independent of the compiler used to build the native library.

## Marketplace XL

Use `--extreme` to run just the [Marketplace XL project](marketplace.mjs).
It sends 98 PostgreSQL views in one request, first with lint off and then
with all default rules. Its 127,839 bytes of SQL are 6.4 times the size of
the E-commerce demo. Each of 24 markets has an orders view, a settlement
view, daily totals and a rolling scorecard. A union feeds a global ranking.
The six source tables are supplied as schema metadata. No database is needed.

```sh
just bench-blood --extreme --rounds 24 --target-ms 40 --report "$TMPDIR/marketplace-xl.json"

# WebAssembly only, without a Rust compiler
just build-wasm
node blood/benchmark/run.mjs --extreme --wasm-only --rounds 5
```

The runner checks for a statement per file and 97 cross-statement links.
It exits unsuccessfully on a semantic difference. Both modes matched on
the production builds below, with 120 joins, 4,089 nodes and 7,718 edges.
Lint added 146 informational findings and no warnings or errors.

| Marketplace XL, median ms | Blood with lint | Rust with lint | Blood without lint | Rust without lint |
| --- | ---: | ---: | ---: | ---: |
| Chromium 159 WASM | 190.70 | 3,634.25 | 102.85 | 81.55 |
| Node WASM | 163.29 | 2,948.01 | 162.20 | 131.12 |
| Native | 56.66 | 2,173.02 | 31.79 | 54.51 |

Each mode ran separately on the shared machine described below. Compare
engines within each pair. The command above runs Node and native with 24
paired rounds and a 40 ms batch target. A separate headless Chromium
worker warmed each WASM module once, compared the complete results, then
timed 24 paired rounds with alternating order. Browser timings include
JSON conversion and exclude page rendering, schema preparation and the
app's analysis cache.

Both Blood WASM results exceeded 2.2 MB, so the adapter used in this run
repeated the analysis after its 512 KiB first allocation. In a separate
24-round experiment, raising only that cap to 3 MiB reduced the unlinted
median from 117.66 to 64.34 ms with the same output. Native calls reuse
the buffer sized during warmup.

## How to read the results

- The unit is milliseconds per workload. Lower times are better. The ratio
  divides the Rust median by the Blood median. Values above 1 favor Blood.
- Each [workload](workloads.mjs) runs in its entirety. Each fixture row is
  one pass over all SQL fixtures as separate requests. The project rows use
  the app's SQL files, dialect, imported schema and template settings. The
  schema is prepared once outside the timer. The split row concatenates the
  PostgreSQL project files into one input.
- Warm tests calibrate each engine's batch size to a target duration, discard
  two more rounds and alternate the first engine each round. Each sample is
  the elapsed time divided by the number of passes. The report stores the
  samples and batch sizes. Timings exclude UI layout, IndexedDB and worker
  messaging.
- [WASM](wasm.mjs) includes JavaScript request serialization, the production
  bindings and response parsing. The Blood binding retries when a response
  exceeds its initial buffer. `shortBuffers` counts responses above this
  threshold. The [native driver](native.rs) deserializes the same UTF-8 JSON
  in each engine and writes JSON into reusable buffers sized during warmup.
- [Cold starts](cold.mjs) use a new Node process per engine and trial. The
  timer starts with WASM bytes in memory, before compilation and instantiation,
  and ends after the first response is parsed. Downloads, file access, JS
  imports and process startup are excluded. The total is the median of the
  trial totals. Individual stage medians need not add up to it.
- Responses are [compared](../differential/compare.mjs) outside timed regions
  with timestamp normalization and collection reordering. The matched column
  and JSON differences flag any semantic discrepancies. An engine error or
  empty result stops the run. The default E-commerce project has a known
  [CV03 difference](../lint_cv/README.md). The additional run disables only
  that rule on both sides to check the same workload with matching output.

## Production module, 2026-12-26 UTC

The release Blood library and the single production WASM module, including
exports, were compared with FlowScope 0.9.2 at `dd5cbb64`. The machine was
an AMD Ryzen AI MAX+ 395 running Linux x86-64, Node 26.15.1, Blood 0.0.23
and Rust 1.95.0. Each value is the median in milliseconds across 24 paired
rounds with a 40 ms batch target on a shared machine.

| Workload | Node WASM Blood | Node WASM Rust | Native Blood | Native Rust |
| --- | ---: | ---: | ---: | ---: |
| E-commerce, lint off | 4.89 | 6.19 | 2.42 | 3.68 |
| E-commerce, lint on, CV03 disabled | 10.56 | 822.46 | 6.72 | 623.34 |
| dbt Jaffle Shop, lint on | 6.87 | 99.95 | 4.01 | 68.45 |
| 158 fixtures, lint off | 21.27 | 32.13 | 13.05 | 18.64 |
| Completion | 0.022 | 0.095 | 0.009 | 0.091 |
| Split 23 statements | 0.202 | 0.123 | 0.035 | 0.078 |

These workloads matched after comparison. The default E-commerce lint
result differed on CV03. With all lint rules on, 154 of 158 fixture results
matched in Node and 155 in the native comparison. See [the compatibility
record](../PARITY.md). The production Blood module was 6,664,638 bytes
(2,097,145 gzip) and the Rust module was 9,044,893 bytes (2,825,022 gzip).

The E-commerce queries fit on the first pass in this run. Splitting remained
slower in Node WASM. The [current adapter](../../packages/core/wasm/flowscope_wasm.js)
always reserves at least 64 KiB or the input size, whichever is larger.
For large inputs it uses file and declared column counts to estimate space
up to 4 MiB for analysis, and input size to estimate up to 8 MiB for DuckDB
SQL and JSON exports. If the estimate fails to allocate, it falls back to
the minimum. Larger responses retry at the exact size with the same timestamp.

## Earlier browser and native measurements on 2026-12-26 UTC

These timings and sizes describe the initial analysis-only Blood module.
The production module above also handles exports.

The run used an AMD Ryzen AI MAX+ 395 on Linux x86-64, Blood 0.0.23,
Rust 1.95.0, Node 26.15.1 and headless Chromium 156. The browser ran
[the same measurement loop](wasm.mjs) in a module worker with the two
web packages. Each cell is the median time in milliseconds over 24 paired
rounds with a 40 ms batch target on a shared machine. The run used the
local Blood port and FlowScope 0.9.0 at `17109519`.

| Workload | Browser Blood | Browser Rust | Native Blood | Native Rust |
| --- | ---: | ---: | ---: | ---: |
| E-commerce, lint on | 32.60 | 1,317.55 | 8.04 | 729.63 |
| E-commerce, only CV03 disabled | 27.85 | 1,109.50 | 7.22 | 656.49 |
| E-commerce, lint off | 14.57 | 8.85 | 2.65 | 4.13 |
| dbt Jaffle Shop, lint on | 17.60 | 130.15 | 4.59 | 79.51 |
| All 158 fixtures, lint on | 61.75 | 2,616.85 | 32.85 | 1,887.53 |
| All 158 fixtures, lint off | 38.75 | 46.75 | 12.28 | 18.66 |
| Completion | 0.030 | 0.124 | 0.011 | 0.099 |
| Split 23 statements | 0.253 | 0.162 | 0.041 | 0.084 |

The browser checked result counts. Native and Node WASM compared full
responses. All 158 fixtures matched with lint off. With lint on, 155 matched
in Node and 154 in the native run. Two Oracle fixtures differed in CV02 source
ranges and one Snowflake fixture differed in LT01 and LT03 edits. A fourth
fixture has two unused aliases. [Rust attaches the combined edits to the first
warning](https://github.com/pondpilot/flowscope/blob/17109519/crates/flowscope-core/src/linter/rules/al_005.rs#L108),
which varied between the two aliases in 50 repeats on both targets. Blood
consistently attached the same edits to the warning for `t`.

On E-commerce, Rust reported one extra CV03 warning and suggested deleting
the separator after `AS cart_sessions`. Disabling only CV03 produced matching
responses. With the default rules, a cold start through the first E-commerce
result in Node took 95.93 ms for Blood and 1,021.10 ms for Rust.

In a separate Node WASM run, each file was timed individually over 24 passes
with rotating file order. Blood was faster on 154 of 158 files with lint off
and all 154 files that matched on both targets with lint on. The median of
the per-file Rust to Blood time ratios was 1.22× and 3.73× respectively.
Two large Oracle inserts accounted for 61% of the sum of Rust's file medians
with lint on. This is why the time for a whole pass gives a much larger
ratio than the typical file.

### What drove the differences

- On six warm E-commerce calls with lint enabled, Rust token offset helpers
  accounted for 5,006 of 7,750 CPU samples in a named WASM build. Multiple
  rules [scan from the start of the SQL](https://github.com/pondpilot/flowscope/blob/17109519/crates/flowscope-core/src/linter/rules/am_003.rs#L524)
  to turn line and column positions into byte offsets. Blood
  [stores offsets on tokens](../tokens.blood#L6).
- The unlinted project returned 200,899 bytes. The original adapter started
  at 64 KiB and repeated analysis on a short buffer. In a separate Node
  experiment, starting at 512 KiB cut the median from 14.64 to 7.41 ms
  with matching results. This motivated the bounded allocation above.
- The initial Blood analysis module was 1.87 MB gzipped. The Rust module,
  including export formatters, was 2.83 MB gzipped.
