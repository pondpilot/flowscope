#!/usr/bin/env node
import { rustReference } from '../reference.mjs';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collect, instrument } from './instrument.mjs';

const repo = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));

function outsideRepo(path) {
  let ancestor = path;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  ancestor = realpathSync(ancestor);
  if (ancestor === repo || ancestor.startsWith(repo + sep)) {
    throw new Error('Choose scratch space outside the repository');
  }
  mkdirSync(path, { recursive: true });
  return realpathSync(path);
}

function capture(dir, mirror) {
  const target = outsideRepo(resolve(process.env.CARGO_TARGET_DIR || join(dir, 'target')));
  for (const name of ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'crates']) {
    cpSync(join(rustReference(), name), join(mirror, name), {
      recursive: true,
      filter(path) {
        if (['target', 'embedded-app', 'node_modules'].includes(basename(path))) return false;
        if (lstatSync(path).isSymbolicLink()) throw new Error('Refusing symlink in mirror ' + path);
        return true;
      },
    });
  }
  instrument(join(mirror, 'crates/flowscope-core/src'));
  const events = join(mirror, 'events.jsonl');
  writeFileSync(events, '');
  const result = spawnSync(
    'cargo',
    [
      'test',
      '--locked',
      '-p',
      'flowscope-core',
      '--lib',
      '--',
      '--test-threads=2',
      '--format=pretty',
      '--color=never',
    ],
    {
      cwd: mirror,
      env: {
        ...process.env,
        TMPDIR: process.env.TMPDIR || mirror,
        CARGO_TARGET_DIR: target,
        CARGO_BUILD_JOBS: '2',
        CARGO_PROFILE_TEST_DEBUG: '0',
        CARGO_PUBLISH: '1', // build.rs must use the checked-in generated sources
        FLOWSCOPE_UNIT_EVENTS: events,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 16 * 1024 * 1024,
    }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout);
    throw new Error('Rust unit capture failed (' + (result.signal || result.status) + ')');
  }

  const { tests, summary, eventCount } = collect(result.stdout, readFileSync(events, 'utf8'));
  const output = join(mirror, 'corpus.jsonl');
  const fd = openSync(output, 'w');
  try {
    for (const row of tests) writeFileSync(fd, JSON.stringify(row) + '\n');
  } finally {
    closeSync(fd);
  }
  renameSync(output, join(dir, 'corpus.jsonl'));
  console.log(summary);
  console.log('Captured ' + eventCount + ' input events in ' + join(dir, 'corpus.jsonl'));
}

try {
  if (process.argv.length !== 3 || process.argv[2].startsWith('-')) {
    throw new Error('Usage: node blood/unit-corpus/capture.mjs <external scratch directory>');
  }
  const dir = outsideRepo(resolve(process.argv[2]));
  const mirror = mkdtempSync(join(dir, 'mirror-'));
  try {
    capture(dir, mirror);
  } finally {
    rmSync(mirror, { recursive: true, force: true });
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 2;
}
