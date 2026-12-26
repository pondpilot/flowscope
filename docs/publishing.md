# Publishing FlowScope

One tag, `vX.Y.Z`, identifies the public `@pondpilot/flowscope-core` npm
package and the standalone CLI archives. The React workspace stays private.
The web app has a separate deployment lifecycle. Its bundled copy travels
with the CLI under the [app license](../app/LICENSE).

## Prepare a version

1. Set the same version in [core](../packages/core/package.json) and
   [React](../packages/react/package.json). Set the React peer dependency
   on `@pondpilot/flowscope-core` to `^X.Y.Z`.
2. Run `just install` and `just update-schema`. The core package version
   drives the CLI, engine and WASM adapter. Check the generated diff and
   update the [changelog](../CHANGELOG.md).
3. Run `just ci` with [the database tests](workspace-structure.md#live-database-tests).
   The `just pack-core` step builds a tarball, installs it offline and
   exercises analysis and XLSX export from a separate consumer directory.
4. Run **Publish Packages** with the default `dry_run` input on the intended
   revision to exercise the full build and checksum aggregation without
   publishing.

## Artifacts and checks

[CI](../.github/workflows/ci.yml) creates one npm tarball and the embedded
application. Separate runners build and extract CLI archives for Linux x86-64
and ARM64, macOS Intel and Apple Silicon, and Windows x86-64. Each runner
checks the executable, API and bundled WebAssembly. Linux builds target
glibc 2.31 using the pinned Zig linker and run on Debian bullseye.

[Publish Packages](../.github/workflows/publish-core.yml) checks each archive
against its SHA-256 file and creates a combined `flowscope-vX.Y.Z-SHA256SUMS`.
The tagging workflow reuses the tested artifacts directly.

## Publish an approved release

Configure npm trusted publishing for `pondpilot/flowscope`, workflow
`publish-core.yml` and environment `prod`. The job uses GitHub OIDC and
publishes npm provenance. Configure repository environment protections and
permissions for GitHub releases and artifact attestations before triggering it.

A push of the matching version tag triggers publication. A manual run with
`dry_run` disabled also requires that exact tag. Only the upstream repository
can publish. The job skips an npm version already present, attests the CLI
assets and uploads them to the GitHub release. Verify the npm version,
archive checksums and attestations after publication.
