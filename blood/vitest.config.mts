import { defineConfig } from 'vitest/config';

// Exercise the production loader and consumer code against the Blood module.
export default defineConfig({
  test: {
    include: ['blood/consumer.test.ts'],
    environment: 'node',
  },
});
