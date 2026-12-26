// Browser, worker and Node adapter for the standalone Blood module. No WASI,
// wasm-bindgen, filesystem, or application imports are required.
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
let wasm;

// API version implemented by this adapter. The host test checks it against
// the version of the TypeScript package that consumes this interface.
export function get_version() {
  return '0.9.2';
}

export function initSync(input) {
  const module = input.module ?? input;
  const compiled = module instanceof WebAssembly.Module ? module : new WebAssembly.Module(module);
  const instance = new WebAssembly.Instance(compiled);
  const api = instance.exports;
  api.__wasm_call_ctors?.();
  if (
    !(api.memory instanceof WebAssembly.Memory) ||
    !['flowscope_request', 'blood_alloc', 'blood_free'].every(
      (name) => typeof api[name] === 'function'
    )
  ) {
    throw new TypeError('Expected the FlowScope Blood WebAssembly module');
  }
  wasm = api;
  return api;
}

export default async function init(input = new URL('./flowscope.wasm', import.meta.url)) {
  const source = await (input.module_or_path ?? input);
  if (
    typeof source === 'string' ||
    source instanceof URL ||
    (typeof Request !== 'undefined' && source instanceof Request)
  ) {
    return init(await fetch(source));
  }
  if (typeof Response !== 'undefined' && source instanceof Response) {
    if (!source.ok) throw new Error(`Unable to load FlowScope WASM (HTTP ${source.status})`);
    return initSync({ module: await source.arrayBuffer() });
  }
  return initSync({ module: source });
}

function alloc(size) {
  const ptr = wasm.blood_alloc(size, 16) >>> 0;
  if (!ptr) throw new RangeError(`Unable to allocate ${size} bytes in FlowScope WASM`);
  return ptr;
}

function request(operation, json) {
  if (!wasm) throw new Error('Initialize FlowScope WASM before making a request');
  const bytes = encoder.encode(json);
  const inputSize = Math.max(1, bytes.length);
  const input = alloc(inputSize);
  const now = BigInt(Date.now()) * 1_000_000n;
  try {
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    // Most requests fit in one call. A short buffer returns the exact length
    // without writing any bytes. Retries use the same timestamp.
    let capacity = Math.max(65536, bytes.length);
    for (;;) {
      const size = capacity;
      const output = alloc(size);
      try {
        const length = Number(
          wasm.flowscope_request(operation, now, input, bytes.length, output, capacity)
        );
        if (length === 0) throw new Error('FlowScope WASM returned no response');
        if (length > 0xffffffff) throw new RangeError('Response exceeds WebAssembly memory limits');
        if (length <= capacity) {
          // Any allocation inside the engine may grow memory and detach old views.
          return decoder.decode(new Uint8Array(wasm.memory.buffer, output, length));
        }
        capacity = length;
      } finally {
        wasm.blood_free(output, size);
      }
    }
  } finally {
    wasm.blood_free(input, inputSize);
  }
}

export function analyze_sql_json(json) {
  return request(0, json);
}

export function completion_context_json(json) {
  return request(1, json);
}

export function completion_items_json(json) {
  return request(2, json);
}

export function split_statements_json(json) {
  return request(3, json);
}

export function analyze_sql(sql) {
  const result = request(4, JSON.stringify({ sql }));
  const { error } = JSON.parse(result);
  if (error) throw error;
  return result;
}
