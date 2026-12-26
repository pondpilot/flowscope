# Working on FlowScope

This file applies to the whole repository. Follow local conventions and keep
changes focused. The [contributing guide](CONTRIBUTING.md) covers setup.

## Workspace

- [workspace.blood](workspace.blood) pins the compiler for both packages.
  [package.lock](package.lock) records the dependency revisions and hashes.
- [blood/](blood/README.md) is the analysis, lint, fix, completion and export
  engine. Native code and WebAssembly use the same implementation.
- [cli/](cli/README.md) owns argument handling, files, live metadata, and the
  loopback HTTP server. Keep dynamic client bindings and embedded data in
  `cli/native/`. Ordinary SQL analysis must work without database drivers.
- [packages/core/](packages/core/README.md) is the public TypeScript package.
  The checked-in JavaScript adapter lives in `wasm/` next to its generated
  binary. The [React workspace](packages/react/) is private.
- [app/](app/) is the Vite application shared by the hosted and embedded UI.
  Preserve the app license when distributing the bundled assets.
- [tests/fixtures/](tests/fixtures/) supplies shared SQL inputs. The optional
  Rust comparisons use a fixed Git revision through [blood/reference.mjs](blood/reference.mjs).
  Keep them independent of production builds, CI and release requirements.

## Commands

Use `just` from the repository root, Yarn Classic for TypeScript workspaces
and `uv` for Python scripts. Run `just --list` for the current recipes.

| Command | Purpose |
| --- | --- |
| `just install` | Fetch Blood packages and install the frozen Yarn dependency tree |
| `just dev` | Build WebAssembly and run Vite |
| `just build` | Build WASM, both TS packages, the app and the release CLI in order |
| `just build-blood-lib` | Generate the native library and C header |
| `just cli --help` | Run the development CLI with embedded UI |
| `just test-blood -k 'substring'` | Filter the Blood tests |
| `just test-cli` | Test the release CLI and real HTTP server |
| `just test-integration` | Also exercise all four native database clients against test catalogs |
| `just test-ts` | Run core, React and app tests |
| `just check-schema` | Validate requests, responses, declarations and the type generator |
| `just fmt` | Apply Prettier to TypeScript, JavaScript and JSON |
| `just check` | Check generated files, formatting, linters, types, schema and tests |
| `just ci` | Also exercise C, Chromium, Wasmtime and the isolated npm tarball |

Build dependencies and the opt-in database environment are documented in
[docs/workspace-structure.md](docs/workspace-structure.md). Never point
integration tests at a production catalog.

## Implementation and testing

- Use focused Blood modules and explicit effects. Keep source ranges in
  half-open UTF-8 byte offsets inside the engine. Convert UTF-16 at the API
  boundary. Preserve comments and template ranges when planning edits.
- Report recoverable diagnostics through `Issue`. Validate the public JSON
  and C boundaries as well as the typed Blood path when changing an API.
- Edit [docs/api_schema.json](docs/api_schema.json) for analysis contract
  changes, update the Blood implementation, and run `just update-schema`.
  Keep [packages/core/src/generated/](packages/core/src/generated/) generated.
- Use strict TypeScript, ESM, single quotes and the repository Prettier config.
  Use `.js` extensions on relative imports emitted in the public ESM package.
- Add focused regression tests and exercise the relevant real consumer. For
  complex changes include representative integration cases. Keep fixture
  changes separate from intentional differences with the frozen reference.
- Update user-facing documentation and [CHANGELOG.md](CHANGELOG.md) for
  changes to behavior. Follow [docs/publishing.md](docs/publishing.md) for
  versioning and releases. Publish only with explicit authorization.
