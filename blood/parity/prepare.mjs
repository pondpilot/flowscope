import { rustReference } from '../reference.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = rustReference();
const core = join(repo, 'crates/flowscope-core');
const tests = join(core, 'tests');
const cache = process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
const defaultTarget = resolve(cache, 'flowscope/blood-parity');
const target = resolve(process.env.CARGO_TARGET_DIR || defaultTarget);
const checkout = resolve(here, '../..');
const inCheckout = target === checkout || target.startsWith(checkout + sep);
const sources = join(inCheckout ? defaultTarget : target, 'parity-sources');

export const excluded = {
  helpers_naming: 'Rust identifier helpers and sqlparser ASTs',
  schema_guard: 'Rust schema generation',
};

export const suites = readdirSync(tests)
  .filter((name) => name.endsWith('.rs'))
  .map((name) => name.slice(0, -3))
  .filter((name) => !Object.hasOwn(excluded, name))
  .sort();

function cargo(dir, args) {
  return execFileSync('cargo', [...args, '--manifest-path', join(dir, 'Cargo.toml')], {
    cwd: repo,
    env: {
      ...process.env,
      TMPDIR: process.env.TMPDIR || dir,
      CARGO_TARGET_DIR: target,
      CARGO_BUILD_JOBS: '3',
      // This invokes the read-only path in flowscope-core/build.rs. Use the
      // checked-in generated types without rewriting the original checkout.
      CARGO_PUBLISH: '1',
      INSTA_WORKSPACE_ROOT: dir,
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 * 1024,
  });
}

// Cargo prunes unrelated workspace packages and changes dependency lists.
// Require the exact same package identities, sources and checksums as the repo.
function lockEntries(lock) {
  return lock
    .replaceAll('\r\n', '\n')
    .split('[[package]]\n')
    .slice(1)
    .map((entry) => entry.split('\ndependencies = ')[0].trim());
}

export function checkLock(dir, locked) {
  const pinned = new Set(lockEntries(locked));
  const entries = lockEntries(readFileSync(join(dir, 'Cargo.lock'), 'utf8'));
  for (const entry of entries) {
    if (!pinned.has(entry) && entry !== 'name = "flowscope-blood-parity"\nversion = "0.0.0"') {
      throw new Error('Dependency missing from the workspace lockfile\n' + entry);
    }
  }
  if (!entries.length) throw new Error('Could not read the generated lockfile');
}

function prepare() {
  const locked = readFileSync(join(repo, 'Cargo.lock'), 'utf8');
  const manifest = readFileSync(join(here, 'Cargo.toml.in'), 'utf8').replace('@CORE@', () =>
    JSON.stringify(core)
  );
  const files = new Map([
    ['Cargo.toml', manifest],
    ['Cargo.lock', locked],
    ['src/lib.rs', readFileSync(join(here, 'lib.rs'))],
  ]);
  function collect(dir) {
    for (const entry of readdirSync(join(core, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.set(path, readFileSync(join(core, path)));
    }
  }
  collect('tests');

  // Reuse unchanged sources, including their mtimes. A removed fixture or
  // snapshot must disappear too, so each distinct input tree has its own path.
  const hash = createHash('sha256');
  hash
    .update(readFileSync(join(repo, 'Cargo.toml')))
    .update(readFileSync(join(core, 'Cargo.toml')));
  for (const [path, bytes] of files) hash.update(path).update('\0').update(bytes).update('\0');
  const dir = join(sources, hash.digest('hex').slice(0, 20));
  if (existsSync(dir)) {
    checkLock(dir, locked);
  } else {
    mkdirSync(sources, { recursive: true });
    const stage = mkdtempSync(join(sources, 'stage-'));
    try {
      for (const [path, bytes] of files) {
        const dest = join(stage, path);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, bytes);
      }
      // Seed resolution with the root lock, then let Cargo add only this facade.
      cargo(stage, ['tree', '--depth', '0']);
      checkLock(stage, locked);
      // A concurrent invocation may have finished preparing the same tree first.
      try {
        renameSync(stage, dir);
      } catch (error) {
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  return dir;
}

export function compile(selected) {
  const dir = prepare();
  const messages = cargo(dir, [
    'test',
    '--locked',
    '--no-run',
    '--message-format=json-render-diagnostics',
    ...selected.flatMap((suite) => ['--test', suite]),
  ]);
  const binaries = new Map();
  for (const line of messages.trim().split('\n')) {
    const { target, executable } = JSON.parse(line);
    if (executable && target.kind.includes('test')) binaries.set(target.name, executable);
  }
  for (const suite of selected) {
    if (!binaries.has(suite)) throw new Error('Missing test executable for ' + suite);
  }
  return { dir, binaries };
}
