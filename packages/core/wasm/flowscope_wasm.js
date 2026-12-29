// Browser, worker and Node adapter for the standalone Blood module. No WASI,
// wasm-bindgen, filesystem, or application imports are required.
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
let wasm;
let tracing = false;
let diagnoseTraps = false;
let generation = 0;

export function enable_tracing() {
  tracing = true;
}

export function set_panic_hook() {
  diagnoseTraps = true;
}

export function cleanup() {
  generation++;
  wasm = undefined;
  tracing = false;
  diagnoseTraps = false;
}

// API version implemented by this adapter. The host test checks it against
// the version of the TypeScript package that consumes this interface.
export function get_version() {
  return '0.10.1';
}

export function initSync(input) {
  const module = input.module ?? input;
  const compiled = module instanceof WebAssembly.Module ? module : new WebAssembly.Module(module);
  return activate(new WebAssembly.Instance(compiled));
}

function activate(instance) {
  const api = instance.exports;
  api.__wasm_call_ctors?.();
  if (
    !(api.memory instanceof WebAssembly.Memory) ||
    !['flowscope_request', 'flowscope_export', 'blood_alloc', 'blood_free'].every(
      (name) => typeof api[name] === 'function'
    )
  ) {
    throw new TypeError('Expected the FlowScope Blood WebAssembly module');
  }
  generation++;
  wasm = api;
  return api;
}

export default async function init(input = new URL('./flowscope_wasm_bg.wasm', import.meta.url)) {
  const attempt = ++generation;
  let source = await (input.module_or_path ?? input);
  // Modern Node can open package-relative file URLs without a network fetch.
  // Browser and worker bundles have no dependency on Node built-ins.
  if (
    source instanceof URL &&
    source.protocol === 'file:' &&
    globalThis.process?.getBuiltinModule
  ) {
    source = await globalThis.process.getBuiltinModule('node:fs/promises').readFile(source);
  }
  if (
    typeof source === 'string' ||
    source instanceof URL ||
    (typeof Request !== 'undefined' && source instanceof Request)
  ) {
    source = await fetch(source);
  }
  if (attempt !== generation) throw new Error('FlowScope WASM initialization superseded');
  // Browsers limit synchronous compilation on the main thread. Stream from
  // correctly configured servers and keep byte loading for other MIME types.
  let result;
  if (typeof Response !== 'undefined' && source instanceof Response) {
    if (!source.ok) throw new Error(`Unable to load FlowScope WASM (HTTP ${source.status})`);
    if (
      WebAssembly.instantiateStreaming &&
      source.headers.get('content-type') === 'application/wasm'
    ) {
      result = await WebAssembly.instantiateStreaming(source);
    } else {
      result = await WebAssembly.instantiate(await source.arrayBuffer());
    }
  } else {
    result = await WebAssembly.instantiate(source);
  }
  if (attempt !== generation) throw new Error('FlowScope WASM initialization superseded');
  // instantiate(module) yields an Instance, while byte and streaming
  // overloads return both the compiled module and its instance.
  return activate(result.instance ?? result);
}

function alloc(size) {
  const ptr = wasm.blood_alloc(size, 16) >>> 0;
  if (!ptr) throw new RangeError(`Unable to allocate ${size} bytes in FlowScope WASM`);
  return ptr;
}

// A short buffer repeats the entire analysis. Allow more space for large
// projects and wide schemas without scaling a single long comment by 20x.
export function analysis_buffer_size(bytes, source) {
  const base = Math.max(65536, bytes, Math.min(512 * 1024, bytes * 32));
  const limit = Math.min(4 * 1024 * 1024, bytes * 20);
  if (limit <= base) return base;
  // The typed API already has the request. Only decode a direct JSON call
  // when its shape could change the allocation. Blood reports invalid JSON.
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch {
      return base;
    }
  }
  let estimate = Array.isArray(source?.files) ? source.files.length * 32768 : 0;
  if (estimate < limit && Array.isArray(source?.schema?.tables)) {
    for (const table of source.schema.tables) {
      if (Array.isArray(table?.columns)) estimate += table.columns.length * 1024;
      if (estimate >= limit) break;
    }
  }
  return Math.max(base, Math.min(limit, estimate));
}

function request(operation, json, exportFile = false, binary = false, shape) {
  if (!wasm) throw new Error('Initialize FlowScope WASM before making a request');
  const method = exportFile ? 'flowscope_export' : 'flowscope_request';
  const start = tracing ? globalThis.performance?.now() : undefined;
  const bytes = encoder.encode(json);
  const inputSize = Math.max(1, bytes.length);
  const input = alloc(inputSize);
  const now = BigInt(Date.now()) * 1_000_000n;
  try {
    new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
    let capacity = Math.max(65536, bytes.length);
    let estimate = 0;
    if (!exportFile && operation === 0) {
      estimate = analysis_buffer_size(bytes.length, shape ?? json);
    } else if (exportFile && (operation === 0 || (operation === 1 && !shape?.compact))) {
      // DuckDB INSERT statements and pretty JSON expand the input graph.
      estimate = Math.min(8 * 1024 * 1024, Math.ceil(bytes.length * (operation === 0 ? 2.25 : 2)));
    }
    for (;;) {
      // An estimate is optional. If the allocator cannot satisfy it, fall
      // back to the minimum and let the engine report the exact size.
      const preferred = estimate > capacity ? wasm.blood_alloc(estimate, 16) >>> 0 : 0;
      const size = preferred ? estimate : capacity;
      const output = preferred || alloc(size);
      estimate = 0;
      try {
        const response = wasm[method](operation, now, input, bytes.length, output, size);
        const length = Math.abs(Number(response));
        if (length === 0) throw new Error('FlowScope WASM returned no response');
        if (length > 0xffffffff) throw new RangeError('Response exceeds WebAssembly memory limits');
        if (length <= size) {
          // Any allocation inside the engine may grow memory and detach old views.
          const result = new Uint8Array(wasm.memory.buffer, output, length);
          if (response < 0n) throw new Error(decoder.decode(result));
          return binary ? result.slice() : decoder.decode(result);
        }
        // Retry with the exact length and the original timestamp.
        capacity = length;
      } finally {
        wasm.blood_free(output, size);
      }
    }
  } catch (error) {
    if (diagnoseTraps && error instanceof WebAssembly.RuntimeError) {
      throw new Error(`FlowScope ${method}(${operation}) failed: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  } finally {
    wasm.blood_free(input, inputSize);
    if (start !== undefined) globalThis.performance.measure(`${method}:${operation}`, { start });
  }
}

export function analyze_sql_json(json, shape) {
  return request(0, json, false, false, shape);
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

export const export_to_duckdb_sql = (json) => request(0, json, true);
export const export_json = (json, shape) => request(1, json, true, false, shape);
export const export_mermaid = (json) => request(2, json, true);
export const export_html = (json) => request(3, json, true);
export const export_csv_bundle = (json) => request(4, json, true, true);
export const export_xlsx = (json) => request(5, json, true, true);
export const export_filename = (json) => request(6, json, true);
export const analyze_and_export_sql = (json) => request(7, json, true);
