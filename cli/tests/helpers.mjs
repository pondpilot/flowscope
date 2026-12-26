import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../../', import.meta.url));
export const cli = resolve(
  process.env.FLOWSCOPE_BIN ||
    join(project, 'cli', process.platform === 'win32' ? 'flowscope.exe' : 'flowscope')
);

export function scratch(t) {
  const parent = join(project, 'build', 'cli-test');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, 'test-'));
  // Node runs after hooks in registration order. Windows keeps the working
  // directory locked until the server exits, so dispose in reverse order.
  const cleanup = new AsyncDisposableStack();
  t.after(() => cleanup.disposeAsync());
  cleanup.defer(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, server: (args, input) => startServer(cleanup, dir, args, input) };
}

export function write(cwd, file, content) {
  const path = join(cwd, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

export function run(cwd, args, input = '', status = 0) {
  const cp = spawnSync(cli, args, { cwd, input, encoding: 'utf8', timeout: 30000 });
  if (cp.error) throw cp.error;
  assert.equal(cp.status, status, cp.stderr || 'unexpected CLI status');
  return cp;
}

async function startServer(cleanup, cwd, args, input = '') {
  const cp = spawn(cli, ['--serve', '--port', '0', ...args], { cwd });
  const exited = once(cp, 'exit');
  let log = '';
  cp.stderr.setEncoding('utf8').on('data', (chunk) => {
    log += chunk;
  });
  cp.stdin.end(input);
  cleanup.defer(async () => {
    const kill = setTimeout(() => cp.kill('SIGKILL'), 10000);
    try {
      cp.kill('SIGTERM');
      const [code, signal] = await exited;
      if (process.platform !== 'win32') assert.equal(code, 0, signal || log);
    } finally {
      clearTimeout(kill);
    }
  });
  const started = new Promise((resolve, reject) => {
    let output = '';
    cp.stdout.setEncoding('utf8').on('data', (line) => {
      output += line;
      const match = output.match(/listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/);
      if (match) resolve(match[1]);
    });
    cp.once('error', reject);
    cp.once('exit', () => reject(new Error('Server exited before startup. ' + log)));
  });
  const timeout = AbortSignal.timeout(30000);
  const url = await Promise.race([
    started,
    once(timeout, 'abort').then(() => {
      throw new Error('Server timeout. ' + log);
    }),
  ]);
  const request = async (path, options = {}, status = 200) => {
    const response = await fetch(url + path, { signal: AbortSignal.timeout(20000), ...options });
    if (response.status !== status) {
      assert.fail(
        `${path} returned ${response.status}, expected ${status}. ${(await response.text()).slice(0, 200)} ${log}`
      );
    }
    return response;
  };
  const post = (path, payload, status) =>
    request(
      '/api/' + path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify(payload),
      },
      status
    );
  const get = async (path) => (await request('/api/' + path)).json();
  return { request, post, get, url };
}
