import assert from 'node:assert/strict';
import {
  chmodSync,
  linkSync,
  lstatSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { run, scratch, write } from './helpers.mjs';

const original = 'SELECT COUNT(1) AS n FROM t\n';
const fixed = 'SELECT COUNT(*) AS n FROM t\n';
const lint = ['--lint', '--rules', 'CV04', '-q', '-cfjson'];
const windows = process.platform === 'win32';

for (const batch of [false, true]) {
  const label = batch ? 'batched directory sync' : 'per-file directory sync';
  const flags = [...lint, '--fix', '--jobs', '4'];
  if (batch) flags.push('--batch-directory-sync');

  test(label + ' preserves file order, modes, unchanged files and remaining reports', (t) => {
    const { dir } = scratch(t);
    const paths = ['b/4.sql', 'b/3.sql', 'a/2.sql', 'a/1.sql', 'a/0.sql'];
    const files = paths.map((name, i) => write(dir, name, i === 2 ? fixed : original));
    const unchanged = statSync(files[2]);
    if (!windows) chmodSync(files[3], 0o764);
    const result = run(dir, [...flags, ...paths]);
    assert.equal(result.stdout, run(dir, [...lint, '--jobs', '1', ...paths]).stdout);
    assert.deepEqual(
      JSON.parse(result.stdout).map((row) => row.file),
      [...paths].sort()
    );
    for (const path of files) assert.equal(readFileSync(path, 'utf8'), fixed);
    assert.equal(statSync(files[2]).ino, unchanged.ino);
    assert.equal(statSync(files[2]).mtimeMs, unchanged.mtimeMs);
    if (!windows) assert.equal(statSync(files[3]).mode & 0o777, 0o764);
    assert.deepEqual(readdirSync(join(dir, 'a')).sort(), ['0.sql', '1.sql', '2.sql']);
    assert.deepEqual(readdirSync(join(dir, 'b')).sort(), ['3.sql', '4.sql']);
    assert.equal(run(dir, [...flags, '--fix-only'], original).stdout, fixed);
  });

  test(label + ' follows symlinks and stops at a stale alias', { skip: windows }, (t) => {
    const { dir } = scratch(t);
    const target = write(dir, 'file.sql', original);
    const other = write(dir, 'last.sql', original);
    const alias = join(dir, 'alias.sql');
    symlinkSync('file.sql', alias);
    const result = run(dir, [...flags, 'alias.sql', 'file.sql', 'last.sql'], '', 66);
    assert.match(result.stderr, /File changed while applying fixes: file\.sql/);
    assert.equal(readFileSync(target, 'utf8'), fixed);
    assert.ok(lstatSync(alias).isSymbolicLink());
    assert.equal(readFileSync(other, 'utf8'), original);
    // With independent targets, the parallel path must preserve the link too.
    write(dir, 'file.sql', original);
    run(dir, [...flags, 'alias.sql', 'last.sql']);
    assert.ok(lstatSync(alias).isSymbolicLink());
    assert.equal(readFileSync(target, 'utf8'), fixed);
    assert.equal(readFileSync(other, 'utf8'), fixed);
  });

  test(label + ' keeps serial replacement semantics for shared inodes', { skip: windows }, (t) => {
    const { dir } = scratch(t);
    const file = write(dir, 'a.sql', original);
    const alias = join(dir, 'b.sql');
    linkSync(file, alias);
    run(dir, [...flags, 'a.sql', 'b.sql']);
    assert.equal(readFileSync(file, 'utf8'), fixed);
    assert.equal(readFileSync(alias, 'utf8'), fixed);
    assert.notEqual(statSync(file).ino, statSync(alias).ino);
  });

  test(
    label + ' cleans up later staged files when an earlier write fails',
    { skip: windows || process.getuid?.() === 0 },
    (t) => {
      const { dir } = scratch(t);
      const first = write(dir, 'a.sql', original);
      const blocked = write(dir, 'b/locked.sql', original);
      const last = write(dir, 'c.sql', original);
      chmodSync(dirname(blocked), 0o555);
      try {
        const result = run(dir, [...flags, 'c.sql', 'b/locked.sql', 'a.sql'], '', 66);
        assert.match(result.stderr, /Failed to write to .*locked\.sql/);
      } finally {
        chmodSync(dirname(blocked), 0o755);
      }
      assert.equal(readFileSync(first, 'utf8'), fixed);
      assert.equal(readFileSync(blocked, 'utf8'), original);
      assert.equal(readFileSync(last, 'utf8'), original);
      assert.deepEqual(readdirSync(dir).sort(), ['a.sql', 'b', 'c.sql']);
    }
  );
}
