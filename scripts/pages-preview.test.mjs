import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkSite, previewBranch } from './pages-preview.mjs';

test('only the current head of an open, same-repository PR gets a preview', () => {
  const repo = { full_name: 'pondpilot/flowscope' };
  const fork = { full_name: 'elsewhere/flowscope' };
  const run = { head_repository: repo, head_branch: 'feat/some-branch', head_sha: 'a'.repeat(40) };
  const head = { repo, ref: run.head_branch, sha: run.head_sha };
  const pr = { state: 'open', number: 77, base: { repo, ref: 'master' }, head };
  assert.equal(previewBranch(run, [pr]), 'pr-77');
  assert.equal(previewBranch({ ...run, head_repository: fork }, [pr]), null);
  assert.equal(previewBranch(run, []), null);
  for (const change of [
    { state: 'closed' },
    { number: 'master' },
    { base: { repo, ref: 'other' } },
    { head: { ...head, repo: fork } },
    { head: { ...head, sha: 'b'.repeat(40) } },
    { head: { ...head, ref: 'other' } },
  ]) {
    assert.equal(previewBranch(run, [{ ...pr, ...change }]), null);
  }
});

test('accept only the static app with one WASM module and both notices', (t) => {
  const site = mkdtempSync(join(tmpdir(), 'flowscope-preview-'));
  t.after(() => rmSync(site, { recursive: true, force: true }));
  mkdirSync(join(site, 'assets'));
  for (const file of ['index.html', 'LICENSE-app.txt', 'assets/app.js', 'assets/engine.wasm']) {
    writeFileSync(join(site, file), '');
  }
  assert.throws(() => checkSite(site), /Incomplete/);
  writeFileSync(join(site, 'NOTICE.txt'), '');
  checkSite(site);
  for (const file of [
    '_worker.js',
    '_headers',
    '_redirects',
    'wrangler.toml',
    'assets/extra.wasm',
  ]) {
    writeFileSync(join(site, file), '');
    assert.throws(() => checkSite(site));
    rmSync(join(site, file));
  }
  symlinkSync('../index.html', join(site, 'assets/link.js'));
  assert.throws(() => checkSite(site), /Unexpected/);
});
