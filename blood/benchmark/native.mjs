import { rustReference } from '../reference.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Link the driver against the locked workspace build. Cargo's artifact paths
// work with both flat deps directories and the newer nested build layout.
function build(output) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const logs = execFileSync(
    'cargo',
    [
      'build',
      '--release',
      '--locked',
      '-p',
      'flowscope-core',
      '--message-format=json-render-diagnostics',
    ],
    {
      cwd: rustReference(),
      env: { ...process.env, CARGO_PUBLISH: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }
  );
  const artifacts = logs
    .trim()
    .split('\n')
    .map(JSON.parse)
    .filter((x) => x.reason === 'compiler-artifact');
  const dirs = new Set(artifacts.flatMap((x) => x.filenames.map(dirname)));
  const args = [...dirs].map((dir) => '-Ldependency=' + dir);
  for (const name of ['flowscope_core', 'serde_json']) {
    const libs = artifacts
      .filter((x) => x.target.name === name && x.profile.opt_level === '3')
      .flatMap((x) => x.filenames.filter((file) => file.endsWith('.rlib')));
    if (libs.length !== 1) throw new Error('Expected one release library for ' + name);
    args.push('--extern', name + '=' + libs[0]);
  }
  execFileSync(
    'rustc',
    [
      '--edition=2021',
      '-O',
      join(root, 'blood/benchmark/native.rs'),
      ...args,
      '-Lnative=' + join(root, 'blood'),
      '-lstatic=flowscope',
      '-lm',
      '-ldl',
      '-lpthread',
      '-o',
      output,
    ],
    { cwd: rustReference(), stdio: 'inherit' }
  );
}

export function native(workloads, rounds, targetMs, check) {
  const dir = mkdtempSync(join(tmpdir(), 'flowscope-bench-'));
  try {
    const bin = join(dir, 'compare');
    build(bin);
    const inputs = workloads.map(({ op, requests }) => [
      op,
      requests.map((r) => JSON.stringify(r)),
    ]);
    const lines = execFileSync(bin, [], {
      input: JSON.stringify([rounds, targetMs, inputs]),
      encoding: 'utf8',
      maxBuffer: 32 << 20,
    })
      .trimEnd()
      .split('\n');
    const results = [];
    for (const work of workloads) {
      const rust = lines.splice(0, work.requests.length);
      const blood = lines.splice(0, work.requests.length);
      const parity = check(work, rust, blood);
      const [[r, b], [rt, bt]] = JSON.parse(lines.shift());
      results.push({
        name: work.name,
        parity,
        batch: { rust: r, blood: b },
        times: { rust: rt, blood: bt },
      });
    }
    if (lines.length) throw new Error('Unexpected native driver output');
    return results;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
