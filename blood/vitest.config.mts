import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Exercise the production loader and consumer code against the Blood module.
// Keep the published package and the normal Vitest suites on the Rust build.
export default defineConfig({
  resolve: {
    alias: {
      './wasm/flowscope_wasm': fileURLToPath(new URL('./wasm.mjs', import.meta.url)),
    },
  },
  test: {
    include: ['blood/consumer.test.ts'],
    environment: 'node',
  },
});
