# Architecture overview

[FlowScope](../blood/README.md) is a Blood library compiled for native
callers and WebAssembly. All analysis, linting, completion, splitting and
report formatting use that library. Neither consumer needs another engine.

```text
Web app / Node.js
    @pondpilot/flowscope-core
        JavaScript adapter → FlowScope WASM
CLI / embedded HTTP API
    flowscope_cli → FlowScope native library
C host
    flowscope_request / flowscope_export → FlowScope native library
```

## Analysis

The [pipeline](../blood/pipeline/) validates input size, renders configured
templates and works with dialect-specific tokens and validated statement
ranges. Scopes, aliases, projections and schema resolution feed a shared
lineage graph. A source can produce diagnostics and useful lineage together.
The [engine spec](core-engine-spec.md) covers the result and limits.

## Browser and Node.js

The [TypeScript package](../packages/core/README.md) owns the adapter,
binary and generated types. The adapter loads a single module per instance,
encodes UTF-8 JSON requests and copies binary reports out of WASM memory.
Workers can instantiate a shared compiled module independently. The private
React package consumes typed graph results. The app versions its analysis
cache independently of saved SQL projects.

## CLI and local server

The [CLI](../cli/README.md) owns files, stdin, arguments, output, optional
database clients and the local HTTP server. It calls typed Blood functions.
The server binds to loopback, serves the prebuilt app and handles API requests
in a worker pool. The app polls for watched SQL files. The web assets and
their license are embedded at build time.

## Contracts

[JSON Schema](api_schema.json) defines analysis requests and results. The
[TypeScript layer](api-types.md) adds typed editor and export APIs. The
[C host tests](../blood/embedding.test.c) exercise the native thread,
buffer and error conventions. See [build and test instructions](workspace-structure.md).
