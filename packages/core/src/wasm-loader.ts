type WasmModule = typeof import('../wasm/flowscope_wasm.js');

let wasmModule: WasmModule | null = null;
let initPromise: Promise<WasmModule> | null = null;

export interface InitWasmOptions {
  wasmUrl?: string;
  enableTracing?: boolean;
}

/**
 * Initialize the WASM module. Safe to call multiple times (idempotent).
 * Returns the initialized WASM module.
 */
export function initWasm(options: InitWasmOptions = {}): Promise<WasmModule> {
  // Return cached module if already initialized
  if (wasmModule) {
    return Promise.resolve(wasmModule);
  }

  // Return existing promise if initialization is in progress
  if (initPromise) {
    return initPromise;
  }

  const attempt: Promise<WasmModule> = initializeWasm(options).then(
    (wasm) => {
      // A reset may have invalidated this attempt while it was in flight. Join a
      // replacement attempt when one exists, but do not undo an explicit reset.
      if (initPromise !== attempt) {
        if (initPromise) {
          return initPromise;
        }
        throw new Error('WASM initialization was superseded by reset or cleanup');
      }

      wasmModule = wasm;
      return wasm;
    },
    (error: unknown) => {
      // Only the active attempt may clear the shared guard. An older rejected
      // attempt must not clobber a retry started after reset.
      if (initPromise === attempt) {
        initPromise = null;
      }
      throw new Error(
        `Failed to initialize WASM module: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  );
  initPromise = attempt;
  return attempt;
}

async function initializeWasm(options: InitWasmOptions): Promise<WasmModule> {
  const wasm = await import('../wasm/flowscope_wasm.js');
  await wasm.default(options.wasmUrl);
  if (options.enableTracing) wasm.enable_tracing();

  // Verify that the module is actually initialized by checking for required functions
  if (!wasm.analyze_sql_json || typeof wasm.analyze_sql_json !== 'function') {
    throw new Error('WASM module loaded but analyze_sql_json function is not available');
  }

  wasm.set_panic_hook();

  return wasm;
}

/**
 * Check if WASM module is initialized
 */
export function isWasmInitialized(): boolean {
  return wasmModule !== null;
}

/**
 * Get the initialized WASM module. Throws if not initialized.
 */
export function getWasmModule(): typeof import('../wasm/flowscope_wasm.js') {
  if (!wasmModule) {
    throw new Error('WASM module not initialized. Call initWasm() first.');
  }
  return wasmModule;
}

/**
 * Get the version of the underlying Blood engine.
 * Throws if WASM is not initialized.
 */
export function getEngineVersion(): string {
  const wasm = getWasmModule();
  if (typeof wasm.get_version === 'function') {
    return wasm.get_version();
  }
  return 'unknown';
}

/**
 * Cleanup the WASM module and release resources
 */
export async function cleanupWasm(): Promise<void> {
  wasmModule?.cleanup();
  wasmModule = null;
  initPromise = null;
}

/**
 * Reset the WASM module (mainly for testing)
 */
export function resetWasm(): void {
  wasmModule = null;
  initPromise = null;
}
