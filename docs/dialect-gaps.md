# Dialect gaps

Select the closest [public dialect](dialect-coverage.md) and inspect the
diagnostics. The dialect is independent of the client used for
[live metadata](../cli/README.md#live-database-schema-introspection).

- Parsing checks syntax. A server may also check privileges, installed
  extensions, function signatures and object names. A completion can offer
  a function that requires an extension on the target server.
- Lineage needs more information than syntax recognition. A procedure,
  dynamic query, pivot or vendor-specific DDL statement can parse with
  partial lineage. Supply DDL or a catalog to expand wildcards.
- Editor completion recovers incomplete statements. It can still offer
  columns when strict extraction returns a parse error.
- Standalone linting can check additional SQLFluff syntax. For example,
  SQLite accepts `DEFAULT (datetime('now'))` and SQLFluff also accepts
  `DEFAULT datetime('now')`. Use analysis or the database parser to check
  syntax before executing a file.
- Client commands and separators follow the selected dialect. In particular,
  place SQL Server `GO` on its own line. FlowScope does not run scripts or
  apply session settings to a database.
- `generic` permits syntax from several engines. Use a named dialect when
  checking portability or applying automatic fixes. Deeply nested SQL is
  subject to the engine's recursion limits.

The [upstream comparisons](dialect-parity.md) separate rejected examples,
misidentified sources, incorrect findings and changed file contents. Some
upstream parser examples are incomplete statements or generated SQL that
the target database rejects.

For a coverage request, include a minimal SQL example, intended dialect,
expected lineage and any relevant DDL. For a new dialect, update the public
schema, CLI, engine and UI selection together. Add lexer, validation and
analysis tests and a shared [fixture](../tests/fixtures/).
