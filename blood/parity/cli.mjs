// Run the frozen CLI's process-level tests against the Blood executable.
// Only the test clients, tempfile and serde_json are compiled by Cargo.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rustReference } from '../reference.mjs';
import { checkLock } from './prepare.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const reference = rustReference();
const target = resolve(
  process.env.CARGO_TARGET_DIR ||
    join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'flowscope/blood-parity')
);
const cli = resolve(
  process.env.FLOWSCOPE_BIN ||
    join(root, 'cli', process.platform === 'win32' ? 'flowscope.exe' : 'flowscope')
);
const databases = process.argv.includes('--with-databases');
if (databases && (!process.env.DATABASE_URL || !process.env.MYSQL_URL)) {
  throw new Error(
    '--with-databases needs DATABASE_URL and MYSQL_URL for disposable test databases'
  );
}
mkdirSync(target, { recursive: true });
const dir = mkdtempSync(join(target, 'cli-tests-'));
const env = {
  ...process.env,
  CARGO_TARGET_DIR: target,
  CARGO_BIN_EXE_flowscope: cli,
  TMPDIR: process.env.TMPDIR || dir,
  RUST_TEST_THREADS: process.env.RUST_TEST_THREADS || '4',
};
const cargo = (...args) =>
  execFileSync('cargo', [...args, '--manifest-path', join(dir, 'Cargo.toml')], {
    cwd: reference,
    env,
    stdio: 'inherit',
  });
try {
  const tests = join(dir, 'tests');
  mkdirSync(tests);
  const suites = ['lint_cli', 'template_cli', 'mssql_go_cli', 'export_cli'];
  if (databases) suites.push('metadata_provider');
  for (const suite of suites) {
    copyFileSync(
      join(reference, 'crates/flowscope-cli/tests', suite + '.rs'),
      join(tests, suite + '.rs')
    );
  }
  const locked = readFileSync(join(reference, 'Cargo.lock'), 'utf8');
  writeFileSync(join(dir, 'Cargo.lock'), locked);
  writeFileSync(
    join(dir, 'Cargo.toml'),
    `[workspace]
[package]
name = "flowscope-blood-parity"
version = "0.0.0"
edition = "2021"
publish = false
[features]
metadata-provider = []
[dev-dependencies]
tempfile = "3"
serde_json = "1"
`
  );
  cargo('tree', '--depth', '0');
  checkLock(dir, locked);
  execFileSync(
    'cargo',
    [
      'test',
      '--locked',
      '--all-features',
      '--manifest-path',
      join(dir, 'Cargo.toml'),
      '--',
      '--include-ignored',
    ],
    { cwd: reference, env, stdio: 'inherit' }
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
