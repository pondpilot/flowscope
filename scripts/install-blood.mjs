// CI installs the compiler before fetching locked dependencies. Read the
// version from the workspace, and require an independently pinned archive.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const version = readFileSync(new URL('../workspace.blood', import.meta.url), 'utf8').match(
  /toolchain:\s*"([0-9.]+)"/
)?.[1];
const hashes = {
  'blood-0.0.23-linux-x86_64.tar.gz':
    '22bc7b4896607dfc0d69dab91db54416b94367b81646e77d12054f682866ec9a',
  'blood-0.0.23-linux-arm64.tar.gz':
    'd91624e00ac7560d213b17b6e0e44bd147710971a15a4fbd6985bf6efb506d7e',
  'blood-0.0.23-macos-arm64.tar.gz':
    'f211878a859e2c230a952092a10b07979783afc18d68ab321f4ea927c3e34355',
  'blood-0.0.23-windows-x86_64.zip':
    '5db3eb5c56217271f373b0000e5e6f8943a2eb22bf043af9d9da8aa95a2869dc',
};
const os = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform];
const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
const windows = os === 'windows';
const file = `blood-${version}-${os}-${arch}.${windows ? 'zip' : 'tar.gz'}`;
if (!hashes[file]) throw new Error(`Missing pinned checksum for ${file}`);
const dest = mkdtempSync(join(process.env.RUNNER_TEMP, 'blood-'));
const archive = join(dest, file);
const url = `https://github.com/anomalyco/blood/releases/download/v${version}/${file}`;
execFileSync('curl', ['-fsSL', '--retry', '3', '-o', archive, url], { stdio: 'inherit' });
const digest = createHash('sha256');
for await (const chunk of createReadStream(archive)) digest.update(chunk);
if (digest.digest('hex') !== hashes[file]) throw new Error(`Checksum mismatch for ${file}`);
execFileSync(
  windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar',
  ['-xf', archive, '-C', dest],
  { stdio: 'inherit' }
);
rmSync(archive);
const bin = windows ? join(dest, 'bin') : dest;
execFileSync(join(bin, windows ? 'blood.exe' : 'blood'), ['--version'], { stdio: 'inherit' });
appendFileSync(process.env.GITHUB_PATH, bin + '\n');
