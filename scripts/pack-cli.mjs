import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const { version } = JSON.parse(readFileSync('packages/core/package.json'));
const target = process.argv[2];
if (!/^(?:x86_64|aarch64)-(?:unknown-linux-gnu|apple-darwin|pc-windows-msvc)$/.test(target)) {
  throw new Error('Missing or invalid release target');
}
const windows = process.platform === 'win32';
const exe = windows ? 'flowscope.exe' : 'flowscope';
const out = resolve('build/release');
const name = `flowscope-v${version}-${target}.${windows ? 'zip' : 'tar.gz'}`;
const archive = join(out, name);
const tar = windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, 'stage-'));
const unpacked = mkdtempSync(join(out, 'test-'));
try {
  copyFileSync(join('cli', exe), join(stage, exe));
  copyFileSync('cli/README.md', join(stage, 'README.md'));
  copyFileSync('LICENSE', join(stage, 'LICENSE'));
  copyFileSync('blood/NOTICE-Blood.txt', join(stage, 'NOTICE-Blood.txt'));
  copyFileSync('blood/NOTICE-SQL.txt', join(stage, 'NOTICE-SQL.txt'));
  copyFileSync('blood/schema/UNICODE-LICENSE.txt', join(stage, 'UNICODE-LICENSE.txt'));
  copyFileSync('app/LICENSE', join(stage, 'LICENSE-app.txt'));
  execFileSync(tar, [
    windows ? '-acf' : '-czf',
    archive,
    '-C',
    stage,
    exe,
    'README.md',
    'LICENSE',
    'LICENSE-app.txt',
    'NOTICE-Blood.txt',
    'NOTICE-SQL.txt',
    'UNICODE-LICENSE.txt',
  ]);
  execFileSync(tar, ['-xf', archive, '-C', unpacked]);
  execFileSync(process.execPath, ['--test', 'cli/tests/distribution.test.mjs'], {
    env: { ...process.env, FLOWSCOPE_BIN: join(unpacked, exe) },
    stdio: 'inherit',
  });
  const hash = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(archive + '.sha256', `${hash}  ${name}\n`);
} finally {
  rmSync(stage, { recursive: true, force: true });
  rmSync(unpacked, { recursive: true, force: true });
}
