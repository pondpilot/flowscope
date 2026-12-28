# Convention rule source ranges

All issue spans and patch edits use half-open UTF-8 byte ranges in the input
document. Tokens already have document offsets. A statement's start selects
its tokens and must never be added to their offsets a second time.
For executable MySQL comments, the primary tokenizer reports positions
relative to the comment. The rules recover physical token positions before
building edits inside these comments.

An issue can highlight more SQL than its edit changes. CV04 highlights the
complete `COUNT` call and changes only the argument. CV03 highlights the final
projection item when adding a comma and inserts it at the item's end. Its
`require_multiline_forbid_single_line` setting measures each rendered SELECT
through its last target, excluding trailing commas, whitespace and comments.
This works independently for nested queries and set operands.

CV06 retains the original line endings and trailing whitespace while moving
the terminator. Client commands and batch separators keep their spelling.
CV12 groups related `JOIN` and `WHERE` edits into one patch so template
projection and overlap checks can reject the entire move safely.

The Rust implementation has several cases where applying its suggested edit
damages the source. The Blood rules intentionally differ in those cases.

| Rule | Rust behavior | Blood behavior |
| --- | --- | --- |
| CV01 | The split-operator scan can edit text inside strings or comments. | Only significant operator tokens are eligible. |
| CV02 | A leading comment or preceding statement can shift the edit past the function name or even past EOF. In the Oracle merge fixture, the Rust edit targets bytes 253–256 instead of the `NVL` at 181–184. | Replace the exact unqualified function token. |
| CV02, CV04 | An earlier call inside an array or subscript can receive the edit intended for a later call. | Locate each call independently, including inside arrays, subscripts and window specifications. Leave modified arguments such as `COUNT(DISTINCT 1)` alone. |
| CV03 | A partial span can delete a comma in `17 IN (x,y,z,)`, `my_function(col1, *)`, nested `CONVERT` calls or `COALESCE(x, ARRAY[]::text[])`. With `require`, it can insert inside `count(1)`, wildcard modifiers or concatenated literals. | Insert after the complete projection item. Delete only a projection-level comma. |
| CV05 | A span can omit part of an operand. | Replace only the operator before a NULL literal and adjust adjacent horizontal spacing. Retain expressions, comments and line breaks. |
| CV06 | Moving a semicolon with block comments on both sides can delete the first comment. | Preserve intervening comments and move only the terminator. |
| CV11 | A shorthand cast on `CAST` or `TRY_CAST` can start at the opening parenthesis and produce `CASTcast(...)` or `TRY_CASTcast(...)`. The lexical fallback can repeat a previous statement's edit. | Include the full operand and restrict discovery to the current statement. Keep a finding without an edit when the target dialect cannot parse a compound type as the first argument of `CONVERT`. Cast edits remain unsafe. |
| CV12 | Inserting `ON` before a nested join closes, truncating the final `WHERE` term or appending `ON` directly to a `CROSS JOIN` can produce invalid SQL. | Keep explicit cross products intact. Move complete predicates to eligible joins and preserve surrounding filters. Withhold edits for outer joins, ambiguous comment placement and overlapping source ranges. |

The regression tests in `convention_tests.blood` apply the edits to the
original SQL and check the complete resulting statements.
