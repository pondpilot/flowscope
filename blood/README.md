# FlowScope core in Blood

This is an opt-in implementation of [flowscope-core](../crates/flowscope-core).
The engine runs entirely in Blood. The same package builds a native JSON
executable, an embeddable C library and a standalone WebAssembly module.
The Rust engine remains the default for the published CLI, npm package and app.
Export formats belong to the separate Rust export crate.

## Build and run

Follow [Blood's installation instructions](https://github.com/anomalyco/blood#get-started).
The [manifest](package.blood) pins Blood 0.0.23, and [package.lock](package.lock)
pins the upstream Blood regex library. Linux builds need Clang 16 or newer.
WebAssembly builds also need `wasm-ld` on the path or its absolute path
in `BLOOD_WASM_LD`. From the repository root, run the following commands.

```sh
export PATH="$HOME/.blood/bin:$PATH"
(cd blood && blood version)
just build-blood
printf '%s\n' '{"sql":"SELECT id FROM users","dialect":"postgres"}' | ./blood/flowscope
printf '%s\n' '{"sql":"SELECT * FROM users"}' | ./blood/flowscope extract-tables
```

The executable reads one UTF-8 JSON object from stdin and writes one response
to stdout. The default operation is `analyze`. Use the same camelCase fields
as the [TypeScript API](../packages/core/src/types.ts). Spans are half-open
UTF-8 byte ranges by default. Set `"encoding":"utf16"` on JSON requests for
JavaScript cursor positions and spans. Analysis accepts up to 10 MiB per SQL
source and 100 MiB of SQL across the workload. When hosting a service, bound
the raw input before decoding JSON as well.

| Operation | CLI command | Input | Result |
| --- | --- | --- | --- |
| 0 | `analyze` | `AnalyzeRequest` | Graph, statements, issues, summary and optional resolved schema |
| 1 | `completion-context` | `CompletionRequest` | Scope and token at `cursorOffset` |
| 2 | `completion-items` | `CompletionRequest` | Ranked suggestions and replacement spans |
| 3 | `split` | `StatementSplitRequest` | Statement spans |
| 4 | `extract-tables` | SQL and optional dialect | Table names or a parse error |

## Run the web app

With the Yarn workspace dependencies installed, run this from the repository root.

```sh
just dev-blood --host 127.0.0.1 --port 5173 --strictPort
```

Open [localhost:5173](http://localhost:5173/) and click **Lineage** to analyze
the example project. The **Blood** badge identifies the local engine. The
editor and analysis worker load Blood for SQL operations and use a separate
IndexedDB analysis cache. Projects and preferences stay shared with the
ordinary app on the same origin. The first export loads the existing Rust
formatters. The default `just dev` and production build still use Rust.

## Compare performance

`just bench-blood` runs both release libraries and both WebAssembly adapters
on the same inputs. See the [benchmark notes](benchmark/README.md) for the
workloads, timings and how to save the individual samples.

## JavaScript and WebAssembly

Build with `just build-blood-wasm`. Ship [wasm.mjs](wasm.mjs) beside the
generated `flowscope.wasm`. In a browser or module worker, `await init()`
loads the sibling file. An explicit URL, response, byte buffer or compiled
module also works. In Node, read the file directly.

```js
import { readFile } from 'node:fs/promises';
import { initSync, analyze_sql_json } from './blood/wasm.mjs';

const bytes = await readFile('./blood/flowscope.wasm');
initSync({ module: bytes });
const result = JSON.parse(analyze_sql_json(JSON.stringify({
  sql: 'SELECT id FROM users',
  dialect: 'postgres',
  encoding: 'utf16',
})));
console.log(result.summary);
```

The other JSON entry points are `completion_context_json`, `completion_items_json`
and `split_statements_json`. The legacy `analyze_sql(sql)` takes raw SQL,
returns table names as JSON and throws a string on a parse failure. The scalar
WASM build has no imports or WASI dependency. Each worker can instantiate its
own copy from the same compiled `WebAssembly.Module`.

## Native embedding

`just build-blood-lib` generates `blood/libflowscope.a` and `blood/flowscope.h`
on Linux and ARM64 macOS. The [C host test](embedding.test.c) shows the
complete thread and buffer lifecycle.

1. Call `blood_thread_enter()` once per calling thread and check for zero.
2. Call `flowscope_request(operation, now_ns, input, input_len, output, output_len)`.
   Supply Unix time in nanoseconds for resolved schema timestamps. Keep the input
   immutable and the output exclusive. The two buffers must be disjoint.
3. Check `blood_last_trap_code()` after each call. A refused call returns zero.
   Read `blood_last_trap_msg()` on the same thread. SQL errors arrive in JSON.
4. The returned byte count excludes any terminator. If the buffer is too short
   it remains untouched. Retry with that many bytes and the same timestamp.
   The caller owns both buffers. No input or output pointer survives the call.
5. Call `blood_thread_leave()` before the thread exits.

The native recipes use `BLOOD_CPU=generic`. Cross-build from this directory with
the matching target tools and SDK. Give each target a separate output
directory when building several libraries. For example, on a Unix shell use

```sh
target=linux-arm64  # or macos-arm64
out="$(mktemp -d "$TMPDIR/flowscope-$target.XXXXXXXX")"
BLOOD_CPU=generic blood build flowscope --target "$target" --release \
  --emit staticlib --emit-header "$out/flowscope.h" -o "$out/libflowscope.a"
```

Blood 0.0.23 supports a DLL on Windows. With the Windows SDK and MSVC linker
available in Developer PowerShell, use

```powershell
$env:BLOOD_CPU = "generic"
blood build flowscope --target windows-x64 --release --emit cdylib --emit-header flowscope.h -o flowscope.dll
```

Blood 0.0.23 rejects static libraries for Intel macOS and Android. For
Android ARM64, use a shared library with `--target android-arm64 --emit cdylib`
and an Android NDK with API 28 support. For iOS ARM64, use Xcode's iPhoneOS
SDK and `--target ios-arm64 --emit staticlib`. These mobile targets still need
build and runtime verification.

The [native replay host](differential/README.md#native-host-replay) also runs
the full request corpus on targets without a JavaScript runtime.

## Engine layout

[model.blood](model.blood) defines the public types. [api.blood](api.blood)
validates JSON, handles encoding and dispatches operations. Typed Blood callers
can use `analyze(request)` with a clock, or `analyze_at(request, now_ns)`
without host services. The typed APIs use UTF-8 byte offsets.

- [lexer](lexer/), [validation](validation/) and [extractors](extractors/)
  implement dialect handling, parsing and table extraction. `parse_sql` and
  `parse_sql_with_dialect` return validated token ranges with the accepted
  grammar and source span. Consumers of Rust's `sqlparser` AST need adaptation.
- [pipeline](pipeline/) renders templates, recovers valid statements, collects
  schema definitions and builds lineage. The catalog and producer history span
  the workload. SELECT scopes, aliases and CTEs belong to a single statement.
- [graph](graph/) merges statement graphs. [ids](ids/) follows Rust's target
  word size when computing IDs. Compare native results with native Rust and
  WASM with WASM when IDs include statement indices or optional fields.
- [linter](linter/) dispatches the rule families. [completion](completion/) and
  [items](items/) resolve the editor context and rank suggestions.

## Verification

See the [verification record](PARITY.md) for reference versions, test counts,
remaining differences and the host platforms exercised.

```sh
just check-blood
just test-blood --engine native --guard
just test-blood-hosts
just test-blood-browser
just test-blood-ts
just test-blood-harness
just parity-blood
just parity-blood-wasm --repeats 20
```

Use Node 18.3+ for the test tools. The browser check uses Chromium or the
compatible executable named by `CHROME_BIN`. It loads the explicit WASM URL
on the page and resolves the default URL inside a module worker.
The TypeScript check uses the existing package
with its WASM import redirected to Blood for the test process. It exercises
the public types, JSON schemas, graph helpers, editor offsets and patch edits.
The comparison suites also use the repository's Rust toolchain or the
matching Rust WASM build.

To verify a standalone host, run `just test-blood-portable` with Node and
[uv](https://docs.astral.sh/uv/) installed. This optional test uses a pinned
Wasmtime package with SIMD, threads and other optional features disabled.
It compares the five APIs byte for byte against Node using a fixed clock and
different initial output buffer sizes. The WASM module must have zero imports.
Supply `--requests PATH` or `--sqlfluff PATH` to append more inputs.

- The [native runner](parity/README.md) executes the original integration test
  assertions through the Blood executable. It reports Rust-only tests separately.
- The [WASM runner](differential/README.md) compares complete responses over
  fixtures, options, multi-file workloads and recorded integration requests.
- The [unit corpus](unit-corpus/README.md) replays requests captured from Rust
  unit tests. This measures observable behavior and does not execute private
  Rust assertions against Blood.

For an additional dialect corpus, point the WASM runner at a local SQLFluff
checkout. The first command checks analysis and splitting. The second
compares lint findings and suggested edits on the same complete files.

```sh
just parity-blood-wasm --sqlfluff "$SQLFLUFF_CHECKOUT"
just parity-blood-wasm --sqlfluff "$SQLFLUFF_CHECKOUT" --sqlfluff-lint --repeats 0
```

## Compatibility limits

The adapter targets the FlowScope 0.9.2 API, including the
[trailing SQL Server GO fix](https://github.com/pondpilot/flowscope/commit/077a79f5).
The WASM comparison uses the checked-in Rust package by default. To compare
with another release, pass `--rust-dir` with its bindings and binary. Both
replay tools print the selected binary hashes.

Full equality remains a migration gate. The differential command returns
nonzero for unresolved differences, including the following cases.

- Rust can assign IDs to parallel edges in a different order after hiding
  CTEs. The comparison requires a complete matching Rust response before
  accepting a variant, even when every edge property except the ID matches.
- Some [convention](lint_cv/README.md) and [layout](lint_lt/README.md) fixes
  would damage the SQL if applied at the reference offsets. Blood uses the
  original source or omits the edit. This also affects ST08 and ST09 when
  preceding statements or parser retries shift a predicate or projection.
- AL05 preserves SQLite single-quoted alias references. For escaped names
  in BigQuery and ClickHouse, Blood recognizes an existing `AS` and keeps
  the full quoted identifier intact. Removing a comma during recovery can
  also shift AL01 and AL09 in Rust.
- Some malformed statements, including PostgreSQL `SET AUTHORIZATION DEFAULT`
  and MySQL `FLUSH RELAY LOGS FOR CHANNEL`, trap in the Rust 0.9.2 WASM
  build. Blood reports parse errors. The template parser also limits nesting
  and returns a diagnostic on excessive recursion.

Review suggested fixes before applying them. The Rust core API uses
statement-relative edit offsets for AL01 and AL02 even though their finding
spans are document-relative. Blood preserves that convention. For raw UTF-8
SQL, add the statement's start byte to those edit offsets before applying
them to the complete document.
The [TypeScript consumer test](consumer.test.ts) demonstrates this with a
Unicode prefix and a leading comment.
