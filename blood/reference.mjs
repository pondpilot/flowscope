// The last Rust implementation is available only to comparison tools.
// Extract a fixed Git tree instead of building a second product in this checkout.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const revision = 'dd5cbb6442c63bfc0f2a7193678ac3f129445cb3';
const root = fileURLToPath(new URL('../', import.meta.url));

export function rustReference() {
  const cache = join(root, 'build', 'reference');
  const target = join(cache, revision);
  if (existsSync(join(target, 'Cargo.lock'))) return target;
  mkdirSync(cache, { recursive: true });
  const stage = mkdtempSync(join(cache, 'extract-'));
  try {
    const archive = join(stage, 'reference.tar');
    const source = join(stage, 'src');
    mkdirSync(source);
    try {
      execFileSync(
        'git',
        [
          'archive',
          '-o',
          archive,
          revision,
          'Cargo.lock',
          'Cargo.toml',
          'rust-toolchain.toml',
          'crates',
          'docs/api_schema.json',
          'packages/core/wasm',
        ],
        { cwd: root }
      );
    } catch (cause) {
      throw new Error(
        `The Rust comparison needs Git commit ${revision}. In a shallow clone run git fetch origin ${revision}.`,
        { cause }
      );
    }
    execFileSync('tar', ['-xf', archive, '-C', source]);
    // Tests and benchmarks can initialize the cache concurrently.
    try {
      renameSync(source, target);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !existsSync(join(target, 'Cargo.lock')))
        throw error;
    }
    return target;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

export function rustWasmUrl() {
  return pathToFileURL(join(rustReference(), 'packages/core/wasm/flowscope_wasm.js'));
}
