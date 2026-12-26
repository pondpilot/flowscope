# Dialect semantics reference

The [Blood implementation](dialect_compliance_spec.md) defines runtime behavior.
The [dialect data directory](../blood/specs/dialect-semantics/README.md) includes
a function catalog and supporting notes on quoting, scoping, types and functions.
Some entries describe dialects outside the [public API](dialect-coverage.md).

[The completion generator](../blood/hints/generate.mjs) reads `functions.json`.
After changing it, run `just update-schema` and check the generated signatures
with `just check-generated`. Changes to the other reference files alone have
no effect on the engine. Implement behavior in the appropriate Blood module
and add focused tests and [fixtures](../tests/fixtures/).
