#!/usr/bin/env node
import { closeSync, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareCall } from '../differential/compare.mjs';
import { engines, methods } from '../differential/engines.mjs';
import { requests } from './cases.mjs';

const help =
  'node blood/unit-corpus/run.mjs DIR [--rust-dir PATH] [--wasm PATH] [--report PATH] [--filter REGEX] [--repeats N] [--strict] [--self-test]';

function checkOutput(path) {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.nlink !== 1)) {
    throw new Error('Refusing to overwrite a link or non-file at ' + path);
  }
}

function corpus(dir) {
  const lines = readFileSync(join(dir, 'corpus.jsonl'), 'utf8').trimEnd().split('\n');
  const cases = [];
  const tests = new Set();
  const coverage = { direct: [], projected: [], setupOnly: [], noInput: [], ignored: [] };
  for (const line of lines) {
    const row = JSON.parse(line);
    if (!row.test || typeof row.test !== 'string' || !Array.isArray(row.events)) {
      throw new Error('Invalid corpus row ' + (tests.size + 1));
    }
    if (tests.has(row.test)) throw new Error('Duplicate test ' + row.test);
    tests.add(row.test);
    const entries = requests(row);
    if (row.outcome === 'ignored') coverage.ignored.push(row.test);
    else if (entries.some((r) => r.direct)) coverage.direct.push(row.test);
    else if (entries.length) coverage.projected.push(row.test);
    else if (row.events.length) coverage.setupOnly.push(row.test);
    else coverage.noInput.push(row.test);
    cases.push(...entries);
  }
  const inventory = join(dir, 'coverage.json');
  checkOutput(inventory);
  writeFileSync(inventory, JSON.stringify(coverage, null, 2) + '\n');
  console.log(
    'Corpus inventory ' +
      lines.length +
      ' Rust tests  ' +
      Object.entries(coverage)
        .map(([key, list]) => key + ' ' + list.length)
        .join('  ')
  );
  return cases;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      wasm: { type: 'string' },
      'rust-dir': { type: 'string' },
      report: { type: 'string' },
      filter: { type: 'string' },
      repeats: { type: 'string' },
      strict: { type: 'boolean' },
      'self-test': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(help);
    return 0;
  }
  if (positionals.length !== 1) throw new Error(help);
  const repeatValue = values.repeats ?? '64';
  const repeats = Number(repeatValue);
  if (!/^\d+$/.test(repeatValue) || !Number.isSafeInteger(repeats)) {
    throw new Error('--repeats requires a nonnegative integer');
  }
  const dir = resolve(positionals[0]);
  const filter = new RegExp(values.filter ?? '', 'i');
  const report = resolve(
    values.report ?? join(dir, values['self-test'] ? 'self-test.jsonl' : 'report.jsonl')
  );
  if (['corpus.jsonl', 'coverage.json'].includes(basename(report))) {
    throw new Error('Refusing to overwrite the corpus or inventory');
  }
  checkOutput(report);
  const cases = corpus(dir).filter(({ id }) => filter.test(id));
  if (!cases.length) throw new Error('No matching requests');
  const { rust, blood, oracle } = await engines(values, repeats);
  const fd = openSync(report, 'w');
  const stats = Object.create(null);
  try {
    for (const { request, ...entry } of cases) {
      const method = methods[entry.api];
      const data = entry.api === 'legacy' ? request.sql : request;
      const result = compareCall(rust, blood, method, data, { oracle, repeats, limit: 12 });
      for (const suite of [entry.test.split('::')[0], 'ALL']) {
        const row = (stats[suite] ??= {
          total: 0,
          exact: 0,
          order: 0,
          variant: 0,
          different: 0,
          error: 0,
        });
        if (!Object.hasOwn(row, result.status)) throw new Error('Unknown status ' + result.status);
        row.total++;
        row[result.status]++;
      }
      const row =
        result.status === 'exact'
          ? { ...entry, status: 'exact' }
          : { ...entry, request: data, ...result };
      writeFileSync(fd, JSON.stringify(row) + '\n');
    }
  } finally {
    closeSync(fd);
  }
  const { ALL, ...groups } = stats;
  console.table({ ...groups, ALL });
  console.log(
    'Compared ' +
      cases.length +
      ' requests from ' +
      new Set(cases.map((entry) => entry.test)).size +
      ' Rust tests'
  );
  console.log('Report ' + report);
  if (ALL.error) return 2;
  return ALL.different || (values.strict && ALL.total !== ALL.exact) ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
