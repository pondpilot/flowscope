import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Fail on source drift instead of quietly losing part of the corpus. Only
// insert hooks before the first test body in each file.
function once(source, pattern, replacement) {
  if (source.match(new RegExp(pattern, 'gm'))?.length !== 1) {
    throw new Error('Expected one match for ' + pattern);
  }
  return source.replace(pattern, replacement);
}

function hook(source, name, origin, input) {
  const signature = new RegExp('\\bfn ' + name + "(?:<'a>)?\\([^{};]*?\\)\\s*-> [^{};]+\\{");
  return once(
    source,
    signature,
    (match) =>
      match +
      '\n    let _unit_call = crate::unit_capture::enter("' +
      origin +
      '", || serde_json::json!(' +
      input +
      '));'
  );
}

// Some direct LT01 checks use struct update syntax instead of from_config.
// Map their explicit alignment and templating fields to the public options.
const spacing = `{
  "ignore": self.ignore_templated_areas, "tabs": self.align_with_tabs,
  "size": self.tab_space_size, "alias_expression": self.align_alias_expression,
  "data_type": self.align_data_type, "column_constraint_segment": self.align_column_constraint
}`;

function rule(source, file) {
  const name = source.match(/impl BuiltinLintRule for (\w+) \{/)?.[1];
  if (!name) throw new Error('Missing built-in rule for ' + file);

  let config = 'null';
  if (source.includes('pub fn from_config(')) {
    // Keep the original config on the specific instance. A test can construct
    // multiple differently configured rules and run them in any order.
    source = once(
      source,
      new RegExp('pub struct ' + name + ' \\{'),
      (match) => match + '\n    unit_config: Option<crate::LintConfig>,'
    );
    source = once(
      source,
      /pub fn from_config\(config: &LintConfig\) -> Self \{[\s\S]*?\n +Self \{/,
      (match) => match + ' unit_config: Some(config.clone()),'
    );
    if (source.includes('impl Default for ' + name + ' {')) {
      source = once(
        source,
        new RegExp('impl Default for ' + name + ' \\{\\s+fn default\\(\\) -> Self \\{\\s+Self \\{'),
        (match) => match + ' unit_config: None,'
      );
    }
    config = 'self.unit_config';
  }

  return hook(
    source,
    'check_with_context',
    'rule',
    '{"sql": ctx.sql, "dialect": ctx.dialect(), "templated": ctx.is_templated(), ' +
      '"rule": self.code(), "lint": ' +
      config +
      (file === 'lt_001.rs' ? ', "spacing": ' + spacing : '') +
      '}'
  );
}

export function instrument(src) {
  function edit(path, change) {
    const file = join(src, path);
    const source = readFileSync(file, 'utf8');
    const index = source.indexOf('#[test]');
    const start = index < 0 ? source.length : index;
    try {
      writeFileSync(file, change(source.slice(0, start)) + source.slice(start));
    } catch (error) {
      throw new Error(path + ' – ' + error.message);
    }
  }
  function hooks(path, specs) {
    edit(path, (source) => {
      for (const [names, origin, input] of specs) {
        for (const name of names.split(' ')) source = hook(source, name, origin, input);
      }
      return source;
    });
  }

  copyFileSync(new URL('capture.rs', import.meta.url), join(src, 'unit_capture.rs'));
  edit('lib.rs', (source) => source + '\n#[cfg(test)]\nmod unit_capture;\n');
  const sql = '{"sql": sql}';
  const parsed = '{"sql": sql, "dialect": dialect}';
  const cursor = '{"sql": sql, "dialect": dialect, "cursorOffset": cursor_offset}';

  hooks('analyzer.rs', [
    ['analyze(?=\\(request:)', 'analyze', 'request'],
    ['split_statements', 'split', 'request'],
    ['new', 'analyzer', 'request'],
  ]);
  hooks('analyzer/input.rs', [
    ['collect_statements', 'collect', 'request'],
    ['validate_analysis_input_sizes_with_limits', 'limits', 'request'],
    ['compute_statement_ranges_for_dialect', 'ranges', parsed],
    ['compute_statement_ranges', 'ranges', sql],
  ]);
  hooks('analyzer/statements.rs', [['detect_dbt_model_materialization', 'materialization', sql]]);
  hooks('analyzer/helpers/span.rs', [
    [
      'find_identifier_span find_all_identifier_spans find_relation_occurrence_spans ' +
        'find_cte_body_span find_cte_definition_span find_derived_table_alias_span line_col_to_offset',
      'span',
      sql,
    ],
  ]);
  hooks('analyzer/helpers/type_check.rs', [['check_expr_types', 'typeDialect', 'dialect']]);
  hooks('parser/mod.rs', [
    ['parse_sql_with_dialect_output sanitize_escaped_identifiers_for_dialect', 'parse', parsed],
    ['remove_trailing_comma_before_from', 'parse', sql],
  ]);
  hooks('completion/context.rs', [
    ['completion_context', 'context', 'request'],
    ['completion_items', 'items', 'request'],
  ]);
  hooks('completion/context/items.rs', [
    [
      'extract_qualifier should_show_for_cursor',
      'cursor',
      '{"sql": sql, "cursorOffset": cursor_offset}',
    ],
    ['extract_last_identifier', 'cursor', '{"sql": source}'],
  ]);
  hooks('completion/parse_strategies.rs', [
    [
      'try_parse_for_completion try_truncated_parse try_complete_statements try_with_fixes',
      'strategy',
      cursor,
    ],
    [
      'try_full_parse find_keyword_positions_with_dialect rfind_keyword_with_dialect',
      'strategy',
      parsed,
    ],
    [
      'fix_incomplete_select fix_trailing_comma',
      'strategy',
      cursor.replace('cursor_offset', '_cursor_offset'),
    ],
    [
      'fix_incomplete_from fix_unclosed_parens fix_unclosed_string',
      'strategy',
      '{"sql": sql, "dialect": _dialect, "cursorOffset": _cursor_offset}',
    ],
  ]);
  for (const file of [
    'analyzer/helpers/type_check.rs',
    'analyzer/helpers/types.rs',
    'completion/ast_extractor.rs',
  ]) {
    edit(file, (source) =>
      once(source, /use sqlparser::parser::Parser;/, 'use crate::unit_capture::Parser;')
    );
  }
  hooks('templater/mod.rs', [
    ['template_sql', 'template', '{"sql": sql, "templateConfig": config}'],
  ]);
  hooks('templater/jinja.rs', [
    ['preprocess_dbt_tags', 'template', '{"sql": template, "templateConfig": {"mode": "dbt"}}'],
    ...['jinja', 'dbt'].map((mode) => [
      'render_' + mode,
      'template',
      '{"sql": template, "templateConfig": {"mode": "' + mode + '", "context": context}}',
    ]),
  ]);
  hooks('linter/mod.rs', [
    [
      'check_document',
      'linter',
      '{"sql": document.sql, "dialect": document.dialect, "lint": self.config}',
    ],
    [
      'check_statement_with_context',
      'linter',
      '{"sql": ctx.sql, "dialect": ctx.dialect(), "templated": ctx.is_templated(), "lint": self.config}',
    ],
    ['strip_templated_areas', 'mask', sql],
  ]);
  hooks('linter/document.rs', [['new_with_parser_fallback_and_source', 'document', parsed]]);
  hooks('linter/rule.rs', [
    [
      'with_execution(?=\\(\\s*sql:)',
      'ruleContext',
      '{"sql": sql, "dialect": execution.dialect(), "templated": execution.is_templated()}',
    ],
  ]);
  const rules = readdirSync(join(src, 'linter/rules')).filter((path) =>
    /^[a-z]{2}_\d{3}\.rs$/.test(path)
  );
  if (!rules.length) throw new Error('No lint rules found');
  for (const file of rules) edit('linter/rules/' + file, (source) => rule(source, file));

  // These helper tests bypass even the rule entry point.
  hooks('linter/rules/cv_010.rs', [['scan_string_literals', 'lintHelper', sql]]);
  hooks('linter/rules/cv_011.rs', [['shorthand_to_cast', 'cast', '{"sql": shorthand_text}']]);
  hooks('linter/rules/lt_002.rs', [
    [
      'detect_tsql_else_if_successive_violation',
      'lintHelper',
      '{"sql": sql, "dialect": "mssql", "tabSpaceSize": tab_space_size}',
    ],
    [
      'postgres_keyword_break_and_indent_edits',
      'lintHelper',
      '{"sql": statement_sql, "dialect": "postgres", "tabSpaceSize": tab_space_size, "indentUnit": indent_unit}',
    ],
  ]);
  hooks('linter/rules/lt_005.rs', [
    [
      'long_line_overflow_spans',
      'lintHelper',
      '{"sql": sql, "dialect": dialect, "maxLength": max_len, "ignoreLines": ignore_comment_lines, "ignoreClauses": ignore_comment_clauses}',
    ],
    [
      'long_line_autofix_edits',
      'lintHelper',
      '{"sql": sql, "maxLength": max_line_length, "after": trailing_comments_after}',
    ],
  ]);
  hooks('linter/rules/lt_007.rs', [['has_misplaced_cte_closing_bracket', 'lintHelper', parsed]]);
  hooks('linter/rules/lt_015.rs', [
    ['max_consecutive_blank_lines', 'lintHelper', parsed],
    ['trim_ascii_whitespace_bounds', 'lintHelper', sql],
    ['blank_lines_in_inter_statement_gap', 'lintHelper', '{"sql": gap_sql, "dialect": "mssql"}'],
  ]);
  hooks('linter/rules/tq_003.rs', [['has_empty_go_batch_separator', 'lintHelper', parsed]]);
}

// Account for the entire libtest run, including tests without SQL. Test
// threads can interleave, but calls within each test retain execution order.
export function collect(output, events) {
  const stdout = output.replaceAll('\r\n', '\n');
  const summary = stdout.match(
    /^test result: ok\. (\d+) passed; 0 failed; (\d+) ignored; 0 measured; 0 filtered out;.*$/m
  );
  const tests = new Map();
  for (const [, test, outcome] of stdout.matchAll(/^test (.+) \.\.\. (ok|ignored)\b.*$/gm)) {
    if (tests.has(test)) throw new Error('Duplicate test ' + test);
    tests.set(test, { test, outcome, events: [] });
  }
  const count = Number(stdout.match(/^running (\d+) tests?$/m)?.[1]);
  const ignored = [...tests.values()].filter((row) => row.outcome === 'ignored').length;
  if (
    !tests.size ||
    tests.size !== count ||
    ignored !== Number(summary?.[2]) ||
    count - ignored !== Number(summary?.[1])
  ) {
    throw new Error('Incomplete Rust test inventory (' + tests.size + ' of ' + count + ')');
  }
  if (!events.trim()) throw new Error('No Rust inputs captured');
  const lines = events.trimEnd().split('\n');
  for (const line of lines) {
    const { test, origin, input } = JSON.parse(line);
    if (tests.get(test)?.outcome !== 'ok') throw new Error('Unattributed call from ' + test);
    // TemplateConfig.context is a HashMap with randomized key order. Preserve
    // the order of arrays and of objects nested in the supplied template data.
    const context = input.templateConfig?.context;
    if (context) {
      input.templateConfig.context = Object.fromEntries(
        Object.keys(context)
          .sort()
          .map((key) => [key, context[key]])
      );
    }
    tests.get(test).events.push({ origin, input });
  }
  return {
    tests: [...tests.keys()].sort().map((name) => tests.get(name)),
    summary: summary[0],
    eventCount: lines.length,
  };
}
