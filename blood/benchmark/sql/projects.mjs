import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DEFAULT_PROJECT } from '../../../app/src/lib/default-projects.ts';
import * as wasm from '../../../packages/core/wasm/flowscope_wasm.js';
import { marketplace } from '../marketplace.mjs';
import { workloads } from '../workloads.mjs';

function documents(project) {
  assert.equal(project.dialect, 'postgres');
  return project.files.filter((file) => file.name.endsWith('.sql')).map((file) => file.content);
}

async function benchmark(rounds) {
  await wasm.default();
  const samples = {};
  const inputs = workloads(wasm, { extreme: true });
  const outputs = createHash('sha256');
  function time(name, run, check) {
    // Fix the schema timestamps only for the fingerprint. Timed calls use
    // the normal clock and the two exports reuse the warmup graph.
    const now = Date.now;
    let first;
    try {
      Date.now = () => Date.UTC(2026, 0, 1);
      first = run();
    } finally {
      Date.now = now;
    }
    check(first);
    outputs.update(JSON.stringify(first));
    const times = [];
    for (let i = 0; i < rounds; i++) {
      const start = process.hrtime.bigint();
      const result = run();
      times.push(Number(process.hrtime.bigint() - start));
      if (typeof result === 'string') assert.equal(result, first);
      else check(result);
    }
    samples[name] = times;
    return first;
  }

  let result;
  for (const {
    requests: [request],
  } of inputs) {
    result = time(
      request.options.lint.enabled ? 'wasm.analyze-lint' : 'wasm.analyze',
      () => JSON.parse(wasm.analyze_sql_json(JSON.stringify(request), request)),
      (graph) => {
        assert.equal(graph.summary.hasErrors, false);
        assert.equal(graph.summary.statementCount, request.files.length);
        assert.equal(
          graph.edges.filter((edge) => edge.type === 'cross_statement').length,
          request.files.length - 1
        );
      }
    );
  }
  // Export the same graph on every pass. Building it is a separate timing.
  time(
    'wasm.pretty-json',
    () => wasm.export_json(JSON.stringify({ result, compact: false })),
    (text) => assert.deepEqual(JSON.parse(text), result)
  );
  time(
    'wasm.duckdb-sql',
    () => wasm.export_to_duckdb_sql(JSON.stringify({ result, exportedAt: '2026-01-01T00:00:00Z' })),
    (text) => assert.match(text, /INSERT INTO/)
  );
  return {
    samples,
    inputs: createHash('sha256').update(JSON.stringify(inputs)).digest('hex'),
    outputs: outputs.digest('hex'),
  };
}

const output = process.argv[2]
  ? await benchmark(Number(process.argv[2]))
  : { shop: documents(DEFAULT_PROJECT), market: documents(marketplace()) };
process.stdout.write(JSON.stringify(output));
