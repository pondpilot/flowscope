# FlowScope CLI

Command-line interface for the FlowScope SQL lineage analyzer.

## Features

- **Multi-File Analysis**: Analyze single or multiple SQL files, or pipe input from stdin.
- **Dialect Support**: Supports all FlowScope dialects (PostgreSQL, Snowflake, BigQuery, Generic, etc.).
- **Schema Awareness**: Load DDL files to enable precise column-level lineage and validation.
- **Multiple Output Formats**:
  - `table`: Human-readable text summary (default).
  - `json`: Structured JSON output for programmatic integration.
  - `mermaid`: Generate Mermaid diagrams for visualization.
  - `sql`: DuckDB SQL export (DDL + INSERT statements).
  - `csv`: ZIP archive with CSV exports for scripts, tables, mappings, and issues.
  - `xlsx`: Excel workbook with summary and lineage sheets.
  - `html`: HTML report with diagrams rendered by Mermaid from jsDelivr.
  - `duckdb`: Database file (requires the DuckDB shared library).
  - `dali`: Dali JSON with SQL source.
- **View Modes**:
  - `table`: Table-level lineage (default).
  - `column`: Detailed column-level data flow.
  - `script`: File-level dependencies.
  - `hybrid`: Combined view of scripts and tables.
  - `all`: All Mermaid views.

## Installation

### Prebuilt binaries

For releases that include prebuilt binaries, download an archive from
[GitHub Releases](https://github.com/pondpilot/flowscope/releases) for one of these targets:

| System | Target | Archive |
| --- | --- | --- |
| Linux x86_64 | `x86_64-unknown-linux-gnu` | `.tar.gz` |
| Linux aarch64 | `aarch64-unknown-linux-gnu` | `.tar.gz` |
| macOS Intel | `x86_64-apple-darwin` | `.tar.gz` |
| macOS Apple Silicon | `aarch64-apple-darwin` | `.tar.gz` |
| Windows x86_64 | `x86_64-pc-windows-msvc` | `.zip` |

Archive names follow `flowscope-v<version>-<target>.<extension>`. Download the matching
`<archive>.sha256` file, then verify it before extracting the `flowscope` executable
(`flowscope.exe` on Windows). On Linux, for example:

```bash
TAG=vX.Y.Z # Replace with a release tag that includes binaries.
ARCHIVE="flowscope-${TAG}-x86_64-unknown-linux-gnu.tar.gz"
sha256sum --check "${ARCHIVE}.sha256"
tar -xzf "$ARCHIVE"
./flowscope --version
```

The release also includes a `flowscope-v<version>-SHA256SUMS` manifest for all five archives.
Build provenance is available through [GitHub artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)
and can be verified with `gh attestation verify <archive> --repo pondpilot/flowscope`.
Linux binaries target glibc 2.31 or later. Blood builds include the local
web server, the app and its [license](../app/LICENSE).

### Build from source

Install the [prerequisites](../CONTRIBUTING.md#setup), then run from the
repository root.

```sh
just install
just build-cli
./cli/flowscope --version
just install-cli
```

`just install-cli` installs to `$HOME/.local/bin` by default. Override
`PREFIX` to install under another prefix. On Windows use the built
`flowscope.exe` directly. Rebuild with `just build-cli` after UI changes.
The build embeds the generated assets and their license into the binary.

## Usage

```bash
# Analyze a single file
flowscope query.sql

# Analyze multiple files with a specific dialect
flowscope -d snowflake etl/*.sql

# Analyze from stdin
cat query.sql | flowscope

# Generate a Mermaid diagram
flowscope -f mermaid -v column query.sql > lineage.mmd
```

## Options

Run `flowscope --help` for the current flags and [dialects](../docs/dialect-coverage.md).
The defaults are `-d generic`, `-f table` and `-v table`. Use `-q` to suppress
progress, `-c` to compact JSON and `-o` to choose the output path. Text is
written to stdout by default. CSV, XLSX and DuckDB exports use a generated
filename if `-o` is omitted. `--project-name` sets the base name and
`--export-schema` selects the schema in SQL output.

Analysis and linting return 0 on success and 1 for analysis errors or lint
violations. Invalid arguments return 2. Operational errors such as unreadable
files and missing client libraries return 66.

## Examples

### Lint and Auto-fix

```bash
# Lint SQL files
flowscope --lint queries/*.sql

# Lint every .sql file under a directory (recursive)
flowscope --lint ./queries

# Lint with a fixed worker count
flowscope --lint --jobs 8 ./queries

# Include files ignored by `.gitignore`
flowscope --lint --no-respect-gitignore ./queries

# Apply supported auto-fixes, then report remaining violations
flowscope --lint --fix queries/*.sql

# On slow storage, sync each affected directory once per batch
flowscope --lint --fix --batch-directory-sync --jobs 8 ./queries

# Include unsafe patch fixes
flowscope --lint --fix --unsafe-fixes queries/*.sql

# Opt into structural rewrites, including CTE extraction
flowscope --lint --fix --unsafe-fixes --legacy-ast-fixes queries/*.sql

# Show detailed skipped/blocked fix candidate stats
flowscope --lint --fix --show-fixes queries/*.sql

# Exclude specific lint rules
flowscope --lint --exclude-rules LINT_AM_001,LINT_ST_001 queries/*.sql

# Run the core group and layout rules, except line length
flowscope --lint -d trino --rules 'core,layout.*' --exclude-rules LT05 queries/*.sql

# Prefer explicit aliases on tables
flowscope --lint -d postgres --rules AL01 --rule-configs '{"AL01":{"aliasing":"explicit"}}' query.sql

# Treat template markers inside string literals as ordinary text
flowscope --lint --template raw query.sql
```

`--rules` and `--exclude-rules` accept comma-separated codes, SQLFluff
names, groups, legacy aliases and glob patterns. Quote globs in the shell.
Exclusions take precedence. The selection applies to both diagnostics and
edits. A selected rule still needs to apply to the dialect and meet its
[configuration requirements](../docs/linter-architecture.md).

`--fix` applies safe edits by default and writes changed files in place.
Safe mode protects comments and template regions, resolves conflicts,
then checks that each pass improves diagnostics. `--unsafe-fixes` permits
lower-confidence edits. The compatibility flag `--legacy-ast-fixes` enables
additional structural rewrites over validated SQL ranges. Rewriting a derived
table as a CTE requires `--unsafe-fixes`. Review the diff before committing.
`--show-fixes` reports blocked candidates. `--rule-configs` accepts a JSON
object of per-rule options and shared sections such as `core`, `indentation`,
`layout` and `templater`. Use `--template jinja` or `--template dbt` with
`--template-var name=value` to pass template variables.

For independent files, the CLI writes and syncs temporary files in parallel,
then replaces the originals in sorted path order. Where the OS and filesystem
support directory syncs, the default waits for the parent directory to sync
after **each replacement**. On filesystems with
expensive directory syncs, `--batch-directory-sync` lets the CLI replace up
to `--jobs` files (at most 32) before syncing each affected directory once.
Every changed file still gets its own data sync.

Each replacement is atomic. A multi-file fix can finish partway through.
With batching, a directory sync failure can leave the whole batch replaced,
and a crash can lose more recent renames. The CLI stops on an error and
still attempts to sync all directories it has changed. An abrupt termination
may leave temporary files next to the originals. Use `--jobs 1` to process
one file at a time.

Use `--fix-only` with `--lint --fix` to skip reporting and print fixed stdin
to stdout (or `-o`). This makes it easy to preview a change.

```sh
flowscope --lint --fix --fix-only < query.sql
```

### JSON Output

```bash
flowscope -f json -d postgres query.sql
```

### Mermaid Diagram with Schema

Load a schema DDL file to resolve wildcards and validate columns, then generate a column-level diagram:

```bash
flowscope -s schema.sql -f mermaid -v column query.sql
```

### CSV Archive Export

```bash
flowscope -f csv -o lineage.csv.zip query.sql
```

### Live Database Schema Introspection

The CLI loads native clients on demand. A normal analysis, a DDL file
(`-s schema.sql`) and the `sql` export work without any database library.
Install the library for the operation you need on the system loader path.

| Operation | Library | Linux | macOS | Windows |
| --- | --- | --- | --- | --- |
| PostgreSQL | libpq | `libpq.so.5` | `libpq.5.dylib` | `libpq.dll` |
| MySQL or MariaDB | MariaDB Connector/C | `libmariadb.so.3` | `libmariadb.3.dylib` | `libmariadb.dll` |
| SQLite | SQLite 3 | `libsqlite3.so.0` | `libsqlite3.dylib` | `sqlite3.dll` |
| `-f duckdb` | DuckDB | `libduckdb.so` | `libduckdb.dylib` | `duckdb.dll` |

`--metadata-url` takes precedence over `--schema`. PostgreSQL uses the
`public` schema by default, MySQL uses the connected database and SQLite
opens the named database read-only. `--metadata-schema` selects a different
PostgreSQL schema or MySQL database. Use a user with catalog read access.

```sh
flowscope -d postgres --metadata-url postgres://user@localhost/mydb query.sql
flowscope -d postgres --metadata-url postgresql://user@localhost/mydb --metadata-schema analytics query.sql
flowscope -d mysql --metadata-url mysql://user@localhost/mydb query.sql
flowscope -d mysql --metadata-url mariadb://user@localhost/mydb query.sql
flowscope -d sqlite --metadata-url sqlite:///path/to/database.db query.sql
flowscope -f duckdb -o report.duckdb query.sql
```

Avoid putting passwords in command arguments. Expanding a URL from an
environment variable still exposes it in process listings. Prefer a libpq
password file for PostgreSQL or local socket authentication where available.
MySQL URLs accept `socket`, `ssl-mode` and `ssl-ca`.

### dbt and Jinja Templating

FlowScope can preprocess SQL files that use Jinja or dbt-style templating before analysis. This enables lineage extraction from dbt models without running dbt itself.

```bash
# Analyze a dbt model with ref() and source() macros
flowscope --template dbt models/orders.sql

# Pass variables to templates
flowscope --template dbt --template-var target_schema=prod models/*.sql

# Plain Jinja templating (strict mode - undefined variables cause errors)
flowscope --template jinja --template-var env=production query.sql
```

**dbt mode** includes stub implementations of common macros:
- `ref('model')` / `ref('project', 'model')` - model references
- `source('schema', 'table')` - source table references
- `config(...)` - model configuration (returns empty string)
- `var('name')` / `var('name', 'default')` - variable access
- `is_incremental()` - always returns false for static analysis

Variables passed via `--template-var` are accessible in dbt mode through `var()` and in Jinja mode directly as template variables.

### Serve Mode (Embedded Web UI)

FlowScope can run as a local HTTP server serving the full web UI with a REST API backend. It listens on `127.0.0.1`. Supply SQL files, pipe SQL on stdin, or use `--watch`. The server loads the schema once at startup.

```bash
# Start server with watched SQL directories
flowscope --serve --watch ./sql --watch ./queries

# Use a custom port (default: 3000)
flowscope --serve --port 8080 --watch ./models

# Auto-open browser on startup
flowscope --serve --watch ./sql --open

# Combine with dialect and database schema
flowscope --serve --watch ./sql -d postgres --metadata-url postgres://user@localhost/db
```

**Server options:**

| Option | Description |
|--------|-------------|
| `--serve` | Start HTTP server with embedded web UI |
| `--port <PORT>` | Server port (default: 3000) |
| `--watch <DIR>` | Directory to watch for SQL files (repeatable) |
| `--open` | Open browser automatically on startup |

**REST API endpoints:**

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/health` | GET | Health check with version |
| `/api/analyze` | POST | Run lineage analysis |
| `/api/lint-fix` | POST | Apply lint auto-fixes with safe/unsafe options |
| `/api/completion` | POST | Get code completion items |
| `/api/split` | POST | Split SQL into statements |
| `/api/files` | GET | List watched files with content |
| `/api/schema` | GET | Get schema metadata |
| `/api/export/:format` | POST | Export JSON, Mermaid, HTML, CSV, XLSX or SQL |
| `/api/config` | GET | Server configuration |

The UI polls `/api/files`. Each request rescans the watched directories
for regular UTF-8 files ending in `.sql`. The scan skips symlinks and
unreadable files. It includes hidden and ignored directories, so choose
roots that contain only files you intend to expose to local clients.
If you specify `--watch`, positional files are ignored.

The server accepts request bodies up to 100 MiB. A scan includes up to
10,000 files and 100 MiB of SQL, with a maximum of 10 MiB per file.
Use `--port 0` to select a free port. If `--open` fails, open the printed
address manually. Stop the server with Ctrl+C.
