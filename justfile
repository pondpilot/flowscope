set shell := ["bash", "-c"]

default:
    @just --list

# One dependency graph for the public package, app and standalone CLI.
build: build-cli

build-wasm:
    node scripts/build-wasm.mjs

build-ts: build-wasm
    yarn build:ts

build-app: build-ts
    yarn workspace @pondpilot/flowscope-app build

embed-web: build-app
    node scripts/embed-web.mjs

build-cli: embed-web
    BLOOD_CPU=generic blood build flowscope_cli.main --release -o cli/flowscope

build-cli-debug: embed-web
    blood build flowscope_cli.main -o cli/flowscope

install-cli: build-cli
    install -Dm755 cli/flowscope "${PREFIX:-$HOME/.local}/bin/flowscope"

[positional-arguments]
cli *ARGS: build-cli-debug
    ./cli/flowscope "$@"

[positional-arguments]
cli-release *ARGS: build-cli
    ./cli/flowscope "$@"

[positional-arguments]
dev *ARGS: build-wasm
    cd app && yarn dev "$@"

alias run := dev
alias dev-blood := dev
alias build-blood-wasm := build-wasm
alias build-cli-serve := build-cli
alias build-cli-serve-debug := build-cli-debug
alias test-cli-serve := test-cli
alias test-wasm-browser := test-blood-browser

# Standalone JSON processor and embeddable library.
build-blood:
    BLOOD_CPU=generic blood build flowscope.main --release -o blood/flowscope

build-blood-lib:
    BLOOD_CPU=generic blood build flowscope --release --emit staticlib --emit-header blood/flowscope.h -o blood/libflowscope.a

check-blood:
    blood check
    blood lint

[positional-arguments]
test-blood *ARGS:
    blood test --all-reaching "$@"

# Run the same binary users receive, including its embedded UI.
test-cli: build-cli
    node --test cli/tests/*.test.mjs

# Include real driver probes. Supply disposable PostgreSQL and MySQL catalogs.
test-integration: build-cli
    : "${FLOWSCOPE_TEST_POSTGRES_URL:?Set the PostgreSQL test URL}" "${FLOWSCOPE_TEST_MYSQL_URL:?Set the MySQL test URL}"
    FLOWSCOPE_TEST_DATABASES=1 node --test cli/tests/*.test.mjs

test-ts: build-ts
    yarn test:ts

test-core: build-ts
    yarn workspace @pondpilot/flowscope-core test

test: test-blood test-ts test-blood-ts test-cli

check-schema: build-wasm
    yarn check:schema

generate-ts-types:
    node scripts/generate_ts_api_types.mjs

update-schema: generate-ts-types
    node blood/hints/generate.mjs
    node blood/export/generate.mjs

check-generated:
    node scripts/generate_ts_api_types.mjs --check
    node blood/hints/generate.mjs --check
    node blood/export/generate.mjs --check

typecheck: build-ts
    yarn workspaces run typecheck

lint-ts: build-ts
    yarn workspaces run lint

lint: check-blood lint-ts

lint-fix:
    yarn workspaces run lint:fix

fmt:
    yarn prettier:write

fmt-check:
    yarn prettier

alias fmt-ts := fmt
alias fmt-check-ts := fmt-check

coverage-ts: build-ts
    yarn workspace @pondpilot/flowscope-app test:coverage

validate-codecov:
    curl --fail --show-error --silent --retry 3 --retry-all-errors --max-time 30 --data-binary @codecov.yml https://codecov.io/validate

check: check-generated fmt-check lint typecheck check-schema test

pack-core: build-ts
    node scripts/pack-core.mjs

ci: check test-blood-hosts test-blood-browser test-blood-portable pack-core
    node --test scripts/pages-preview.test.mjs

alias check-all := ci
alias pre-release := ci

install:
    blood pkg fetch
    yarn install --frozen-lockfile

install-hooks:
    prek install

setup: install install-hooks build

clean:
    rm -rf packages/core/dist packages/react/dist app/dist
    rm -f cli/flowscope cli/flowscope.exe cli/native/web.inc blood/flowscope blood/libflowscope.a blood/flowscope.h packages/core/wasm/flowscope_wasm_bg.wasm packages/core/wasm/NOTICE.txt

deploy: build-app
    wrangler pages deploy app/dist --project-name flowscope-app

# Verify the JSON boundary from independent WebAssembly and native hosts.
test-blood-hosts: build-wasm build-blood-lib
    #!/usr/bin/env bash
    set -euo pipefail
    node --test blood/wasm.test.mjs
    work="$(mktemp -d "${TMPDIR:-$PWD}/flowscope-embed.XXXXXXXX")"
    trap 'rm -rf "$work"' EXIT
    "${CC:-clang}" -std=c11 -Wall -Wextra -Werror -pthread blood/embedding.test.c blood/libflowscope.a -lm -ldl -o "$work/embedding"
    "$work/embedding"
    "${CC:-clang}" -std=c11 -Wall -Wextra -Werror -pthread -Iblood blood/differential/native_host.c blood/libflowscope.a -lm -ldl -o "$work/replay"
    node blood/differential/portable.mjs --native | "$work/replay" > /dev/null

test-blood-browser: build-wasm
    node scripts/test_wasm_browser.mjs

# Replay the JavaScript adapter's requests on a standalone scalar WASM host.
[positional-arguments]
test-blood-portable *ARGS: build-wasm
    set -o pipefail; node blood/differential/portable.mjs "$@" | uv run --script blood/differential/wasmtime_host.py

test-blood-ts: build-ts
    yarn tsc --noEmit --strict --skipLibCheck --moduleResolution bundler --module esnext --target es2020 --resolveJsonModule blood/consumer.test.ts blood/vitest.config.mts
    yarn vitest run --config blood/vitest.config.mts --pool=threads --poolOptions.threads.singleThread=true

# Optional comparisons against the frozen Rust reference. No default build,
# test, CI or release recipe requires the reference or its toolchain.
test-blood-harness:
    node --test blood/{parity,differential,unit-corpus}/*.test.mjs

[positional-arguments]
parity-blood *ARGS: build-blood
    node blood/parity/run.mjs blood/flowscope "$@"

[positional-arguments]
parity-cli *ARGS: build-cli
    node blood/parity/cli.mjs "$@"

[positional-arguments]
parity-blood-wasm *ARGS: build-wasm
    node blood/differential/run.mjs "$@"

[positional-arguments]
bench-blood *ARGS: build-wasm build-blood-lib
    node blood/benchmark/run.mjs "$@"

# Measure the release engine, CLI and WASM against the same PostgreSQL inputs.
[positional-arguments]
bench-sql *ARGS: build-cli
    uv run --no-project --python 3.13 python blood/benchmark/sql/run.py "$@"

[positional-arguments]
bench-compare old new:
    uv run --no-project --python 3.13 python blood/benchmark/sql/report.py compare "$@"

# Regenerate the README chart from the versioned benchmark report.
bench-chart:
    uv run --no-project --python 3.13 python blood/benchmark/sql/report.py chart

test-bench-sql:
    uv run --no-project --python 3.13 python blood/benchmark/sql/test_report.py

# Compare the native parser with the SQLGlot and SQLFluff fixture trees.
[positional-arguments]
dialect-parity *ARGS: build-blood
    uv run scripts/dialect-parity.py "$@"

# Exercise the fixture readers and result comparisons without external checkouts.
test-parity-tools:
    uv run scripts/test_dialect_parity.py
    uv run scripts/test_sqlfluff_parity_report.py
    uv run scripts/test_sqlfluff_diagnostics.py

# Export SQLFluff top-level statements independently of FlowScope's splitter.
[positional-arguments]
sqlfluff-statements *ARGS:
    uv run scripts/sqlfluff-statements.py "$@"

# Check SQLGlot function coverage and optional cursor edits on upstream inputs.
[positional-arguments]
completion-parity *ARGS: build-blood
    uv run --script blood/hints/measure.py "$@"

# Compare CLI verdicts and exact fixes with SQLFluff's standard rule fixtures.
[positional-arguments]
sqlfluff-parity *ARGS:
    uv run scripts/sqlfluff-parity-report.py "$@"

# Verify fixture expectations and compare every diagnostic with live SQLFluff.
[positional-arguments]
sqlfluff-diagnostics *ARGS:
    uv run scripts/sqlfluff-diagnostics.py "$@"

# Compare FlowScope vs SQLFluff lint/fix behavior on a real SQL corpus
sql-corpus-parity SQL_DIR="" SQLFLUFF_BIN="" DIALECT="postgres":
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "{{SQL_DIR}}" ]; then
        sql_dir="{{SQL_DIR}}"
    elif [ -n "${SQL_DIR:-}" ]; then
        sql_dir="$SQL_DIR"
    else
        echo "Usage: just sql-corpus-parity /path/to/sql-dir /path/to/sqlfluff"
        echo "  or:  SQL_DIR=/path/to/sql-dir SQLFLUFF_BIN=/path/to/sqlfluff just sql-corpus-parity"
        exit 1
    fi
    if [ -n "{{SQLFLUFF_BIN}}" ]; then
        sqlfluff_bin="{{SQLFLUFF_BIN}}"
    elif [ -n "${SQLFLUFF_BIN:-}" ]; then
        sqlfluff_bin="$SQLFLUFF_BIN"
    elif [ -n "${SQLFLUFF_DIR:-}" ] && [ -x "${SQLFLUFF_DIR}/.venv/bin/sqlfluff" ]; then
        sqlfluff_bin="${SQLFLUFF_DIR}/.venv/bin/sqlfluff"
    else
        echo "SQLFluff binary not found."
        echo "Provide it explicitly:"
        echo "  just sql-corpus-parity /path/to/sql-dir /path/to/sqlfluff"
        echo "or set SQLFLUFF_BIN=/path/to/sqlfluff"
        echo "or set SQLFLUFF_DIR with a .venv/bin/sqlfluff binary."
        exit 1
    fi
    uv run --no-project python scripts/sql-corpus-parity-report.py \
        --sql-dir "$sql_dir" \
        --sqlfluff-bin "$sqlfluff_bin" \
        --dialect "{{DIALECT}}"

# LT02-only corpus parity workbench (indentation engine project)
lt02-corpus-parity SQL_DIR="" SQLFLUFF_BIN="" DIALECT="postgres" JSON_OUTPUT="":
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -n "{{SQL_DIR}}" ]; then
        sql_dir="{{SQL_DIR}}"
    elif [ -n "${SQL_DIR:-}" ]; then
        sql_dir="$SQL_DIR"
    else
        echo "Usage: just lt02-corpus-parity /path/to/sql-dir /path/to/sqlfluff"
        echo "  or:  SQL_DIR=/path/to/sql-dir SQLFLUFF_BIN=/path/to/sqlfluff just lt02-corpus-parity"
        exit 1
    fi
    if [ -n "{{SQLFLUFF_BIN}}" ]; then
        sqlfluff_bin="{{SQLFLUFF_BIN}}"
    elif [ -n "${SQLFLUFF_BIN:-}" ]; then
        sqlfluff_bin="$SQLFLUFF_BIN"
    elif [ -n "${SQLFLUFF_DIR:-}" ] && [ -x "${SQLFLUFF_DIR}/.venv/bin/sqlfluff" ]; then
        sqlfluff_bin="${SQLFLUFF_DIR}/.venv/bin/sqlfluff"
    else
        echo "SQLFluff binary not found."
        echo "Provide it explicitly:"
        echo "  just lt02-corpus-parity /path/to/sql-dir /path/to/sqlfluff"
        echo "or set SQLFLUFF_BIN=/path/to/sqlfluff"
        echo "or set SQLFLUFF_DIR with a .venv/bin/sqlfluff binary."
        exit 1
    fi
    if [ -n "{{JSON_OUTPUT}}" ]; then
        json_output="{{JSON_OUTPUT}}"
    elif [ -n "${JSON_OUTPUT:-}" ]; then
        json_output="$JSON_OUTPUT"
    else
        json_output=""
    fi
    if [ -n "$json_output" ]; then
        uv run --no-project python scripts/lt02-indent-parity-workbench.py \
            --sql-dir "$sql_dir" \
            --sqlfluff-bin "$sqlfluff_bin" \
            --dialect "{{DIALECT}}" \
            --json-output "$json_output"
    else
        uv run --no-project python scripts/lt02-indent-parity-workbench.py \
            --sql-dir "$sql_dir" \
            --sqlfluff-bin "$sqlfluff_bin" \
            --dialect "{{DIALECT}}"
    fi
