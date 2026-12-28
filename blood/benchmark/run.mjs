#!/usr/bin/env node
import { rustReference, rustWasmUrl } from '../reference.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { compare } from '../differential/compare.mjs';
import { engines } from '../differential/engines.mjs';
import { native } from './native.mjs';
import { measure } from './wasm.mjs';
import { workloads } from './workloads.mjs';
import { analysis_buffer_size } from '../../packages/core/wasm/flowscope_wasm.js';

const { values } = parseArgs({
  options: {
    rounds: { type: 'string', default: '24' },
    'target-ms': { type: 'string', default: '35' },
    report: { type: 'string' },
    filter: { type: 'string', default: '' },
    extreme: { type: 'boolean' },
    'wasm-only': { type: 'boolean' },
  },
});
const rounds = Number(values.rounds);
const targetMs = Number(values['target-ms']);
if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isFinite(targetMs) || targetMs < 1) {
  throw new Error('Expected positive --rounds and --target-ms');
}

const modules = await engines({}, 0);
const filter = new RegExp(values.filter, 'i');
const inputs = workloads(modules.rust, { extreme: values.extreme }).filter(({ name }) =>
  filter.test(name)
);
if (!inputs.length) throw new Error('No workloads matched --filter');
const binaries = {
  rust: {
    js: rustWasmUrl(),
    wasm: new URL('flowscope_wasm_bg.wasm', rustWasmUrl()),
  },
  blood: {
    js: '../../packages/core/wasm/flowscope_wasm.js',
    wasm: '../../packages/core/wasm/flowscope_wasm_bg.wasm',
  },
};
const report = {
  cpu: cpus()[0].model,
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  date: new Date().toISOString(),
  rounds,
  targetMs,
  sizes: {},
  cold: {},
  wasm: [],
};

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function print(rows) {
  console.table(
    rows.map(({ name, times, parity }) => {
      const rust = median(times.rust);
      const blood = median(times.blood);
      return {
        name,
        'Rust ms': rust.toFixed(4),
        'Blood ms': blood.toFixed(4),
        'Rust / Blood': (rust / blood).toFixed(2),
        ...(parity && { matched: parity.matched + '/' + parity.total }),
      };
    })
  );
}

function check(work, rust, blood) {
  const differences = [];
  let shortBuffers = 0;
  for (const [i, request] of work.requests.entries()) {
    const a = JSON.parse(rust[i]);
    const b = JSON.parse(blood[i]);
    for (const result of [a, b]) {
      if (
        result.error ||
        result.summary?.hasErrors ||
        !(result.items ?? result.statements)?.length
      ) {
        throw new Error('Invalid result for ' + work.name + ' #' + i);
      }
      // Every Marketplace view except the final ranking feeds one other view.
      if (values.extreme) {
        const links = result.edges.filter((edge) => edge.type === 'cross_statement');
        if (
          result.summary.statementCount !== request.files.length ||
          links.length !== request.files.length - 1
        ) {
          throw new Error('Incomplete project lineage for ' + work.name);
        }
      }
    }
    // Estimate the adapter's first allocation outside the timed section.
    const size = Buffer.byteLength(JSON.stringify(request));
    const capacity = work.op === 0 ? analysis_buffer_size(size, request) : Math.max(65536, size);
    if (Buffer.byteLength(blood[i]) > capacity) shortBuffers++;
    const { fields, status } = compare(a, b);
    if (status === 'different') {
      differences.push({
        index: i,
        source: request.sourceName,
        fields: fields.filter((f) => f.status === 'different'),
      });
    }
  }
  return {
    matched: rust.length - differences.length,
    total: rust.length,
    differences,
    shortBuffers,
  };
}

for (const [engine, paths] of Object.entries(binaries)) {
  const bytes = readFileSync(new URL(paths.wasm, import.meta.url));
  report.sizes[engine] = {
    bytes: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
console.table(report.sizes, ['bytes', 'gzip']);

const cold = fileURLToPath(new URL('cold.mjs', import.meta.url));
for (const { name, requests } of inputs.filter(
  (w) => w.name === 'Select' || w.name === 'E-commerce + lint'
)) {
  const order = ['rust', 'blood'];
  const rows = ['init', 'first', 'total'].map((stage) => ({
    name: name + ' ' + stage,
    stage,
    times: { rust: [], blood: [] },
  }));
  for (let i = 0; i < rounds; i++) {
    for (const engine of order) {
      const { js, wasm } = binaries[engine];
      const input = JSON.stringify({
        js: new URL(js, import.meta.url),
        wasm: new URL(wasm, import.meta.url),
        request: requests[0],
      });
      const trial = JSON.parse(execFileSync(process.execPath, [cold], { input }));
      for (const row of rows) row.times[engine].push(trial[row.stage]);
    }
    order.reverse();
  }
  report.cold[name] = rows;
  print(rows);
}

console.log('Warmed WebAssembly, median milliseconds per workload');
for (const work of inputs) {
  const call = (engine) =>
    work.requests.map((r) => modules[engine][work.method](JSON.stringify(r)));
  const parity = check(work, call('rust'), call('blood'));
  report.wasm.push({ name: work.name, parity, ...measure(modules, work, rounds, targetMs) });
}
print(report.wasm);

if (!values['wasm-only']) {
  console.log('Warmed native libraries, median milliseconds per workload');
  report.rustc = execFileSync('rustc', ['-V'], { cwd: rustReference(), encoding: 'utf8' }).trim();
  report.native = native(inputs, rounds, targetMs, check);
  print(report.native);
}
if (values.report) writeFileSync(values.report, JSON.stringify(report, null, 2) + '\n');
if (values.extreme) {
  for (const { name, parity } of [...report.wasm, ...(report.native ?? [])]) {
    if (parity.matched !== parity.total) throw new Error('Different results for ' + name);
  }
}
