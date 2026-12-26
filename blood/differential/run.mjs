#!/usr/bin/env node
import { closeSync, openSync, readFileSync, statSync, writeSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { cases, requestCases, sqlfluffCases } from './cases.mjs';
import { compareCall } from './compare.mjs';
import { engines, methods } from './engines.mjs';

const help = `node blood/differential/run.mjs [options]
  --wasm PATH       Blood WASM binary (default packages/core/wasm/flowscope_wasm_bg.wasm)
  --rust-dir PATH   Rust WASM package with matching JS bindings (default pinned Rust reference)
  --requests PATH   Replay JSONL inputs from blood/parity/run.mjs instead of built-in cases
  --sqlfluff PATH   Analyze and split complete dialect fixtures from a SQLFluff checkout
  --sqlfluff-lint   With --sqlfluff, run lint-enabled analysis only
  --filter REGEX    Case-insensitive match on API/suite/name, e.g. ^analyze/fixture/postgres
  --limit N         Stop after N matching requests
  --repeats N       Up to N extra Rust calls per non-exact result (default 8, 0 disables)
  --examples N      Console examples per differing category (default 2, 0 for summary only)
  --report PATH     Write JSON Lines with case statuses, failing requests and detailed diffs
  --strict          Require first-pass exact matches, including order
  --self-test       Run two independent Rust WASM instances without Blood
  --help            Print this help

Exit 0 for semantic parity, 1 for differences, 2 for setup errors, traps or invalid output.`;

function count(value, option, minimum) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) {
    throw new Error(`--${option} requires an integer >= ${minimum}`);
  }
  return Number(value);
}

function clip(value, limit = 110) {
  if (value === undefined) return '<missing>';
  const text = JSON.stringify(value);
  return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}

function example({ id, request }, diffs) {
  const sql =
    typeof request === 'string'
      ? request
      : [...(request.files ?? []).map((file) => file.content), request.sql].join(' ');
  const lines = [`  ${id}  ${clip(sql.replace(/\s+/g, ' ').trim(), 150)}`];
  for (const diff of diffs.slice(0, diffs[0].path.endsWith('.length') ? 2 : 1)) {
    const path = diff.bloodPath ? `${diff.path} → ${diff.bloodPath}` : diff.path;
    const issue = diff.issueCode ? ` (${diff.issueCode})` : '';
    lines.push(`    ${path}${issue}  ${clip(diff.rust)} → ${clip(diff.blood)}`);
  }
  return lines.join('\n');
}

function record(stats, suite, status) {
  if (!stats.has(suite)) {
    stats.set(suite, { total: 0, exact: 0, semantic: 0, variants: 0, failed: 0, errors: 0 });
  }
  const row = stats.get(suite);
  row.total++;
  if (status === 'exact') row.exact++;
  if (status === 'exact' || status === 'order') row.semantic++;
  if (status === 'variant') row.variants++;
  if (status === 'different') row.failed++;
  if (status === 'error') row.errors++;
}

function print(stats, categories, probes) {
  const columns = ['total', 'exact', 'semantic', 'variants', 'failed', 'errors'];
  const width = Math.max(24, ...[...stats.keys()].map((key) => key.length));
  const line = (label, values) =>
    console.log(label.padEnd(width) + values.map((n) => String(n).padStart(10)).join(''));
  line('suite', columns);
  const total = stats.get('ALL');
  const suites = [...stats.keys()].filter((key) => key !== 'ALL').sort();
  for (const suite of [...suites, 'ALL']) {
    const row = stats.get(suite);
    line(
      suite,
      columns.map((key) => row[key])
    );
  }
  if (probes.calls) {
    console.log(
      `Rust rechecks  ${probes.calls} calls, ${probes.order} cases varied in order only, ${probes.content} varied in content`
    );
    console.log(
      `Whole-response matches  ${total.semantic} first pass + ${total.variants} verified variants = ${total.semantic + total.variants}/${total.total}`
    );
    if (probes.unproven) {
      console.log(`Unverified variants still counted as failures  ${probes.unproven}`);
    }
  }
  for (const [name, { total, examples }] of categories) {
    console.log(`${name} (${total})`);
    for (const text of examples) console.log(text);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      wasm: { type: 'string' },
      'rust-dir': { type: 'string' },
      requests: { type: 'string' },
      sqlfluff: { type: 'string' },
      'sqlfluff-lint': { type: 'boolean' },
      filter: { type: 'string' },
      limit: { type: 'string' },
      repeats: { type: 'string', default: '8' },
      examples: { type: 'string', default: '2' },
      report: { type: 'string' },
      strict: { type: 'boolean' },
      'self-test': { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(help);
    return 0;
  }
  const filter = new RegExp(values.filter ?? '', 'i');
  const max = values.limit === undefined ? Infinity : count(values.limit, 'limit', 1);
  const examples = count(values.examples, 'examples', 0);
  const repeats = count(values.repeats, 'repeats', 0);
  if (values.requests && values.report) {
    const source = statSync(values.requests);
    const target = statSync(values.report, { throwIfNoEntry: false });
    if (source.dev === target?.dev && source.ino === target.ino) {
      throw new Error('Use different files for --requests and --report');
    }
  }
  if (values.requests !== undefined && values.sqlfluff !== undefined) {
    throw new Error('Choose either --requests or --sqlfluff');
  }
  if (values['sqlfluff-lint'] && values.sqlfluff === undefined) {
    throw new Error('--sqlfluff-lint requires --sqlfluff PATH');
  }
  const inputs =
    values.requests !== undefined
      ? requestCases(readFileSync(values.requests, 'utf8'))
      : values.sqlfluff !== undefined
        ? sqlfluffCases(values.sqlfluff, values['sqlfluff-lint'])
        : cases();
  const selected = [];
  for (const entry of inputs) {
    if (!filter.test(entry.id)) continue;
    selected.push(entry);
    if (selected.length === max) break;
  }
  if (!selected.length) throw new Error('No cases matched the requested filter');

  const { rust, blood, oracle } = await engines(values, repeats);
  for (const api of new Set(selected.map(({ id }) => id.split('/')[0]))) {
    for (const engine of [rust, blood]) {
      if (typeof engine[methods[api]] !== 'function') {
        throw new Error(`Missing export ${methods[api]}`);
      }
    }
  }
  const stats = new Map();
  const categories = new Map();
  const probes = { calls: 0, order: 0, content: 0, unproven: 0 };
  const options = { oracle, repeats, limit: values.report === undefined ? 2 : 12 };
  const report = values.report === undefined ? undefined : openSync(values.report, 'w');
  try {
    for (const entry of selected) {
      const { id, request } = entry;
      const [api, suite] = id.split('/');
      const result = compareCall(rust, blood, methods[api], request, options);
      record(stats, api + '/' + suite, result.status);
      record(stats, 'ALL', result.status);
      const changes = Object.values(result.oracle?.changes ?? {});
      const unstable = changes.includes('different');
      probes.calls += result.oracle?.calls ?? 0;
      if (unstable) probes.content++;
      else if (changes.length) probes.order++;
      if (unstable && result.status === 'different') probes.unproven++;
      if (report !== undefined) {
        const { request: _request, ...metadata } = entry;
        const row =
          result.status === 'exact'
            ? { ...metadata, status: result.status }
            : { ...entry, ...result };
        writeSync(report, JSON.stringify(row) + '\n');
      }
      for (const { field, status, diffs } of result.fields) {
        const kind =
          status === 'different' && result.status === 'variant'
            ? 'verified variant'
            : status === 'different' && unstable
              ? 'unproven'
              : status;
        const detail = field === 'edges' && result.edgeIdsOnly ? ' (IDs only)' : '';
        const name = `${kind} ${api}${api === 'analyze' ? '.' + field : ''}${detail}`;
        if (!categories.has(name)) categories.set(name, { total: 0, examples: [] });
        const group = categories.get(name);
        if (group.last === id) continue;
        group.last = id;
        group.total++;
        if (group.examples.length < examples) group.examples.push(example(entry, diffs));
      }
    }
  } finally {
    if (report !== undefined) closeSync(report);
  }
  const total = stats.get('ALL');
  print(stats, categories, probes);
  if (report !== undefined) console.log('Report ' + values.report);
  if (total.errors) return 2;
  return total.failed || (values.strict && total.exact !== total.total) ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
