import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import * as blood from '../../packages/core/wasm/flowscope_wasm.js';
import { cases, requestCases, sqlfluffCases } from './cases.mjs';
import { methods } from './engines.mjs';

const { values } = parseArgs({
  options: {
    sqlfluff: { type: 'string' },
    requests: { type: 'string' },
    native: { type: 'boolean' },
  },
});
const operations = { analyze: 0, context: 1, items: 2, split: 3, legacy: 4 };
const suites = [cases()];
if (values.sqlfluff) suites.push(sqlfluffCases(values.sqlfluff));
if (values.requests) suites.push(requestCases(readFileSync(values.requests, 'utf8')));

// Reproduce schema timestamps exactly on both hosts. Send inputs and
// digests down a pipe so no corpus or generated responses need to persist.
const now = 1_700_000_000_123;
async function write(data) {
  if (!process.stdout.write(data)) await once(process.stdout, 'drain');
}

// A native host can replay these frames on a machine with no JS runtime or
// JSON library. Length prefixes preserve even malformed and empty requests.
function frame(operation, length) {
  const header = Buffer.alloc(5);
  header.writeUInt8(operation);
  header.writeUInt32LE(length, 1);
  return header;
}

let total = 0;
if (values.native) {
  const clock = Buffer.alloc(8);
  clock.writeBigInt64LE(BigInt(now) * 1_000_000n);
  await write(clock);
} else {
  Date.now = () => now;
  blood.initSync(
    readFileSync(new URL('../../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url))
  );
}
for (const suite of suites) {
  let count = 0;
  for (const { id, request } of suite) {
    const api = id.split('/')[0];
    const argument = typeof request === 'string' ? request : JSON.stringify(request);
    const input = api === 'legacy' ? JSON.stringify({ sql: argument }) : argument;
    count++;
    if (values.native) {
      await write(frame(operations[api], Buffer.byteLength(input)));
      await write(input);
      continue;
    }
    let response;
    try {
      response = blood[methods[api]](argument);
    } catch (error) {
      // The legacy JS adapter throws the error string from the ABI envelope.
      if (api !== 'legacy' || typeof error !== 'string') throw error;
      response = JSON.stringify({ tables: [], error });
    }
    const digest = createHash('sha256').update(response).digest('hex');
    const row = JSON.stringify({ id, operation: operations[api], now, input, digest });
    await write(row + '\n');
  }
  if (!count) throw new Error('Empty portability suite');
  total += count;
}
if (values.native) await write(frame(255, total));
