import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  cpSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compile, excluded, suites } from './prepare.mjs';

const usage = [
  'node blood/parity/run.mjs BIN [--test SUITE]... [--exact] [FILTER...] [--report PATH] [--requests PATH]',
  'node blood/parity/run.mjs --no-run [--test SUITE]...',
  'Use --report - for JSON on stdout. Filters match substrings unless --exact is set.',
  'Use --requests PATH for one JSON line per CLI request, including passing tests.',
  'Available suites: ' + suites.join(', '),
].join('\n');

// libtest's JSON events require nightly. Check the summary against every
// parsed case so a format change cannot hide failures.
function readSuite(suite, result, failures, trace) {
  if (result.error) throw result.error;
  const text = result.stdout.replaceAll('\r\n', '\n');
  const counts = text.match(
    /^test result: \S+\. (\d+) passed; (\d+) failed; (\d+) ignored; \d+ measured; (\d+) filtered out;/m
  );
  if (result.signal || !counts || (result.status === 0) !== (counts[2] === '0')) {
    throw new Error(
      'Incomplete test run (' + (result.signal || result.status) + ')\n' + text.slice(-4096)
    );
  }
  const [passed, failed, ignored, filteredOut] = counts.slice(1).map(Number);
  const output = new Map();
  const block =
    /^---- (.+) stdout ----\n([\s\S]*?)(?=^---- .+ stdout ----$|^(?:successes|failures):$|^test result: )/gm;
  for (const [, test, log] of text.matchAll(block)) output.set(test, log);
  const summary = {
    suite,
    passed: 0,
    failed: 0,
    ignored: 0,
    filteredOut,
    requests: 0,
    rustOnly: [],
  };
  // Parallel libtest workers can finish in any order. Keep each test's calls
  // together in their original order and use stable IDs for differential runs.
  const cases = [...text.matchAll(/^test (.+) \.\.\. (ok|FAILED|ignored)(?:, .*)?$/gm)];
  cases.sort((a, b) => a[1].localeCompare(b[1], 'en'));
  for (const [, test, state] of cases) {
    const requests = [];
    const log = (output.get(test) || '').replace(
      /^\[blood\] (\S+) ([^\r\n]+)$/gm,
      (_, command, json) => {
        const request = JSON.parse(json);
        requests.push({ command, request });
        if (trace) {
          const api = command.replace(/^completion-/, '');
          const id = [api, suite, test, requests.length].join('/');
          // Keep the original bytes of the Rust request, including any integers
          // outside JavaScript's safe range.
          const fields = JSON.stringify({ id, suite, test, command });
          trace.push(fields.slice(0, -1) + ',"request":' + json + '}\n');
        }
        return '';
      }
    );
    summary.requests += requests.length;
    if (state === 'ignored') summary.ignored++;
    else if (state === 'FAILED') {
      summary.failed++;
      failures.push({ suite, test, output: log.trim(), requests });
    } else if (requests.length) summary.passed++;
    else summary.rustOnly.push(test);
  }
  if (
    summary.passed + summary.rustOnly.length !== passed ||
    summary.failed !== failed ||
    summary.ignored !== ignored
  ) {
    throw new Error('Could not account for every test in ' + counts[0]);
  }
  return summary;
}

function execute({ dir, binaries }, selected, report, trace) {
  // Keep newly discovered proptest regressions out of both the checkout and
  // future runs. Fixture paths and Insta snapshots resolve against the crate.
  const cwd = mkdtempSync(join(dir, 'run-'));
  const env = { ...process.env, TMPDIR: process.env.TMPDIR || cwd };
  for (const key in env) {
    if (/^(INSTA_|PROPTEST_|RUST_TEST_NOCAPTURE)/.test(key)) delete env[key];
  }
  env.INSTA_WORKSPACE_ROOT = dir;
  env.INSTA_UPDATE = 'no';
  env.FLOWSCOPE_BLOOD_BIN = report.binary;
  env.PROPTEST_RNG_SEED = report.seed;
  const args = ['--format', 'pretty', '--show-output', '--color', 'never', '--test-threads', '3'];
  if (report.exact) args.push('--exact');
  args.push('--', ...report.filters);
  try {
    // Proptest resolves file!() from the current directory and writes beside it.
    // Include any existing regression seeds as inputs to the isolated run.
    const tests = join(dir, 'tests');
    cpSync(tests, join(cwd, 'tests'), {
      recursive: true,
      filter: (file) => file === tests || /\.(rs|proptest-regressions)$/.test(file),
    });
    for (const suite of selected) {
      const result = spawnSync(binaries.get(suite), args, {
        cwd,
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
        maxBuffer: 64 * 1024 * 1024,
      });
      try {
        const summary = readSuite(suite, result, report.failures, trace);
        report.suites.push(summary);
        const { passed, failed, ignored, rustOnly, requests } = summary;
        console.error(
          '%s  %d passed  %d failed  %d ignored  %d requests',
          suite,
          passed,
          failed,
          ignored,
          requests
        );
        if (rustOnly.length)
          console.error('  Rust only, excluded from passes: ' + rustOnly.join(', '));
      } catch (error) {
        report.errors.push(suite + '  ' + error.message);
      }
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      test: { type: 'string', multiple: true },
      exact: { type: 'boolean', default: false },
      report: { type: 'string' },
      requests: { type: 'string' },
      'no-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  const selected = [...new Set(values.test || suites)];
  for (const suite of selected) {
    if (Object.hasOwn(excluded, suite)) throw new Error(suite + ' only tests ' + excluded[suite]);
    if (!suites.includes(suite)) throw new Error('Unsupported suite ' + suite + '\n' + usage);
  }
  for (const [suite, reason] of Object.entries(excluded)) {
    console.error('Not applicable: ' + suite + ' (' + reason + ')');
  }
  if (values['no-run']) {
    if (values.report || values.requests || values.exact || positionals.length > 1)
      throw new Error(usage);
    compile(selected);
    console.error('Compiled %d suites. No tests run.', selected.length);
    return;
  }
  const [binary, ...filters] = positionals;
  if (!binary) throw new Error(usage);
  if (values.requests && values.report && resolve(values.requests) === resolve(values.report)) {
    throw new Error('Use different paths for --requests and --report');
  }
  const trace = values.requests ? [] : undefined;
  const report = {
    binary: resolve(binary),
    filters,
    exact: values.exact,
    seed: process.env.PROPTEST_RNG_SEED || '1',
    excludedSuites: excluded,
    suites: [],
    failures: [],
    errors: [],
  };
  try {
    accessSync(report.binary, constants.X_OK);
    if (!statSync(report.binary).isFile()) throw new Error('Expected an executable file');
    if (!/^\d+$/.test(report.seed) || BigInt(report.seed) >= 2n ** 64n) {
      throw new Error('PROPTEST_RNG_SEED must be an unsigned 64-bit integer');
    }
    execute(compile(selected), selected, report, trace);
  } catch (error) {
    report.errors.push(error.message);
  }
  const totals = { passed: 0, failed: 0, ignored: 0, filteredOut: 0, requests: 0 };
  for (const suite of report.suites) {
    for (const key in totals) totals[key] += suite[key];
  }
  totals.rustOnly = report.suites.reduce((n, suite) => n + suite.rustOnly.length, 0);
  report.totals = totals;
  if (!report.errors.length && !totals.requests) {
    report.errors.push('No selected tests invoked the supplied executable');
  }
  if (trace && !report.errors.length) {
    if (values.requests === '-') process.stdout.write(trace.join(''));
    else writeFileSync(values.requests, trace.join(''));
  }
  console.error(
    'Total  %d passed  %d failed  %d Rust only  %d requests',
    totals.passed,
    totals.failed,
    totals.rustOnly,
    totals.requests
  );
  if (values.report) {
    const json = JSON.stringify(report, null, 2) + '\n';
    if (values.report === '-') process.stdout.write(json);
    else writeFileSync(values.report, json);
  } else {
    for (const failure of report.failures) {
      console.error('\n' + failure.suite + '::' + failure.test + '\n' + failure.output);
    }
  }
  for (const error of report.errors) console.error(error);
  process.exitCode = report.errors.length ? 2 : report.failures.length ? 1 : 0;
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
