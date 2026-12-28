# Layout edit boundaries

Layout spans and edits use half-open UTF-8 byte ranges in the original SQL.
The following edits intentionally differ from the Rust 0.9.0 reference to
preserve the source.

| Rules | Rust behavior | Blood behavior |
| --- | --- | --- |
| LT01, LT03 | Spacing operators in Snowflake stage names such as `@%t` or `@stage/sub-dir/file-1.csv` can split the path. Deleting the separator in `@stage/ PATTERN` joins an option to the path. Moving the slash to the next line also breaks the statement. | Keep the finding without offering an edit inside the path or across its trailing slash. |
| LT01 | In BigQuery, spacing a hyphen in `FROM a-1.b.c` or `JOIN dataset.table-name` breaks the identifier. A numeric suffix may also be tokenized together with its period. | Skip the spacing check inside a contiguous table path, including after the period in `a-1.`. Continue spacing subtraction in expressions. |
| LT01 | When a template marker and leading trivia trigger a second pass, adding the statement offset twice can remove SQL or place the edit beyond the input. | Merge both passes using their original document offsets. |
| LT01, LT06 | In `SELECT /*!50000 SUM (x) */ FROM t`, projected token positions can remove the opening slash, a version digit or the expression itself. | Use the physical positions inside the executable comment and remove only the space after `SUM`. |
| LT06 | Joining a function name to its opening parenthesis can delete an optimizer hint or part of an executable comment. | Report the gap without an edit if it contains a hint or crosses an executable comment boundary. |
| LT01, RF06 | A tokenizer can split a BigQuery or ClickHouse identifier at an escaped quote. Spacing or unquoting only a fragment changes the name. | Withhold the patch if either boundary lies inside a recovered identifier. |
| LT08 | After statement recovery, a CTE check can point at an earlier statement or flag a gap that already contains a blank line. | Inspect the source between the closing parenthesis and the next clause. Keep existing blank lines. |
| LT01, LT15 | Trimming lines or removing excess blank lines can rewrite whitespace inside literals, quoted identifiers and block comments. | Restrict those edits to whitespace and the trailing padding of line comments. Preserve the space required after an empty MySQL `--` at EOF. |

The regression tests in `layout_tests.blood` apply the edits to the full
input and check that the protected text survives unchanged.

## Capped template renders

SQLFluff 4.6.1 ranks unvisited Jinja and dbt branches by literal source
length, including whitespace. FlowScope counts non-whitespace characters
and breaks ties in source order. When the render limit cuts through a tie,
this can select a different branch. It keeps spacing and indentation fixes
from promoting an unvisited branch on the next pass.
