# Core engine verification

This snapshot was measured on 2026-12-26 UTC with Blood 0.0.23. The checkout
was [17109519](https://github.com/pondpilot/flowscope/commit/17109519)
(FlowScope 0.9.0). The second reference was the Rust WASM package from
[dd5cbb64](https://github.com/pondpilot/flowscope/commit/dd5cbb64) (0.9.2).
The only change to the core crate between those revisions was the trailing
SQL Server `GO` fix. Blood includes that fix.

## Results

All 1,176 Blood tests passed on Linux x86-64 in an uncached default run,
with native guards and in separate release builds with AddressSanitizer and
UndefinedBehaviorSanitizer. The repository's `just check` passed on Rust
1.95.0. On Rust 1.100.1, Clippy flags an existing `needless_bool` in
[cp_002.rs](../crates/flowscope-core/src/linter/rules/cp_002.rs#L449).

The [integration runner](parity/README.md) passed all 884 tests that call
the engine, covering 2,285 requests. It excluded three tests that exercise
Rust types only and two Rust-specific suites. The [graph](graph/naming_tests.blood)
and [schema](schema/identifiers_tests.blood) tests cover identifier behavior
without the Rust AST. The 13 property tests also passed with seeds 101, 202,
303, 404 and 505.

The table counts matching **complete responses**. The [comparator](differential/README.md#reading-the-results)
ignores valid schema timestamps and allows collection reordering. A retry
counts only when one complete Rust response matches. Reports retain the
first-pass differences. Unresolved differences cause a nonzero exit.
There were no runtime errors in these runs.

| Request corpus | Rust 0.9.0 | Rust 0.9.2 | Maximum Rust retries |
| --- | ---: | ---: | ---: |
| Built-in fixtures and workloads | 3,786 / 3,795 | 3,786 / 3,795 | 20 |
| Integration request trace | 2,282 / 2,285 | 2,282 / 2,285 | 5 |
| [Unit test inputs](unit-corpus/README.md) | 1,659 / 1,665 | 1,661 / 1,665 | 12 and 64 |
| SQLFluff analysis and splitting | 2,990 / 3,034 | 3,034 / 3,034 | 5 |
| SQLFluff with lint enabled | — | 1,502 / 1,517 | 0 |

The original Rust unit suite passed 1,652 tests. Of these, 1,503 supplied
inputs for replay. Replaying projected public requests cannot check private
assertions. Integration tests can pass even when fields outside their
assertions differ.

## Remaining differences

- In the built-in 0.9.2 run, 3,540 responses matched in exact order, 240
  differed only in ordering and six matched a repeated Rust result. Five
  more differed only in the assignment of IDs to parallel edges after CTE
  removal. Repeating the full suite with up to 128 retries matched 3,787
  responses. Four cases still differed only in edge IDs. In a separate
  run restricted to the original five cases, three matched. For the other
  two, Rust produced every individual endpoint group's IDs, but never all
  groups together in a single response. Filtering changes the call sequence
  and therefore the variants observed.
- Four built-in cases involve Oracle CV02, Snowflake LT01/LT03 or ST09
  after recovery. Three integration responses differ on escaped aliases
  or CV11. Four 0.9.2 unit replays differ on CV03, CV11 or CV12. See the
  [source range examples](lint_cv/README.md) and [layout examples](lint_lt/README.md).
  Blood avoids edits that would break identifiers, remove arguments or
  change unrelated text.
- All 44 external analysis and splitting differences against 0.9.0 were
  in T-SQL. Of the 15 external lint differences against 0.9.2, one AL05
  case matched on a focused replay. The other 14 involve source ranges,
  quoted aliases, path syntax or edits to nested expressions.

## Portability

The built-in corpus, integration trace and [SQLFluff fixtures](differential/README.md#external-sqlfluff-fixtures)
form a 9,114-request set. With a fixed clock, Node and Wasmtime returned
byte-identical responses for all requests. Wasmtime ran with SIMD and
threads disabled. The module imports nothing. Chromium exercised analysis
on the page and the other four operations in a module worker. The TypeScript
consumer tests passed and 3,079 responses validated against the Rust schema.

The same inputs produced byte-identical results across native 64-bit hosts
on Linux x86-64, Linux ARM64 under QEMU and Windows x64 under Wine. Native
and WASM results are compared separately because some graph IDs depend on
word size. The Windows test used Blood's objects linked with Zig. The
Windows SDK toolchain and native Windows execution remain unverified.
The macOS ARM64 archive passed object architecture and export inspection
only. The iOS and Android cross-builds stopped at the missing iPhoneOS SDK
and Android NDK respectively.

Rebuilding from the standalone package sources and lockfile produced
byte-identical Linux x86-64 executables, static libraries, headers and WASM
modules on the same toolchain. The Linux executable linked only to libc
and libm. A WASM stress run split 100,000 statements, accepted a 100 MiB
workload, rejected one extra byte and analyzed the next query successfully.

## Reproduction

Start with the [build and verification recipes](README.md#verification).
The WASM comparison defaults to the package in the checkout. Given the
0.9.2 commit locally, these commands select its bindings without changing
the checkout. Use a disk-backed temporary directory.

```sh
ref="$(mktemp -d "$TMPDIR/flowscope-reference.XXXXXXXX")"
for file in package.json flowscope_wasm.js flowscope_wasm_bg.wasm; do
  git show "dd5cbb64:packages/core/wasm/$file" > "$ref/$file"
done
just parity-blood-wasm --rust-dir "$ref" --repeats 20 --report "$ref/fixtures.jsonl"
```

The [differential runner](differential/README.md) documents external inputs,
trace generation, native replay and the strict self-test. The self-test
matched all 3,795 cases in exact order on two fresh Rust 0.9.2 instances.
The [compatibility notes](README.md#compatibility-limits) cover other known
limits, including statement-relative alias edits.
