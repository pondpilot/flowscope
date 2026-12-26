import { methods } from '../differential/engines.mjs';

// Private helpers sometimes receive individual options or use struct literals
// instead of a LintConfig. Translate those arguments to their documented keys.
function lintConfig(test, input) {
  if (input.lint) return input.lint;
  const config = {};
  const { spacing, maxLength, tabSpaceSize } = input;
  if (spacing) {
    const { ignore, tabs, size, ...alignment } = spacing;
    if (!ignore) config.core = { ignore_templated_areas: false };
    if (tabs || size !== 4) {
      config.indentation = { indent_unit: tabs ? 'tab' : 'space', tab_space_size: size };
    }
    const enabled = Object.keys(alignment).filter((key) => alignment[key]);
    if (enabled.length) {
      config['layout.keyword_newline'] = Object.fromEntries(
        enabled.map((key) => [key, { spacing_before: 'align' }])
      );
    }
  }
  if (maxLength !== undefined) {
    config.LINT_LT_005 = {
      max_line_length: maxLength,
      ignore_comment_lines: input.ignoreLines,
      ignore_comment_clauses: input.ignoreClauses,
    };
    if (input.after) config.indentation = { trailing_comments: 'after' };
  }
  if (tabSpaceSize !== undefined) {
    config.LINT_LT_002 = { tab_space_size: tabSpaceSize, indent_unit: input.indentUnit };
  }
  // Two comma-edit helpers pass a private enum directly and name its mode.
  const commaMode = test.match(/::lt_004::tests::(leading|trailing)_mode_/);
  if (commaMode && !input.rule) config.LINT_LT_004 = { line_position: commaMode[1] };
  return { enabled: true, ...(Object.keys(config).length && { ruleConfigs: config }) };
}

function lintRequest(test, input, parsedDialect) {
  let { dialect = 'generic' } = input;
  // A default RuleContext is Generic even if the test parsed this exact
  // statement with an explicit dialect. Never borrow a placeholder's dialect.
  if (dialect === 'generic' && parsedDialect) dialect = parsedDialect;
  if (!input.dialect && test.includes('::cv_010::')) dialect = 'bigquery';
  return {
    sql: input.sql,
    dialect,
    options: { lint: lintConfig(test, input) },
    ...(input.templated && { templateConfig: { mode: 'jinja' } }),
  };
}

export function requests({ test, events, outcome }) {
  if (outcome === 'ignored' && !events.length) return [];
  if (outcome !== 'ok') throw new Error('Unexpected test outcome for ' + test);
  const origins = new Set(events.map((e) => e.origin));
  const hasLint = origins.has('rule') || origins.has('linter');
  const hasContext = hasLint || origins.has('ruleContext') || origins.has('document');
  const parsed = new Map();
  const cases = [];
  const seen = new Set();
  for (const [index, { origin, input }] of events.entries()) {
    if (origin !== 'typeDialect' && typeof input?.sql !== 'string') {
      throw new Error('Missing SQL for ' + origin + ' in ' + test);
    }
    const add = (api, request) => {
      const direct = api === origin;
      if (typeof request.sql !== 'string' || typeof request.dialect !== 'string') {
        throw new Error('Incomplete ' + origin + ' event in ' + test);
      }
      if (!direct) {
        // A helper can be called per token or per statement on the same full
        // document. Coalesce identical projections only within this one test.
        const key = JSON.stringify([api, request]);
        if (seen.has(key)) return;
        seen.add(key);
      }
      cases.push({
        id: [api, test, cases.length + 1].join('/'),
        api,
        test,
        origin,
        direct,
        ...(input.rule && { rule: input.rule }),
        request,
      });
    };
    if (Object.hasOwn(methods, origin)) {
      add(origin, input);
      continue;
    }

    const { sql, dialect = 'generic' } = input;
    switch (origin) {
      case 'analyzer':
        // Analyzer::new alone is setup for tests of manually constructed graphs.
        break;
      case 'collect':
      case 'limits':
        add('analyze', input);
        break;
      case 'ranges':
        add('split', { sql, dialect });
        break;
      case 'materialization':
        // Source attribution activates dbt model handling in the public analyzer.
        add('analyze', { sql, dialect, sourceName: 'model.sql', templateConfig: { mode: 'dbt' } });
        break;
      case 'template':
        add('analyze', { dialect, ...input });
        break;
      case 'parse':
        parsed.set(sql, dialect);
        // Rule tests parse placeholders and reparse autofix outputs. Only the
        // document passed to the linter is the input under test in that case.
        if (!hasContext) add('analyze', { sql, dialect });
        if (test.startsWith('extractors::')) add('legacy', { sql, dialect });
        break;
      case 'span':
        // Completion tokenization also calls line_col_to_offset on fragments.
        if (!origins.has('ast') && !origins.has('context')) add('analyze', { sql, dialect });
        break;
      case 'typeDialect':
        if (events[index - 1]?.origin !== 'ast') throw new Error('Unpaired type check in ' + test);
        break;
      case 'ast':
        if (!test.startsWith('completion::')) {
          const next = events[index + 1];
          add('analyze', { sql, dialect: next?.origin === 'typeDialect' ? next.input : dialect });
          break;
        }
      // Fall through to the completion helpers.
      case 'cursor':
      case 'strategy': {
        const request = {
          sql,
          dialect,
          cursorOffset: input.cursorOffset ?? Buffer.byteLength(sql),
        };
        add('context', request);
        add('items', request);
        break;
      }
      case 'cast':
        add('analyze', {
          sql: 'SELECT ' + sql,
          dialect: 'snowflake',
          options: {
            lint: {
              enabled: true,
              ruleConfigs: { LINT_CV_011: { preferred_type_casting_style: 'cast' } },
            },
          },
        });
        break;
      case 'ruleContext':
      case 'document':
        if (hasLint) break;
      // Fall through when the context itself is the only lint input.
      case 'mask':
      case 'lintHelper':
      case 'linter':
      case 'rule':
        add('analyze', lintRequest(test, input, parsed.get(sql)));
        break;
      default:
        throw new Error('Unknown event ' + origin + ' for ' + test);
    }
  }
  return cases;
}
