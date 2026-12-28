# FlowScope Studio

The official web interface for FlowScope. This application demonstrates the full capabilities of the client-side SQL lineage engine.

## Features

- **Interactive Lineage Graph:** Visualize table and column dependencies.
- **Multi-File Workspace:** Manage multiple SQL files and analyze cross-file dependencies.
- **Schema Editor:** Define table schemas to enable advanced analysis features like wildcard expansion and column validation.
- The editor offers completions for [38 SQL dialects](../docs/dialect-coverage.md). The Issues panel shows diagnostics from [81 lint rules](../docs/linter-architecture.md).
- **Local Analysis:** SQL lineage analysis runs locally in the browser via WebAssembly.
- **Opt-in Librarian:** After you configure an AI provider and submit a question, Librarian sends the active SQL snippet, formatted lineage, relevant PDF text excerpts and citations, recent chat history, and the question to that provider.

## Development

Install the [workspace prerequisites](../docs/workspace-structure.md#prerequisites)
and run these commands from the repository root.

```sh
just install
just dev
```

The recipe builds the Blood module and starts Vite on
[localhost:3000](http://localhost:3000/) by default. Restart it after engine
changes. Run `just build-app` for production assets or `just build-cli` to
embed them in the standalone binary.

### Architecture

[The public package](../packages/core/README.md) owns the JavaScript adapter
and its sibling WebAssembly binary. Vite emits a single hashed module in
production. The browser and the analysis worker use the same module for
analysis, editor operations and reports. The build also copies the engine
notices and app license. The CLI serves the same assets from its embedded
archive.

The default editor, Dagre graph, and analysis worker are startup features.
Non-default analysis tabs, ELK layout, Librarian, share dialogs, PNG export,
PDF parsing, and local embeddings load on first use. Keep optional heavyweight
features behind an interaction-driven dynamic import rather than adding them to
the startup graph.

Production builds run `yarn check:bundle` automatically. The checker reads the
Vite manifest so only the entry and its static imports count toward startup;
dynamic feature chunks remain subject to the per-chunk and total budgets.
Thresholds live in `bundle-budgets.json`:

| Budget                     |                        Threshold |
| -------------------------- | -------------------------------: |
| Emitted WASM               |    exactly 1 file, at most 9 MiB |
| Entry/startup JavaScript   |  at most 3 MiB raw, 600 KiB gzip |
| Startup CSS                | at most 128 KiB raw, 24 KiB gzip |
| Any async JavaScript chunk |                 at most 2.25 MiB |
| All JavaScript             |                    at most 8 MiB |
| Entire `dist`              |                   at most 18 MiB |

Run the checker and its focused tests with:

```bash
yarn check:bundle
yarn test:bundle-budget
```

- **State Management:** Zustand
- **UI Components:** React Flow (graph), CodeMirror (editor), Tailwind CSS

## License

Released under the O'Saasy License. See `LICENSE` for details.
