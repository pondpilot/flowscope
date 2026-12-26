# Contributing to FlowScope

## Setup

Install [Blood 0.0.23](https://github.com/anomalyco/blood/releases/tag/v0.0.23),
Clang, `wasm-ld`, Node.js 24, Yarn Classic, [just](https://just.systems/)
and [uv](https://docs.astral.sh/uv/). The browser test uses Chromium or
Chrome. Set `CHROME_BIN` if the executable is outside the usual locations.

```sh
git clone https://github.com/pondpilot/flowscope.git
cd flowscope
just install
just build
just test
```

Use `just dev` to work on the web app. See the [workspace guide](docs/workspace-structure.md)
for individual builds, test databases and faster checks. To install the
optional Git hook, install [prek](https://prek.j178.dev/) and run `just install-hooks`.

## Making a change

1. Create a branch and reproduce the behavior with a small input.
2. Add a test next to the implementation. Put shared SQL in
   [tests/fixtures/](tests/fixtures/). Include integration coverage for changes
   to file handling, database access, the browser or the HTTP API.
3. Keep the public contract, [docs](docs/README.md) and changelog in sync.
   Update [the analysis schema](docs/api_schema.json) and run `just update-schema`
   when changing wire types. Review the generated diff.
4. Run `just fmt` and `just check`. For changes crossing the native or WASM
   boundary, also run `just ci`. Check [the comparison notes](blood/PARITY.md)
   if you are investigating a difference from an older release.
5. In your pull request explain what changed, how you tested it and any
   remaining compatibility concerns.

## Style

Keep Blood modules small and use typed data across engine functions.
Keep I/O in the caller and use scoped ownership for native resources.
Check changes with `blood check`, `blood lint` and a focused `blood test -k`.

Use strict TypeScript with single quotes and trailing commas in multiline
structures. Use explicit `.js` extensions for relative ESM imports in the
published package. Run `just fmt` for the repository formatting settings.

## Reporting issues

Include the FlowScope version, operating system, relevant toolchain versions,
dialect, a minimal SQL example, and the expected and actual results. Remove
credentials, private SQL and customer metadata from logs before sharing.

## License

The engine and packages use [Apache-2.0](LICENSE). The web application uses
the [app license](app/LICENSE). Contributions follow the license of the
component they change.
