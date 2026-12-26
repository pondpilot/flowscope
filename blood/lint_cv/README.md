# Convention rule source ranges

All issue spans and patch edits use half-open UTF-8 byte ranges in the input
document. Tokens already have document offsets. A statement's start selects
its tokens and must never be added to their offsets a second time.
For executable MySQL comments, the primary tokenizer reports positions
relative to the comment. The rules recover physical token positions before
building edits inside these comments.

CV03 follows Rust's eligibility check for removing a projection comma. After
a successful document parse, Rust looks up the document line and character
column in the current statement's text. Leading comments or earlier statements
can put the projection end past the comma, or the first relation past the end
of the statement. Both engines skip that finding. When recovery parses each
statement separately, line and column numbers restart within each slice and
this check is unnecessary. Blood always edits the comma's original byte range.

The Rust implementation has several cases where applying its suggested edit
damages the source. The Blood rules intentionally differ in those cases.

| Rule | Rust behavior | Blood behavior |
| --- | --- | --- |
| CV01 | The split-operator scan can edit text inside strings or comments. | Only significant operator tokens are eligible. |
| CV02 | A leading comment or preceding statement can shift the edit past the function name or even past EOF. In the Oracle merge fixture, the Rust edit targets bytes 253–256 instead of the `NVL` at 181–184. | Replace the exact unqualified function token. |
| CV02, CV04 | An earlier call inside an array or subscript can receive the edit intended for a later call. In `SELECT ARRAY[COUNT(1)], COUNT(1) FROM t`, Rust edits the first `1`. | Edit only the matching call reached by the expression visitor. |
| CV03 | A partial span can delete a comma in `17 IN (x,y,z,)`, `my_function(col1, *)`, nested `CONVERT` calls or `COALESCE(x, ARRAY[]::text[])`. With `require`, it can insert inside `count(1)`, wildcard modifiers or concatenated literals. | Insert after the complete projection item. Delete only a projection-level comma. |
| CV05 | A span can omit the opening parenthesis, unary sign or cast name on the left, or the closing delimiter on the right. | Replace both complete operands. Keep a finding without an edit if rewriting would drop comments. |
| CV06 | Moving a semicolon with block comments on both sides can delete the first comment. | Preserve intervening comments and move only the terminator. |
| CV11 | A shorthand cast on `CAST` or `TRY_CAST` can start at the opening parenthesis and produce `CASTcast(...)` or `TRY_CASTcast(...)`. The lexical fallback can repeat a previous statement's edit. | Include the full operand and restrict discovery to the current statement. Keep a finding without an edit when the target dialect cannot parse a compound type as the first argument of `CONVERT`. Cast edits remain unsafe. |
| CV12 | Inserting `ON` before a nested join closes, truncating the final `WHERE` term or appending `ON` directly to a `CROSS JOIN` can produce invalid SQL. | Insert after the complete relation and consume the complete filter. Convert a restricted cross product to an inner join. Withhold edits when conditions overlap or contain comments. |

The regression tests in `convention_tests.blood` apply the edits to the
original SQL and check the complete resulting statements.
