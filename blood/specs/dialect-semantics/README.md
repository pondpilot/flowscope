# SQL dialect data

[functions.json](functions.json) supplies names, argument lists, return hints
and categories to the [completion generator](../../hints/generate.mjs).
Run `just update-schema` after edits and commit the regenerated
[signatures](../../hints/signatures.blood).

The other JSON and TOML files document dialect differences for reference.
The engine implements syntax, name resolution and type inference directly
in Blood. See [dialect behavior](../../../docs/dialect_compliance_spec.md)
and the [list of supported API dialects](../../../docs/dialect-coverage.md).
