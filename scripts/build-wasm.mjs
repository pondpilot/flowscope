// Build the exact browser module distributed by @pondpilot/flowscope-core.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
execFileSync(process.execPath, ['blood/export/generate.mjs', '--check'], { cwd, stdio: 'inherit' });
const buildDir = mkdtempSync(join(tmpdir(), 'flowscope-wasm-'));
try {
  const linked = join(buildDir, 'linked.wasm');
  execFileSync(
    'blood',
    [
      'build',
      'flowscope',
      '--release',
      // Keep the full dialect and lint registry in one module within the app budget.
      '--opt',
      'z',
      '--lto',
      'full',
      '--target',
      'wasm32-unknown-unknown',
      '--emit',
      'cdylib',
      '-o',
      linked,
    ],
    {
      cwd,
      stdio: 'inherit',
      env: {
        ...process.env,
        BLOOD_CPU: '-mno-simd128',
        FLOWSCOPE_WASM_LD: process.env.BLOOD_WASM_LD || 'wasm-ld',
        BLOOD_WASM_LD: fileURLToPath(new URL('./wasm-release-ld', import.meta.url)),
      },
    }
  );

  // Optimize after linking so Binaryen can share code across grammar modules.
  // Keep the feature set compatible with the scalar Wasmtime verification.
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('binaryen/bin/wasm-opt')),
      linked,
      '--enable-bulk-memory',
      '--enable-sign-ext',
      '--enable-mutable-globals',
      '--enable-nontrapping-float-to-int',
      '-Oz',
      // Reuse repeated constants in large grammar functions across LLVM versions.
      '--const-hoisting',
      '--optimize-stack-ir',
      '--merge-similar-functions',
      '--reorder-functions',
      '--reorder-locals',
      '-o',
      'packages/core/wasm/flowscope_wasm_bg.wasm',
    ],
    { cwd, stdio: 'inherit' }
  );
} finally {
  rmSync(buildDir, { recursive: true, force: true });
}

// Keep dependency and data licenses with the module in both consumers.
const notices = [
  'LICENSE',
  'blood/NOTICE-Blood.txt',
  'blood/schema/UNICODE-LICENSE.txt',
  'blood/NOTICE-SQL.txt',
]
  .map((file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  .join('\n');
writeFileSync(new URL('../packages/core/wasm/NOTICE.txt', import.meta.url), notices);
