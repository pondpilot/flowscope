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
    import { analyzeSql, completionItems, exportXlsx, getEngineVersion, VALID_DIALECTS } from '@pondpilot/flowscope-core';
    const result = await analyzeSql({ sql: 'SELECT id FROM customers', dialect: 'postgres' });
    assert.equal(result.summary.hasErrors, false);
    assert.ok(result.nodes.some(n => n.type === 'table' && n.label === 'customers'));
    assert.equal(getEngineVersion(), process.argv[1]);
    assert.deepEqual([...((await exportXlsx(result)).slice(0, 4))], [80, 75, 3, 4]);
    assert.ok(VALID_DIALECTS.includes('trino'));
    const sql = 'WITH recent AS (SELECT order_id FROM orders) SELECT r.or FROM recent AS r';
    const suggestions = await completionItems({
      sql, dialect: 'trino', cursorOffset: sql.indexOf('r.or') + 4, encoding: 'utf16'
    });
    assert.ok(suggestions.items.some(i => i.kind === 'column' && i.insertText === 'order_id'));
    const linted = await analyzeSql({
      sql: 'SELECT u.id FROM users u', dialect: 'postgres',
      options: { lint: { enabledRules: ['AL01', 'layout.*'], disabledRules: ['LT12'] } }
    });
    assert.deepEqual(linted.issues.map(i => i.code), ['LINT_AL_001']);
  `,
      pkg.version,
    ],
    { cwd, stdio: 'inherit' }
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
console.log('Verified ' + pkg.filename);
