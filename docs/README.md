# FlowScope documentation

## Using FlowScope

- [Web application and examples](../README.md)
- [Command line, local server and database clients](../cli/README.md)
- [TypeScript quickstart](guides/quickstart.md)
- [Schema metadata](guides/schema-metadata.md)
- [Error handling](guides/error-handling.md) and [issue codes](error-codes.md)
- [Librarian and privacy](librarian.md)

## Engine and API

- [Architecture](architecture-overview.md) and [analysis behavior](core-engine-spec.md)
- [TypeScript API](api-types.md) and [analysis JSON Schema](api_schema.json)
- [Native embedding and WebAssembly](../blood/README.md)
- [Schema resolution](schema-handling-design.md) and [column lineage](column_lineage.md)
- [Dialect coverage](dialect-coverage.md), [gaps](dialect-gaps.md),
  [semantics](dialect_compliance_spec.md) and [reference data](comprehensive_dialect_rules.md)
- [Lint rules and autofixes](linter-architecture.md)

## Development

- [Workspace and checks](workspace-structure.md)
- [SQLGlot and SQLFluff comparisons](dialect-parity.md)
- [Compatibility results](../blood/PARITY.md) and [performance](../blood/benchmark/README.md)
- [Publishing the npm package and CLI](publishing.md)

The [engine license](../LICENSE) and [web application license](../app/LICENSE)
apply to their respective components.
