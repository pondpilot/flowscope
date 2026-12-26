import { rustWasmUrl } from '../reference.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const methods = {
  analyze: 'analyze_sql_json',
  context: 'completion_context_json',
  items: 'completion_items_json',
  split: 'split_statements_json',
  legacy: 'analyze_sql',
};

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Both replay suites use the same binary pair. Load independent wasm-bindgen
// namespaces so repeat probes cannot change the first-pass call sequence.
export async function engines(options, repeats) {
  const self = options['self-test'];
  if (self && options.wasm !== undefined) throw new Error('Choose either --self-test or --wasm');
  const url = options['rust-dir']
    ? pathToFileURL(join(options['rust-dir'], 'flowscope_wasm.js'))
    : rustWasmUrl();
  const reference = readFileSync(new URL('flowscope_wasm_bg.wasm', url));
  const rust = await import(url);
  const oracle = repeats ? await import(url.href + '?oracle') : undefined;
  const blood = self
    ? await import(url.href + '?candidate')
    : await import('../../packages/core/wasm/flowscope_wasm.js');
  const file =
    options.wasm ?? new URL('../../packages/core/wasm/flowscope_wasm_bg.wasm', import.meta.url);
  const candidate = self ? reference : readFileSync(file);
  rust.initSync({ module: reference });
  oracle?.initSync({ module: reference });
  blood.initSync({ module: candidate });
  console.log(`Rust WASM ${rust.get_version()} (${url}) ${sha256(reference)}`);
  console.log(
    self ? 'SELF-TEST Rust WASM (independent instance)' : `Blood WASM ${file} ${sha256(candidate)}`
  );
  return { rust, blood, oracle };
}
