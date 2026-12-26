# SQL dialect behavior

[Supported dialects](dialect-coverage.md) select lexical rules, grammar,
identifier resolution and expression semantics. The requested dialect stays
available for diagnostics when the parser retries a statement.

- [Lexing](../blood/lexer/) handles quoting, operators, strings, comments,
  delimiters and batch boundaries. [Validation](../blood/validation/) selects
  grammar and statement ranges, including dialect fallback.
- [Schema naming](../blood/schema/naming.blood) and [case conversion](../blood/schema/case.blood)
  determine how quoted and unquoted names match catalog entries.
- [Relation resolution](../blood/relations/), [column resolution](../blood/columns/)
  and [projections](../blood/projections/) track scopes, aliases, table
  functions and wildcards.
- [Expression inference](../blood/inference/) and [completion](../blood/hints/)
  handle function semantics and editor suggestions.

Consult the [reference data](comprehensive_dialect_rules.md) when updating
these rules. Test differences with a small query in both the target dialect
and a dialect that should keep its existing behavior.
