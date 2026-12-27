# Building and testing FlowScope

The [Blood workspace](../workspace.blood) contains the [engine](../blood/README.md)
and [CLI](../cli/README.md). Yarn Classic manages the public
[core package](../packages/core/README.md), the private [React components](../packages/react/)
and the [web app](../app/). Shared SQL inputs live in [tests/fixtures](../tests/fixtures/).

## Prerequisites

Install [Blood 0.0.23](https://github.com/anomalyco/blood/releases/tag/v0.0.23),
Clang, `wasm-ld` (from LLD), Node.js 24 with npm, Yarn 1, `just` and `uv`.
Linux builds need Clang 16 or newer. Set `BLOOD_WASM_LD` to the absolute
linker path if needed. The release build reserves a 4 MiB stack so deeply
nested SQL can return a recursion diagnostic. The browser build uses
the Binaryen optimizer installed by `just install` to reduce the final
module size. The browser check looks for
Chrome or Chromium and honors `CHROME_BIN`. Use a Bash shell for the root
recipes.

```sh
just install
just dev
```

`just install` resolves the locked Blood packages and installs Yarn dependencies.
Vite prints the web URL (normally [localhost:3000](http://localhost:3000/)).
Use `just dev --host 127.0.0.1 --port 5173 --strictPort` for a fixed port.
Restart the recipe after changes to Blood sources to rebuild the module.

## Build order

| Recipe | Result |
| --- | --- |
| `just build-wasm` | Scalar, import-free `packages/core/wasm/flowscope_wasm_bg.wasm` |
| `just build-ts` | WASM plus the TypeScript core and React packages |
| `just build-app` | Vite distribution in `app/dist/` |
| `just embed-web` | App and its license packaged in `cli/native/web.inc` |
| `just build` or `just build-cli` | Release CLI with embedded UI in `cli/flowscope` |
| `just build-blood-lib` | Native static library and C header on supported hosts |
| `just build-blood` | Standalone JSON request processor for analysis and testing |

Each recipe builds its prerequisites. The WASM binary and embedded assets are
generated locally and in CI. Commit the adapter, lockfiles and source changes.
Use `just update-schema` to refresh generated types, completion hints, export
constants and version metadata. `just check-generated` verifies them.

## Local checks

```sh
just test-blood -k 'schema'
just test-core
just test-cli
just check
just ci
```

`just check` verifies generated files, formatting, linting, types, schema
and tests. `just ci` also exercises the C library, Chromium, Wasmtime and
an offline install of the npm tarball. `just coverage-ts` measures the app.
GitHub Actions adds real databases, the CLI corpus benchmark and distribution
tests across five targets. See [publishing](publishing.md).

## Live database tests

Install the [client libraries](../cli/README.md#live-database-schema-introspection)
and the `sqlite3` and `duckdb` commands. Prepare disposable PostgreSQL and
MySQL or MariaDB databases. In each database create this table in the default
schema (`public` for PostgreSQL).

```sql
CREATE TABLE users (id INT PRIMARY KEY, note TEXT);
```

```sh
export FLOWSCOPE_TEST_POSTGRES_URL=postgres://user@localhost/flowscope_test
export FLOWSCOPE_TEST_MYSQL_URL=mysql://user@localhost/flowscope_test
just test-integration
```

With the same URLs, set `FLOWSCOPE_TEST_DATABASES=1` to include these tests
in `just ci`. Otherwise the database tests are skipped. The suite creates
temporary SQLite files and checks the DuckDB export in a separate process.

## Optional comparisons

[Compatibility testing](../blood/PARITY.md) and [benchmarks](../blood/benchmark/README.md)
use a frozen revision extracted from local Git history. Only the native
comparisons need Rust and Cargo. The product, GitHub Actions and releases
build from the Blood and TypeScript workspaces alone.
