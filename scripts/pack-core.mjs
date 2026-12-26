// Exercise the actual npm artifact outside the workspace, with no network
// access or install-time build. Publish this same tarball after validation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../build/npm/', import.meta.url));
const core = fileURLToPath(new URL('../packages/core/', import.meta.url));
mkdirSync(dir, { recursive: true });
const [pkg] = JSON.parse(
  execFileSync(
    'npm',
    ['pack', '--workspaces=false', '--ignore-scripts', '--json', '--pack-destination', dir],
    { cwd: core, encoding: 'utf8' }
  )
);
assert.equal(pkg.name, '@pondpilot/flowscope-core');
assert.deepEqual(
  pkg.files.map((f) => f.path).filter((p) => p.endsWith('.wasm')),
  ['wasm/flowscope_wasm_bg.wasm']
);
for (const path of ['dist/index.d.ts', 'wasm/flowscope_wasm.d.ts', 'wasm/NOTICE.txt']) {
  assert.ok(
    pkg.files.some((f) => f.path === path),
    'Missing ' + path
  );
}
const cwd = mkdtempSync(join(dir, 'consumer-'));
try {
  writeFileSync(join(cwd, 'package.json'), '{"private":true}\n');
  execFileSync(
    'npm',
    [
      'install',
      '--prefix',
      cwd,
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--workspaces=false',
      join(dir, pkg.filename),
    ],
    { cwd, stdio: 'inherit' }
  );
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict';
    import { analyzeSql, exportXlsx, getEngineVersion } from '@pondpilot/flowscope-core';
    const result = await analyzeSql({ sql: 'SELECT id FROM customers', dialect: 'postgres' });
    assert.equal(result.summary.hasErrors, false);
    assert.ok(result.nodes.some(n => n.type === 'table' && n.label === 'customers'));
    assert.equal(getEngineVersion(), process.argv[1]);
    assert.deepEqual([...((await exportXlsx(result)).slice(0, 4))], [80, 75, 3, 4]);
  `,
      pkg.version,
    ],
    { cwd, stdio: 'inherit' }
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
console.log('Verified ' + pkg.filename);
