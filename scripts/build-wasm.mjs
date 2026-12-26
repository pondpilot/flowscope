// Build the exact browser module distributed by @pondpilot/flowscope-core.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
execFileSync(process.execPath, ['blood/export/generate.mjs', '--check'], { cwd, stdio: 'inherit' });
execFileSync(
  'blood',
  [
    'build',
    'flowscope',
    '--release',
    '--target',
    'wasm32-unknown-unknown',
    '--emit',
    'cdylib',
    '-o',
    'packages/core/wasm/flowscope_wasm_bg.wasm',
  ],
  {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, BLOOD_CPU: '-mno-simd128' },
  }
);

// Keep the engine and Unicode notices alongside the module in both consumers.
const notices = ['LICENSE', 'blood/NOTICE-Blood.txt', 'blood/schema/UNICODE-LICENSE.txt']
  .map((file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  .join('\n');
writeFileSync(new URL('../packages/core/wasm/NOTICE.txt', import.meta.url), notices);
