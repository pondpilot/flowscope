# Linting and autofixes

The [registry](../blood/linter/options.blood) lists 72 rules in nine families.
Each rule has a canonical code, SQLFluff name, input source, execution kind
and fallback policy. The registry also resolves short names such as `AL01`
to `LINT_AL_001`. The [CLI](../cli/README.md#lint-and-auto-fix) and the
[analysis API](../packages/core/README.md#lint-diagnostics) use the same rules.

| Family | Checks |
| --- | --- |
| [AL](../blood/lint_al/) | Aliasing |
| [AM](../blood/lint_am/) | Ambiguity |
| [CP](../blood/lint_cp/) | Capitalization |
| [CV](../blood/lint_cv/) | Conventions |
| [JJ](../blood/lint_jj/) | Template padding |
| [LT](../blood/lint_lt/) | Layout and indentation |
| [RF](../blood/lint_rf/) | References |
| [ST](../blood/lint_st/) | Structure |
| [TQ](../blood/lint_tq/) | T-SQL |

## Source positions and diagnostics

[Dispatch](../blood/linter/dispatch.blood) keeps the original source, rendered
template, token positions and recovered statement ranges together. Semantic
rules can use recovered tokens while lexical and document rules inspect
the appropriate original, rendered or masked source. This preserves the
spelling and location of quoted identifiers, comments and separators.

[Scheduling](../blood/linter/schedule.blood) selects rules by dialect,
`disabledRules`, statement availability and fallback support. It associates
diagnostics with a file and statement, applies [noqa](../blood/linter/noqa.blood)
suppressions, annotates engine and confidence, and normalizes results.
The engine uses half-open UTF-8 byte ranges. The JSON boundary also accepts
`encoding: "utf16"` for editor offsets.

Each optional autofix groups edits and records `safe`, `unsafe` or
`displayOnly` applicability. AL01 and AL02 retain statement-relative edit
ranges for compatibility. Their diagnostic spans are document-relative.
See the [Unicode example](../blood/consumer.test.ts).

## Applying fixes

The CLI and `POST /api/lint-fix` use [fix_sql](../blood/fixes/engine.blood).

1. [Plan edits](../blood/fixes/plan.blood) against one version of the SQL.
   Check bounds, UTF-8 boundaries and protected template ranges. Reject a
   group as a unit if its edits conflict with each other or a prior group.
2. Apply the groups in source order, reparse and lint. Accept the pass
   only if targeted findings improve without increasing errors, parse
   failures or total lint and parse findings. Check comment text and order.
3. If a combined pass regresses, retry a bounded number of individual
   rules. Recompute all offsets after a successful pass. Stop on a repeated
   result, when no change improves the SQL or when the pass budget expires.
   Layout changes can extend the usual three passes to four or five.

`--unsafe-fixes` permits lower-confidence changes, including edits to
templates and eligible CTE extraction. `--legacy-ast-fixes` enables additional
rewrites such as [RIGHT JOIN conversion](../blood/fixes/joins.blood) and
nested CASE simplification. The implementation uses validated token ranges.
Always review structural changes for intended semantics.

## Verification

Use `just test-blood -k 'lint'` for focused checks, `just test-cli` for file
and HTTP behavior, and `just ci` for the full suite. The [fix regression
tests](../blood/fixes/fixes_tests.blood) cover conflicts, Unicode, comments,
templates and nested SQL. [Compatibility notes](../blood/PARITY.md) record
intentional differences from the [previous implementation](https://github.com/pondpilot/flowscope/blob/dd5cbb6442c63bfc0f2a7193678ac3f129445cb3/docs/linter-architecture.md).
