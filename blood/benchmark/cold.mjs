// One fresh process per trial. Time only in-memory initialization and the
// first request. Exclude JS imports, process startup, disk and network I/O.
import { readFileSync } from 'node:fs';
const { js, wasm, request } = JSON.parse(readFileSync(0, 'utf8'));
const engine = await import(js);
const bytes = readFileSync(new URL(wasm));
const start = performance.now();
engine.initSync({ module: bytes });
const ready = performance.now();
const result = JSON.parse(engine.analyze_sql_json(JSON.stringify(request)));
const end = performance.now();
if (!result.summary.statementCount || result.summary.hasErrors)
  throw new Error('Invalid first result');
console.log(JSON.stringify({ init: ready - start, first: end - ready, total: end - start }));
